package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.text.ParseException;
import com.nimbusds.jwt.SignedJWT;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@Component
final class QueueStore {

    private static final RedisScript<List> SNAPSHOT = RedisScript.of("""
            local function slots(key)
                local entries = redis.call('ZRANGE', key, 0, -1, 'WITHSCORES')
                local slots = {}
                for index = 1, #entries, 2 do
                    local sequence = entries[index]
                    local identity = redis.call('HGET', KEYS[5], sequence)
                        or redis.call('HGET', KEYS[6], sequence) or ''
                    table.insert(slots, {sequence, entries[index + 1], identity})
                end
                return slots
            end
            return {tonumber(redis.call('GET', KEYS[1]) or 0), tonumber(redis.call('GET', KEYS[2]) or 0),
                    slots(KEYS[3]), slots(KEYS[4]), tonumber(redis.call('HGET', KEYS[7], 'transition') or 0),
                    tonumber(redis.call('HGET', KEYS[7], 'closed') or 0)}
            """, List.class);
    private static final RedisScript<Long> ADVANCE = load("advance.lua", Long.class);
    private static final RedisScript<List> ADMIT = load("admit.lua", List.class);
    private static final RedisScript<Long> COMPLETE = load("complete_admission.lua", Long.class);
    private static final RedisScript<Long> JOIN = load("join.lua", Long.class);
    private static final RedisScript<Long> OBSERVE_EVENT = load("observe_event.lua", Long.class);
    private static final RedisScript<List> CATALOG_EVENTS = load("catalog_events.lua", List.class);
    private static final List<String> CATALOG_KEYS = List.of("holiday:{catalog}:version", "holiday:{catalog}:events");
    private static final RedisScript<Long> REMEMBER_PRESENCE = load("remember_presence.lua", Long.class);
    private static final RedisScript<List> MONITOR = load("monitor.lua", List.class);
    private final ReactiveStringRedisTemplate redis;

    QueueStore(ReactiveStringRedisTemplate redis) {
        this.redis = redis;
    }

    Mono<Long> join(String eventId, boolean simulated, String identity) {
        return join(eventId, simulated, identity, false);
    }

    Mono<Long> join(String eventId, boolean simulated, String identity, boolean observed) {
        return execute(JOIN, eventId, List.of("last_seq", "waiting_bot", "waiting_actual", "actors", "stats", "ticket_ids",
                        "lifecycle"),
                List.of(simulated ? "bot" : "actual", identity, observed ? "1" : "0"));
    }

    Mono<Long> observe(QueueSettings.Event event, Instant observedAt) {
        return saveObservation(event.id(), List.of(observation(observedAt), closedFlag(event), "0", "0",
                Integer.toString(event.capacity()), Integer.toString(event.maxPerSecond()),
                Long.toString(event.opensAt().toEpochMilli())));
    }

    Mono<List<String>> deletedEvents(List<QueueSettings.Event> events, Instant observedAt) {
        var args = new ArrayList<String>(events.size() + 2);
        args.add(observation(observedAt));
        args.add("register");
        events.forEach(event -> args.add(event.id()));
        return catalogEvents(args).map(result -> {
            List<?> deleted = result;
            if (deleted.contains(-1L)) {
                throw new IllegalStateException("Superseded holiday event catalog");
            }
            if (deleted.contains(-2L)) {
                throw new IllegalStateException("Empty holiday event catalog would delete all known events");
            }
            return deleted.stream().map(Object::toString).toList();
        });
    }

    Mono<Void> deleteEvent(String eventId, Instant observedAt, Instant now) {
        String version = observation(observedAt);
        return saveObservation(eventId, List.of(version, "1", "1", Long.toString(now.toEpochMilli()),
                "0", "0", "0"))
                .then(catalogEvents(List.of(version, "forget", eventId)))
                .then();
    }

    private Mono<Long> saveObservation(String eventId, List<String> args) {
        return execute(OBSERVE_EVENT, eventId, List.of("lifecycle", "last_seq", "pointer", "pending", "waiting_bot",
                "waiting_actual", "actors", "ticket_ids", "active", "stats", "recent_expired", "lease", "tick",
                "crowd_tick"), args);
    }

    private Mono<List> catalogEvents(List<String> args) {
        return redis.execute(CATALOG_EVENTS, CATALOG_KEYS, args).subscribeOn(Schedulers.boundedElastic()).single();
    }

    private static String observation(Instant observedAt) {
        return Long.toString(observedAt.getEpochSecond() * 1_000_000 + observedAt.getNano() / 1_000);
    }

    Mono<Long> rememberPresence(String eventId, QueueTicketCodec.Ticket ticket, String fingerprint) {
        return execute(REMEMBER_PRESENCE, eventId, List.of("ticket_ids", "actors"),
                List.of(Long.toString(ticket.sequence()), ticket.identity(), fingerprint));
    }

