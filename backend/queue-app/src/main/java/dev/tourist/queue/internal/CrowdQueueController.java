package dev.tourist.queue.internal;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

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

    private static final int MAX_WAITING = 1500;
    private static final int MAX_ARRIVALS = 45;
    private static final int MAX_CLAIMS = 100;
    private static final RedisScript<List> STATE = RedisScript.of("""
            return {redis.call('ZCARD', KEYS[1]), tonumber(redis.call('GET', KEYS[2]) or 0)}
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
        return execute(STATE, List.of("waiting_bot", "pointer"), List.of())
                .map(row -> new State((long) row.get(0), (long) row.get(1)));
    }

    @PostMapping("/arrivals")
    Mono<Joined> join(@RequestBody ArrivalRequest request) {
        if (request.count() <= 0 || request.count() > (request.opening() ? MAX_WAITING : MAX_ARRIVALS)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        if (!catalog.joinableEvent(eventId).isOpen(clock.instant())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return Mono.fromSupplier(() -> UUID.randomUUID().toString())
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(identity -> execute(JOIN,
                        List.of("last_seq", "waiting_bot", "actors", "stats", "crowd_tick", "ticket_ids"),
                        List.of(Integer.toString(request.count()), identity)))
                .map(row -> new Joined((long) row.get(0), (long) row.get(1)));
    }

    @PostMapping("/admissions")
    Mono<Admissions> admit(@RequestBody AdmissionRequest request) {
        var sequences = request.sequences();
        if (sequences == null || sequences.isEmpty() || sequences.size() > MAX_CLAIMS
                || sequences.stream().anyMatch(sequence -> sequence == null || sequence < 1)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        var event = catalog.availableEvent(eventId);
        if (event == null || event.status() == QueueSettings.Status.CLOSED) {
            throw new ResponseStatusException(HttpStatus.GONE);
        }
        Instant now = clock.instant();
        Instant expiresAt = now.truncatedTo(SECONDS).plus(LIFETIME);
        var arguments = Stream.concat(Stream.of(Long.toString(now.toEpochMilli()), Long.toString(expiresAt.toEpochMilli())),
                sequences.stream().map(sequence -> Long.toString(sequence))).toList();
        return execute(ADMIT, List.of("pointer", "pending", "active", "stats", "ticket_ids", "actors"), arguments)
                .publishOn(Schedulers.boundedElastic())
                .map(rows -> new Admissions(((List<?>) rows).stream()
                        .map(row -> issue((List<?>) row, now)).toList()));
    }

    private Issued issue(List<?> row, Instant now) {
        long sequence = (long) row.get(0);
        Instant expiresAt = Instant.ofEpochMilli((long) row.get(1));
        var ticket = new QueueTicketCodec.Ticket(sequence, now, 0, row.get(2).toString());
        return new Issued(sequence, issuer.issue(eventId, ticket, expiresAt), expiresAt);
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

    record ArrivalRequest(int count, boolean opening) {}
    record AdmissionRequest(List<Long> sequences) {}
    record State(long waiting, long pointer) {}
    record Joined(long first, long count) {}
    record Issued(long sequence, String token, Instant expiresAt) {}
    record Admissions(List<Issued> issued) {}
}
