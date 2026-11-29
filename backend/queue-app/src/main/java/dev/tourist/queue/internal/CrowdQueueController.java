package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

import static dev.tourist.shared.api.auth.AdmissionPassVerifier.LIFETIME;
import static java.time.temporal.ChronoUnit.SECONDS;

@RestController
@RequestMapping(CrowdBoundary.INTERNAL)
final class CrowdQueueController {

    private static final Logger LOG = LoggerFactory.getLogger(CrowdQueueController.class);
    private static final int MAX_WAITING = 1500;
    private static final int MAX_ARRIVALS = 45;
    private static final int MAX_CLAIMS = 100;
    private static final RedisScript<List> STATE = RedisScript.of("""
            local pointer = tonumber(redis.call('GET', KEYS[2]) or 0)
            if redis.call('HGET', KEYS[4], 'closed') == '1' then
                return {0, 0, pointer}
            end
            local simulated = redis.call('ZCARD', KEYS[1])
            local tail = tonumber(redis.call('GET', KEYS[3]) or 0)
            return {math.max(0, tail - pointer - simulated), simulated, pointer}
            """, List.class);
    private static final RedisScript<List> JOIN = RedisScript.of(script("crowd_join.lua"), List.class);
    private static final RedisScript<List> ADMIT = RedisScript.of(
            "local function admit(KEYS, ARGV)\n" + script("admit.lua") + "\nend\n" + script("crowd_admit.lua"),
            List.class);

    private final ReactiveStringRedisTemplate redis;
    private final QueueEventCatalog catalog;
    private final AdmissionIssuer issuer;
    private final String eventId;
    private final Clock clock;

    CrowdQueueController(ReactiveStringRedisTemplate redis, QueueEventCatalog catalog,
                         AdmissionIssuer issuer, QueueSettings settings, Clock clock) {
        this.redis = redis;
        this.catalog = catalog;
        this.issuer = issuer;
        this.eventId = settings.monitorEventId();
        this.clock = clock;
    }

    @GetMapping("/state")
    Mono<State> state() {
        return execute(STATE, List.of("waiting_bot", "pointer", "last_seq", "lifecycle"), List.of())
                .map(row -> new State((long) row.get(0), (long) row.get(1), (long) row.get(2)));
    }

