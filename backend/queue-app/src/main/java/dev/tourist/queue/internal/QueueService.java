package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

import static dev.tourist.shared.api.auth.AdmissionPassVerifier.LIFETIME;
import static java.time.temporal.ChronoUnit.SECONDS;

@Service
final class QueueService {

    private static final Logger LOG = LoggerFactory.getLogger(QueueService.class);
    private final QueueStore store;
    private final QueueTicketCodec codec;
    private final Clock clock;
    private final AdmissionIssuer issuer;
    private final QueueEventCatalog catalog;
    private final QueueExperiments experiments;
    private final Map<String, QueueStore.Snapshot> snapshots = new ConcurrentHashMap<>();

    QueueService(QueueStore store, QueueTicketCodec codec, Clock clock, QueueEventCatalog catalog,
                 AdmissionIssuer issuer, QueueExperiments experiments) {
        this.store = store;
        this.codec = codec;
        this.clock = clock;
        this.issuer = issuer;
        this.catalog = catalog;
        this.experiments = experiments;
    }

    Mono<Joined> join(String eventId, boolean simulated) {
        QueueSettings.Event event = catalog.joinableEvent(eventId);
        Instant now = clock.instant();
        if (!event.isOpen(now)) {
            return Mono.error(QueueFailure.EVENT_NOT_OPEN.rejection());
        }
        return Mono.fromSupplier(() -> UUID.randomUUID().toString())
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(identity -> store.join(eventId, simulated, identity).flatMap(sequence -> {
                    long position = Math.max(0, sequence - cached(eventId).pointer());
                    var ticket = new QueueTicketCodec.Ticket(sequence, now, position, identity);
                    var joined = new Joined(codec.encode(eventId, ticket), sequence, pollAfterMs(position));
                    if (simulated) {
                        return Mono.just(joined);
                    }
                    return store.rememberPresence(eventId, ticket, QueueTicketCodec.fingerprint(joined.id()))
                            .thenReturn(joined);
                }));
    }

    Position poll(String eventId, String encoded) {
        experiments.onPoll();
        var ticket = codec.decode(eventId, encoded);
        var event = ticketEvent(eventId);
        var snapshot = cached(eventId);
        boolean closed = event.status() == QueueSettings.Status.CLOSED;
        long position = closed ? 0 : Math.max(0, ticket.sequence() - snapshot.pointer());
        var status = status(ticket, position, snapshot, closed);
        long behind = closed ? 0 : Math.max(0, snapshot.lastSequence() - ticket.sequence());
        double progress = position == 0 ? 1 : Math.max(0, 1 - (double) position / ticket.initialPosition());
        long estimatedSeconds = Math.ceilDiv(position, event.maxPerSecond());
        return new Position(status, position, behind,
                estimatedSeconds, progress, pollAfterMs(position), snapshot.sampledAt());
    }

    private Status status(QueueTicketCodec.Ticket ticket, long position, QueueStore.Snapshot snapshot, boolean closed) {
        if (position > 0) {
            return Status.WAITING;
        }
        long now = clock.millis();
        var active = snapshot.active().get(ticket.sequence());
        if (active != null && active.validFor(ticket, now)) {
            return Status.ADMITTED;
        }
        var pending = snapshot.pending().get(ticket.sequence());
        if (!closed && pending != null && pending.validFor(ticket, now)) {
            return Status.ADMITTABLE;
        }
        throw QueueFailure.QUEUE_TICKET_EXPIRED.rejection();
    }

    Mono<Admission> admit(String eventId, String encoded) {
        var ticket = codec.decode(eventId, encoded);
        if (ticketEvent(eventId).status() == QueueSettings.Status.CLOSED) {
            return Mono.error(QueueFailure.QUEUE_TICKET_EXPIRED.rejection());
        }
        return Mono.fromSupplier(() -> {
                    var expiresAt = clock.instant().truncatedTo(SECONDS).plus(LIFETIME);
                    return new Admission(issuer.issue(eventId, ticket, expiresAt), expiresAt);
                })
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(pass -> {
                    if (ticketEvent(eventId).status() == QueueSettings.Status.CLOSED) {
                        return Mono.error(QueueFailure.QUEUE_TICKET_EXPIRED.rejection());
                    }
                    return store.admit(eventId, ticket, clock.instant(), pass.expiresAt()).map(result -> {
                        if (result == 0) {
                            throw QueueFailure.NOT_YOUR_TURN.rejection();
                        }
                        if (result < 0) {
                            throw QueueFailure.QUEUE_TICKET_EXPIRED.rejection();
                        }
                        return pass;
                    });
                });
    }

    @Scheduled(fixedDelay = 1000)
    Mono<Void> refresh() {
        return Mono.defer(() -> {
            snapshots.keySet().removeIf(id -> catalog.event(id) == null);
            return Flux.fromIterable(catalog.events())
                    .map(QueueSettings.Event::id)
                    .flatMap(id -> store.snapshot(id, clock.instant())
                            .doOnNext(snapshot -> snapshots.put(id, snapshot))
                            .onErrorResume(error -> {
                                LOG.warn("Could not refresh holiday queue snapshot for {}", id, error);
                                return Mono.empty();
                            }))
                    .then();
        });
    }

    private QueueSettings.Event ticketEvent(String eventId) {
        var event = catalog.availableEvent(eventId);
        if (event == null) {
            throw QueueFailure.QUEUE_TICKET_NOT_FOUND.rejection();
        }
        return event;
    }

    private QueueStore.Snapshot cached(String eventId) {
        var snapshot = snapshots.get(eventId);
        return snapshot == null ? new QueueStore.Snapshot(0, 0, Map.of(), Map.of(), clock.instant()) : snapshot;
    }

    private int pollAfterMs(long position) {
        return experiments.pollAfterMs(normalPollAfterMs(position));
    }

    private static int normalPollAfterMs(long position) {
        if (position <= 10) {
            return 1000;
        }
        return position <= 100 ? 2000 : 5000;
    }

    record Joined(String id, long sequence, int pollAfterMs) {
    }

    enum Status { WAITING, ADMITTABLE, ADMITTED }

    record Position(Status status, long position, long behind, long estimatedSeconds, double progress,
                    int pollAfterMs, Instant sampledAt) {
    }

    record Admission(String token, Instant expiresAt) {
    }
}