    Mono<Snapshot> snapshot(String eventId, Instant sampledAt) {
        return execute(SNAPSHOT, eventId, List.of("last_seq", "pointer", "pending", "active", "ticket_ids", "actors",
                        "lifecycle"), List.of())
                .map(values -> new Snapshot((Long) values.get(0), (Long) values.get(1),
                        slots((List<?>) values.get(2)), slots((List<?>) values.get(3)), sampledAt,
                        (Long) values.get(4), (Long) values.get(5) == 1));
    }

    Mono<Long> advance(QueueSettings.Event event, String owner, Instant now) {
        return advance(event, owner, now, false);
    }

    Mono<Long> advance(QueueSettings.Event event, String owner, Instant now, boolean observed) {
        return execute(ADVANCE, event.id(), List.of("last_seq", "pointer", "pending", "active", "lease", "tick",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired", "ticket_ids", "lifecycle"),
                List.of(owner, Long.toString(now.toEpochMilli()), Integer.toString(event.capacity()),
                        Integer.toString(event.isOpen(now) ? event.maxPerSecond() : 0), observed ? "1" : "0"));
    }

    Mono<Exchange> exchange(QueueSettings.Event event, QueueTicketCodec.Ticket ticket, Instant now, Receipt candidate) {
        return execute(ADMIT, event.id(), List.of("pointer", "pending", "active", "stats", "ticket_ids", "actors",
                        "lifecycle", "admission_receipt:" + ticket.sequence()),
                List.of(Long.toString(ticket.sequence()), Long.toString(now.toEpochMilli()), ticket.identity(),
                        candidate == null ? "" : Long.toString(candidate.expiresAt().toEpochMilli()),
                        candidate == null ? "" : candidate.token(), closedFlag(event)))
                .map(values -> {
                    long result = (Long) values.getFirst();
                    if (result == -1) {
                        return ExchangeStatus.EXPIRED;
                    }
                    if (result == 0) {
                        return ExchangeStatus.WAITING;
                    }
                    if (result == 1) {
                        return ExchangeStatus.READY;
                    }
                    return new Receipt(values.get(1).toString(), Instant.ofEpochMilli(result));
                });
    }

    Mono<Long> complete(String eventId, long sequence, String admissionId) {
        String receipt = "admission_receipt:" + sequence;
        return redis.opsForValue().get(key(eventId, receipt))
                .filter(token -> matchesAdmission(token, admissionId))
                .flatMap(token -> execute(COMPLETE, eventId, List.of("active", receipt, "ticket_ids", "actors"),
                        List.of(Long.toString(sequence), token)))
                .defaultIfEmpty(0L);
    }

    private static boolean matchesAdmission(String token, String admissionId) {
        try {
            return admissionId.equals(SignedJWT.parse(token).getJWTClaimsSet().getJWTID());
        } catch (ParseException invalid) {
            return false;
        }
    }

    Mono<QueueMonitor.Readings> monitor(QueueSettings.Event event, Instant now) {
        return execute(MONITOR, event.id(), List.of("last_seq", "pointer", "pending", "active",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired", "lifecycle"),
                List.of(Long.toString(now.toEpochMilli()), closedFlag(event)))
                .map(QueueMonitor.Readings::fromRedis);
    }

    private static String closedFlag(QueueSettings.Event event) {
        return event.status() == QueueSettings.Status.CLOSED ? "1" : "0";
    }

    private <T> Mono<T> execute(RedisScript<T> script, String eventId, List<String> suffixes, List<String> arguments) {
        var keys = suffixes.stream().map(suffix -> key(eventId, suffix)).toList();
        return redis.execute(script, keys, arguments)
                .subscribeOn(Schedulers.boundedElastic())
                .single();
    }

    private static <T> RedisScript<T> load(String name, Class<T> resultType) {
        try {
            return RedisScript.of(new ClassPathResource("redis/" + name)
                    .getContentAsString(StandardCharsets.UTF_8), resultType);
        } catch (IOException error) {
            throw new UncheckedIOException("Could not load Redis script " + name, error);
        }
    }

    private static Map<Long, Slot> slots(List<?> values) {
        var slots = new HashMap<Long, Slot>();
        for (var value : values) {
            var row = (List<?>) value;
            slots.put(Long.parseLong(row.get(0).toString()),
                    new Slot(Long.parseLong(row.get(1).toString()), row.get(2).toString()));
        }
        return Map.copyOf(slots);
    }

    static String key(String eventId, String suffix) {
        String slot = Base64.getUrlEncoder().withoutPadding().encodeToString(eventId.getBytes(StandardCharsets.UTF_8));
        return "holiday:{" + slot + "}:" + suffix;
    }

    record Slot(long deadline, String identity) {
        boolean validFor(QueueTicketCodec.Ticket ticket, long now) {
            return deadline > now && identity.equals(ticket.identity());
        }
    }

    record Snapshot(long lastSequence, long pointer, Map<Long, Slot> pending, Map<Long, Slot> active, Instant sampledAt,
                    long transition, boolean closed) {
    }

    sealed interface Exchange permits ExchangeStatus, Receipt {}

    enum ExchangeStatus implements Exchange { EXPIRED, WAITING, READY }

    record Receipt(String token, Instant expiresAt) implements Exchange {}
}