    @PostMapping("/arrivals")
    Mono<Joined> join(@RequestBody ArrivalRequest request) {
        if (request.count() <= 0 || request.count() > (request.opening() ? MAX_WAITING : MAX_ARRIVALS)
                || request.targetWaiting() <= 0 || request.targetWaiting() > MAX_WAITING) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        var entry = catalog.joinableEntry(eventId);
        if (!entry.event().isOpen(clock.instant())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return Mono.fromSupplier(() -> UUID.randomUUID().toString())
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(identity -> execute(JOIN,
                        List.of("last_seq", "waiting_bot", "actors", "stats", "crowd_tick", "ticket_ids", "lifecycle",
                                "pointer"),
                        List.of(Integer.toString(request.count()), identity, Integer.toString(request.targetWaiting()),
                                entry.observed() ? "1" : "0")))
                .map(CrowdQueueController::joined);
    }

    private static Joined joined(List<?> rows) {
        if (!rows.isEmpty() && Long.valueOf(-1).equals(rows.getFirst())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return new Joined(rows.stream().map(row -> {
            var fields = (List<?>) row;
            return new Ticket((long) fields.get(0), fields.get(1).toString());
        }).toList());
    }

    @PostMapping("/admissions")
    Mono<Admissions> admit(@RequestBody AdmissionRequest request) {
        var tickets = request.tickets();
        if (tickets == null || tickets.isEmpty() || tickets.size() > MAX_CLAIMS
                || tickets.stream().anyMatch(ticket -> ticket == null || !ticket.valid())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        requireEvent();
        return Mono.fromSupplier(() -> prepare(tickets)).subscribeOn(Schedulers.boundedElastic())
                .flatMap(this::commit);
    }

    private QueueSettings.Event requireEvent() {
        var event = catalog.availableEvent(eventId);
        if (event == null) {
            throw new ResponseStatusException(HttpStatus.GONE);
        }
        return event;
    }

    private PreparedBatch prepare(List<Ticket> tickets) {
        Instant now = clock.instant();
        Instant expiresAt = now.truncatedTo(SECONDS).plus(LIFETIME);
        var claims = tickets.stream().distinct()
                .map(ticket -> new PreparedClaim(ticket, sign(ticket, now, expiresAt))).toList();
        return new PreparedBatch(expiresAt, claims);
    }

    private Mono<Admissions> commit(PreparedBatch batch) {
        var event = requireEvent();
        var keys = new ArrayList<>(List.of("pointer", "pending", "active", "stats", "ticket_ids", "actors", "lifecycle"));
        var arguments = new ArrayList<String>();
        arguments.add(Long.toString(clock.millis()));
        arguments.add(Long.toString(batch.expiresAt().toEpochMilli()));
        arguments.add(event.status() == QueueSettings.Status.CLOSED ? "1" : "0");
        for (var claim : batch.claims()) {
            String sequence = Long.toString(claim.ticket().sequence());
            keys.add("admission_receipt:" + sequence);
            arguments.add(sequence);
            arguments.add(claim.ticket().identity());
            arguments.add(claim.token());
        }
        return execute(ADMIT, keys, arguments)
                .map(results -> admissions(batch.claims(), results));
    }

    private String sign(Ticket ticket, Instant now, Instant expiresAt) {
        try {
            var signedTicket = new QueueTicketCodec.Ticket(ticket.sequence(), now, 0, ticket.identity());
            return issuer.issue(eventId, signedTicket, expiresAt);
        } catch (IllegalStateException failure) {
            LOG.warn("Could not sign crowd admission for {} at sequence {}: {}",
                    eventId, ticket.sequence(), failure.getMessage());
            return "";
        }
    }

    private static Admissions admissions(List<PreparedClaim> claims, List<?> results) {
        var issued = new ArrayList<Issued>();
        var retryable = new ArrayList<Ticket>();
        for (int index = 0; index < claims.size(); index++) {
            var exchange = (List<?>) results.get(index);
            var ticket = claims.get(index).ticket();
            long result = (long) exchange.getFirst();
            if (result > 1) {
                issued.add(new Issued(ticket.sequence(), exchange.get(1).toString(), Instant.ofEpochMilli(result)));
            } else if (result == 1) {
                retryable.add(ticket);
            }
        }
        return new Admissions(issued, retryable);
    }

    private Mono<List> execute(RedisScript<List> script, List<String> suffixes, List<String> arguments) {
        var keys = suffixes.stream().map(suffix -> QueueStore.key(eventId, suffix)).toList();
        return redis.execute(script, keys, arguments).subscribeOn(Schedulers.boundedElastic()).single();
    }

    private static String script(String name) {
        try {
            return new ClassPathResource("redis/" + name).getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException error) {
            throw new UncheckedIOException("Could not load Redis script " + name, error);
        }
    }

    record ArrivalRequest(int count, boolean opening, int targetWaiting) {}
    record AdmissionRequest(List<Ticket> tickets) {}
    record State(long waitingActual, long waitingSimulated, long pointer) {}
    record Ticket(long sequence, String identity) {
        boolean valid() {
            return sequence > 0 && identity != null && !identity.isBlank() && identity.length() <= 64;
        }
    }
    record Joined(List<Ticket> tickets) {}
    record Issued(long sequence, String token, Instant expiresAt) {}
    record Admissions(List<Issued> issued, List<Ticket> retryable) {}
    private record PreparedClaim(Ticket ticket, String token) {}
    private record PreparedBatch(Instant expiresAt, List<PreparedClaim> claims) {}
}
