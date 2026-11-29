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
        var entry = catalog.joinableEntry(eventId);
        Instant now = clock.instant();
        if (!entry.event().isOpen(now)) {
            return Mono.error(QueueFailure.EVENT_NOT_OPEN.rejection());
        }
        return Mono.fromSupplier(() -> UUID.randomUUID().toString())
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(identity -> store.join(eventId, simulated, identity, entry.observed()).flatMap(sequence -> {
                    if (sequence == 0) {
                        return Mono.error(QueueFailure.EVENT_NOT_OPEN.rejection());
                    }
                    var snapshot = snapshots.get(eventId);
                    long position = Math.max(0, sequence - (snapshot == null ? 0 : snapshot.pointer()));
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
        var entry = ticketEvent(eventId);
        var event = entry.event();
        var snapshot = snapshots.get(eventId);
        if (snapshot == null) {
            if (entry.transition() != 0 || event.status() == QueueSettings.Status.CLOSED) {
                throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
            }
            snapshot = new QueueStore.Snapshot(0, 0, Map.of(), Map.of(), clock.instant(), 0, false);
        }
        if (snapshot.transition() < entry.transition()) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
        boolean closed = snapshot.closed() || (entry.transition() == 0 && event.status() == QueueSettings.Status.CLOSED);
        if (closed && ticket.sequence() > snapshot.lastSequence()) {
            throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
        }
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
        if (!closed && pending != null && pending.identity().equals(ticket.identity())) {
            if (pending.deadline() > now) {
                return Status.ADMITTABLE;
            }
            if (snapshot.sampledAt().toEpochMilli() < pending.deadline()) {
                throw QueueFailure.QUEUE_CATALOG_UNAVAILABLE.rejection();
            }
        }
        throw QueueFailure.QUEUE_TICKET_EXPIRED.rejection();
    }

    Mono<Admission> admit(String eventId, String encoded) {
        var ticket = codec.decode(eventId, encoded);
        var event = ticketEvent(eventId).event();
        return store.exchange(event, ticket, clock.instant(), null).flatMap(result -> {
            if (result != QueueStore.ExchangeStatus.READY) {
                return Mono.fromSupplier(() -> admission(result));
            }
            return Mono.fromSupplier(() -> {
                        var expiresAt = clock.instant().truncatedTo(SECONDS).plus(LIFETIME);
                        return new QueueStore.Receipt(issuer.issue(eventId, ticket, expiresAt), expiresAt);
                    })
                    .subscribeOn(Schedulers.boundedElastic())
                    .flatMap(pass -> store.exchange(ticketEvent(eventId).event(), ticket, clock.instant(), pass))
                    .map(QueueService::admission);
        });
    }

    private static Admission admission(QueueStore.Exchange result) {
        return switch (result) {
            case QueueStore.Receipt pass -> new Admission(pass.token(), pass.expiresAt());
            case QueueStore.ExchangeStatus.WAITING -> throw QueueFailure.NOT_YOUR_TURN.rejection();
            case QueueStore.ExchangeStatus.EXPIRED -> throw QueueFailure.QUEUE_TICKET_EXPIRED.rejection();
            case QueueStore.ExchangeStatus.READY -> throw new IllegalStateException("Admission exchange did not commit");
        };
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

    private QueueEventCatalog.Entry ticketEvent(String eventId) {
        var entry = catalog.availableEntry(eventId);
        if (entry == null) {
            throw QueueFailure.QUEUE_TICKET_NOT_FOUND.rejection();
        }
        return entry;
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
