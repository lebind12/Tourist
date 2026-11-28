package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@Service
final class QueueService {

    private static final Logger LOG = LoggerFactory.getLogger(QueueService.class);
    private final QueueStore store;
    private final QueueTicketCodec codec;
    private final Clock clock;
    private final Map<String, QueueSettings.Event> events;
    private final Map<String, QueueStore.Snapshot> snapshots = new ConcurrentHashMap<>();

    QueueService(QueueStore store, QueueTicketCodec codec, Clock clock, QueueSettings settings) {
        this.store = store;
        this.codec = codec;
        this.clock = clock;
        events = settings.events().stream()
                .collect(Collectors.toUnmodifiableMap(QueueSettings.Event::id, Function.identity()));
    }

    Mono<Joined> join(String eventId) {
        QueueSettings.Event event = event(eventId);
        Instant now = clock.instant();
        if (now.isBefore(event.opensAt())) {
            return Mono.error(QueueFailure.EVENT_NOT_OPEN.rejection());
        }
        return store.join(eventId).map(sequence -> {
            long position = Math.max(0, sequence - cached(eventId).pointer());
            var ticket = new QueueTicketCodec.Ticket(sequence, now, position);
            return new Joined(codec.encode(eventId, ticket), sequence, pollAfterMs(position));
        });
    }

    Position poll(String eventId, String encoded) {
        var ticket = codec.decode(eventId, encoded);
        var event = event(eventId);
        var snapshot = cached(eventId);
        long position = Math.max(0, ticket.sequence() - snapshot.pointer());
        long behind = Math.max(0, snapshot.lastSequence() - ticket.sequence());
        double progress = position == 0 ? 1 : Math.max(0, 1 - (double) position / ticket.initialPosition());
        long estimatedSeconds = Math.ceilDiv(position, event.maxPerSecond());
        return new Position(position == 0 ? "ADMITTABLE" : "WAITING", position, behind,
                estimatedSeconds, progress, pollAfterMs(position), snapshot.sampledAt());
    }

    @Scheduled(fixedRate = 1000)
    Mono<Void> refresh() {
        return Mono.defer(() -> Flux.fromIterable(events.keySet())
                .flatMap(id -> store.snapshot(id, clock.instant())
                        .doOnNext(snapshot -> snapshots.put(id, snapshot))
                        .onErrorResume(error -> {
                            LOG.warn("Could not refresh holiday queue snapshot for {}", id, error);
                            return Mono.empty();
                        }))
                .then());
    }

    private QueueSettings.Event event(String eventId) {
        var event = events.get(eventId);
        if (event == null) {
            throw QueueFailure.EVENT_NOT_FOUND.rejection();
        }
        return event;
    }

    private QueueStore.Snapshot cached(String eventId) {
        var snapshot = snapshots.get(eventId);
        return snapshot == null ? new QueueStore.Snapshot(0, 0, clock.instant()) : snapshot;
    }

    private static int pollAfterMs(long position) {
        if (position <= 10) {
            return 1000;
        }
        if (position <= 100) {
            return 2000;
        }
        return 5000;
    }

    record Joined(String id, long sequence, int pollAfterMs) {
    }

    record Position(String status, long position, long behind, long estimatedSeconds, double progress,
                    int pollAfterMs, Instant sampledAt) {
    }
}
