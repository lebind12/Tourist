package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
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
                    slots(KEYS[3]), slots(KEYS[4])}
            """, List.class);
    private static final RedisScript<Long> ADVANCE = load("advance.lua", Long.class);
    private static final RedisScript<Long> ADMIT = load("admit.lua", Long.class);
    private static final RedisScript<Long> JOIN = load("join.lua", Long.class);
    private static final RedisScript<Long> REMEMBER_PRESENCE = load("remember_presence.lua", Long.class);
    private static final RedisScript<List> MONITOR = load("monitor.lua", List.class);
    private final ReactiveStringRedisTemplate redis;

    QueueStore(ReactiveStringRedisTemplate redis) {
        this.redis = redis;
    }

    Mono<Long> join(String eventId, boolean simulated, String identity) {
        return execute(JOIN, eventId, List.of("last_seq", "waiting_bot", "waiting_actual", "actors", "stats", "ticket_ids"),
                List.of(simulated ? "bot" : "actual", identity));
    }

    Mono<Long> rememberPresence(String eventId, QueueTicketCodec.Ticket ticket, String fingerprint) {
        return execute(REMEMBER_PRESENCE, eventId, List.of("ticket_ids", "actors"),
                List.of(Long.toString(ticket.sequence()), ticket.identity(), fingerprint));
    }

    Mono<Snapshot> snapshot(String eventId, Instant sampledAt) {
        return execute(SNAPSHOT, eventId, List.of("last_seq", "pointer", "pending", "active", "ticket_ids", "actors"), List.of())
                .map(values -> new Snapshot((Long) values.get(0), (Long) values.get(1),
                        slots((List<?>) values.get(2)), slots((List<?>) values.get(3)), sampledAt));
    }

    Mono<Long> advance(QueueSettings.Event event, String owner, Instant now) {
        return execute(ADVANCE, event.id(), List.of("last_seq", "pointer", "pending", "active", "lease", "tick",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired", "ticket_ids"),
                List.of(owner, Long.toString(now.toEpochMilli()), Integer.toString(event.capacity()),
                        Integer.toString(event.isOpen(now) ? event.maxPerSecond() : 0),
                        event.status() == QueueSettings.Status.CLOSED ? "1" : "0"));
    }

    Mono<Long> admit(String eventId, QueueTicketCodec.Ticket ticket, Instant now, Instant expiresAt) {
        return execute(ADMIT, eventId, List.of("pointer", "pending", "active", "stats", "ticket_ids", "actors"),
                List.of(Long.toString(ticket.sequence()), Long.toString(now.toEpochMilli()), ticket.identity(),
                        Long.toString(expiresAt.toEpochMilli())));
    }

    Mono<QueueMonitor.Readings> monitor(QueueSettings.Event event, Instant now) {
        return execute(MONITOR, event.id(), List.of("last_seq", "pointer", "pending", "active",
                        "waiting_bot", "waiting_actual", "actors", "stats", "recent_expired"),
                List.of(Long.toString(now.toEpochMilli()), event.status() == QueueSettings.Status.CLOSED ? "1" : "0"))
                .map(QueueMonitor.Readings::fromRedis);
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

    record Snapshot(long lastSequence, long pointer, Map<Long, Slot> pending, Map<Long, Slot> active, Instant sampledAt) {
    }
}
