package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingBookings;
import dev.tourist.lodging.api.LodgingQueries;
import dev.tourist.lodging.api.ReviewReservations;
import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class ReservationService implements LodgingBookings, ReviewReservations {
    private final ReservationStore store;
    private final LodgingQueries queries;
    private final Clock clock;
    private final ApplicationEventPublisher events;
    private final long holdSeconds;

    ReservationService(ReservationStore store, LodgingQueries queries, Clock clock, ApplicationEventPublisher events,
                       @Value("${tourist.lodging.hold-seconds:600}") long holdSeconds) {
        if (holdSeconds < 1) throw new IllegalArgumentException("hold-seconds must be positive");
        this.store = store;
        this.queries = queries;
        this.clock = clock;
        this.events = events;
        this.holdSeconds = holdSeconds;
    }

    @Override
    public Optional<Offer> offer(Selection selection) {
        return store.offer(selection);
    }

    @Override
    public LodgingQueries.Alternatives alternatives(Selection selection) {
        return queries.alternatives(selection.property(), selection.room(),
                new LodgingQueries.Stay(selection.checkIn(), selection.checkOut(), selection.guests()));
    }

    @Override
    @Transactional
    public Reservation hold(UUID account, Selection selection) {
        var offer = store.offer(selection).orElseThrow(() -> new Rejected(Reason.INVALID_SELECTION));
        store.lockAccount(account);
        var now = clock.instant();
        if (!offer.startsAt().isAfter(now)) throw new Rejected(Reason.INVALID_SELECTION);
        var existing = store.active(account, selection);
        if (existing.isPresent() && !expireIfDue(existing.get(), now)) {
            return existing.get().reservation();
        }
        long amount = 0;
        for (var day = selection.checkIn(); day.isBefore(selection.checkOut()); day = day.plusDays(1)) {
            amount += store.acquire(selection, day).orElseThrow(() -> new Rejected(Reason.SOLD_OUT, selection));
        }
        var id = store.create(account, selection, amount, now, now.plusSeconds(holdSeconds));
        return store.find(id, false).orElseThrow().reservation();
    }

    @Override
    @Transactional
    public Optional<Reservation> find(UUID account, String id) {
        return store.find(id, true).filter(row -> row.account().equals(account)).map(row -> {
            if (!expireIfDue(row, clock.instant())) return row.reservation();
            return store.find(id, false).orElseThrow().reservation();
        });
    }

    @Transactional
    public void expire(String id) {
        store.find(id, true).ifPresent(row -> expireIfDue(row, clock.instant()));
    }

    private boolean expireIfDue(ReservationStore.Stored row, Instant now) {
        var reservation = row.reservation();
        if (reservation.status() != Status.PAYMENT_PENDING || reservation.holdExpiresAt().isAfter(now)) return false;
        store.expire(row, now);
        events.publishEvent(new HoldReleased(reservation.id()));
        return true;
    }

    @Override
    public Optional<Stay> findForReview(String id) {
        return store.find(id, false).map(row -> new Stay(row.account(), row.reservation().selection().property(),
                row.reservation().selection().checkOut(), row.reservation().status() == Status.CONFIRMED));
    }

    @Override
    public Optional<Status> status(UUID account, String id) {
        return store.find(id, false).filter(row -> row.account().equals(account)).map(row -> row.reservation().status());
    }
}
