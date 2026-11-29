package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.payment.TossGateway;
import dev.tourist.transport.api.TransportBookings;
import dev.tourist.transport.api.TransportQueries.Selection;
import dev.tourist.transport.api.TripCartOffers;
import dev.tourist.transport.internal.booking.TransportBookingStore.Stored;
import java.time.Clock;
import java.net.http.HttpRequest;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static dev.tourist.transport.internal.booking.TransportBookingStore.utc;

@Service
class TransportBookingService implements TransportBookings {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final Policy POLICY = new Policy("일반 교통 예약 취소", List.of(
            new Rule("출발 1일 전까지", "수수료 없음"), new Rule("당일 출발 전", "수수료 5%"),
            new Rule("출발 이후", "수수료 15%")));
    private static final Comparator<Seat> SEAT_ORDER = Comparator.comparingInt(Seat::carNumber)
            .thenComparing(Seat::seatNumber);
    private final TransportBookingStore store;
    private final TripCartOffers offers;
    private final HolidayTripGate holiday;
    private final TossGateway toss;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final TransportReservationEvents events;
    private final TransactionTemplate tx;

    TransportBookingService(TransportBookingStore store, TripCartOffers offers, HolidayTripGate holiday,
            TossGateway toss, JdbcClient jdbc, Clock clock, TransportReservationEvents events,
            PlatformTransactionManager transactions) {
        this.store = store;
        this.offers = offers;
        this.holiday = holiday;
        this.toss = toss;
        this.jdbc = jdbc;
        this.clock = clock;
        this.events = events;
        this.tx = new TransactionTemplate(transactions);
    }

    @Override
    public Reservation start(UUID account, UUID cartItem, Selection selection) {
        return tx.execute(transaction -> {
            Instant now = clock.instant();
            long trip = Long.parseLong(selection.tripId());
            requireOrdinary(trip, now);
            var active = store.active(account, cartItem);
            if (active.isPresent()) {
                var row = active.orElseThrow();
                if (row.reservation().status() == Status.CONFIRMED || row.reservation().status() == Status.CANCELLED) {
                    throw new Rejected("ITEM_NOT_FOUND");
                }
                if (expireIfDue(row, now)) {
                    active = Optional.empty();
                } else if (!row.reservation().selection().equals(selection)) {
                    if (row.reservation().status() != Status.SEAT_SELECTION) throw new Rejected("BOOKING_ACTIVE");
                    expire(row, now, false);
                    active = Optional.empty();
                }
            }
            if (active.isPresent()) return active.orElseThrow().reservation();
            var offer = offers.find(trip, selection.date(), TripCartOffers.Grade.valueOf(selection.grade().name()),
                    selection.passengers()).orElseThrow(() -> new Rejected("ITEM_NOT_FOUND"));
            if (!offer.startsAt().isAfter(now)) throw new Rejected("ITEM_IN_PAST");
            if (offer.remaining() < selection.passengers()) throw new Rejected("SOLD_OUT");
            String id = "T-" + UUID.randomUUID();
            store.insert(id, account, cartItem, selection, offer, now);
            return store.find(id, false).orElseThrow().reservation();
        });
    }

    Reservation hold(UUID account, String id, List<Seat> requested) {
        var sorted = requested.stream().sorted(SEAT_ORDER).toList();
        return tx.execute(transaction -> {
            var row = owned(account, id, true);
            var booking = row.reservation();
            Instant now = clock.instant();
            if (row.admissionId() != null) throw new Rejected("HOLIDAY_ONLY");
            requireOrdinary(row.trip(), now);
            if (!booking.startsAt().isAfter(now)) throw new Rejected("HOLD_EXPIRED");
            if (booking.status() == Status.PAYMENT_PENDING && booking.holdExpiresAt().isAfter(now)
                    && booking.seats().equals(sorted)) return booking;
            if (booking.status() == Status.EXPIRED || booking.status() == Status.PAYMENT_PENDING
                    && !booking.holdExpiresAt().isAfter(now)) throw new Rejected("HOLD_EXPIRED");
            if (booking.status() != Status.SEAT_SELECTION) throw new Rejected("BOOKING_ACTIVE");
            if (sorted.size() != booking.selection().passengers() || new HashSet<>(sorted).size() != sorted.size()) {
                throw new Rejected("INVALID_SEATS");
            }
            for (Seat seat : sorted) {
                if (!store.hold(row, seat)) throw new Rejected("SOLD_OUT", id);
            }
            var expiry = now.plusSeconds(300);
            if (booking.startsAt().isBefore(expiry)) expiry = booking.startsAt();
            jdbc.sql("UPDATE transport.reservation SET status='PAYMENT_PENDING',hold_expires_at=:expiry WHERE id=:id")
                    .param("expiry", utc(expiry)).param("id", id).update();
            events.changed(id, now, false);
            return store.find(id, false).orElseThrow().reservation();
        });
    }

    @Override
    public Optional<Reservation> find(UUID account, String id) {
        var snapshot = store.find(id, false).filter(row -> row.account().equals(account));
        if (snapshot.isEmpty() || snapshot.get().admissionId() != null) {
            return snapshot.map(Stored::reservation);
        }
        return tx.execute(transaction -> store.find(id, true).filter(row -> row.account().equals(account)).map(row ->
                expireIfDue(row, clock.instant()) ? store.find(id, false).orElseThrow().reservation() : row.reservation()));
    }

    boolean holdElapsed(Reservation reservation) {
        return holdElapsed(reservation, clock.instant());
    }

    private static boolean holdElapsed(Reservation reservation, Instant now) {
        return reservation.status() == Status.PAYMENT_PENDING && reservation.holdExpiresAt() != null
                && !reservation.holdExpiresAt().isAfter(now);
    }

    @Override
    public void abandonSelection(UUID account, String id) {
        tx.executeWithoutResult(status -> store.find(id, true).filter(row -> row.account().equals(account)).ifPresent(row -> {
            var now = clock.instant();
            if (expireIfDue(row, now)) return;
            switch (row.reservation().status()) {
                case SEAT_SELECTION -> expire(row, now, false);
                case PAYMENT_PENDING, CONFIRMING -> throw new Rejected("BOOKING_IN_PROGRESS");
                case CONFIRMED, CANCELLED -> throw new Rejected("ITEM_NOT_FOUND");
                case EXPIRED -> { }
            }
        }));
    }

    @Scheduled(fixedDelayString = "${tourist.transport.expiry-sweep-ms:30000}")
    public void expireDue() {
        Instant now = clock.instant();
        var due = jdbc.sql("""
                SELECT id FROM transport.reservation WHERE status='PAYMENT_PENDING' AND hold_expires_at<=:now
                ORDER BY hold_expires_at,id LIMIT 100
                """).param("now", utc(now)).query(String.class).list();
        for (String id : due) tx.executeWithoutResult(status -> store.find(id, true).ifPresent(row -> expireIfDue(row, now)));
    }

    boolean expireIfDue(Stored row, Instant now) {
        if (!holdElapsed(row.reservation(), now)) return false;
        expire(row, now, false);
        return true;
    }

    void expire(Stored row, Instant now, boolean paymentFailed) {
        store.moveSeats(row, "held", "available");
        jdbc.sql("""
                UPDATE transport.reservation SET status='EXPIRED',confirming_since=NULL,payment_check_after=NULL
                WHERE id=:id
                """).param("id", row.reservation().id()).update();
        if (row.reservation().holdExpiresAt() != null) {
            events.changed(row.reservation().id(), now, paymentFailed);
        }
    }

    void requireOrdinary(long trip, Instant now) {
        String eventId = holiday.eventsFor(List.of(trip), now).get(trip);
        if (eventId != null) throw Rejected.holidayOnly(eventId);
    }

    Stored owned(UUID account, String id, boolean lock) {
        return store.find(id, lock).filter(row -> row.account().equals(account))
                .orElseThrow(() -> new Rejected("RESERVATION_NOT_FOUND"));
    }

    @Override
    public Quote quote(UUID account, String id) {
        return refund(confirmed(account, id, false));
    }

    @Override
    public Cancelled cancel(UUID account, String id) {
        var attempt = tx.execute(status -> {
            var row = confirmed(account, id, true);
            var quote = refund(row);
            if (quote.refundAmount() == 0) return new RefundAttempt(quote, null);
            var request = toss.prepareCancellation(row.paymentKey(), quote.refundAmount(),
                    "cancel-" + id, "고객의 교통 예약 취소").orElseThrow(() -> new Rejected("REFUND_FAILED"));
            if (row.cancellationQuoteAt() == null) {
                jdbc.sql("UPDATE transport.reservation SET cancellation_quote_at=:time WHERE id=:id")
                        .param("time", utc(clock.instant())).param("id", id).update();
            }
            return new RefundAttempt(quote, request);
        });
        return tx.execute(status -> {
            var row = confirmed(account, id, true);
            var quote = attempt.quote();
            if (attempt.request() != null) {
                String order = TransportPayments.order(id);
                var result = toss.cancel(attempt.request());
                if (!refunded(result, row, order, quote) && !refunded(toss.lookup(order), row, order, quote)) {
                    throw new Rejected("REFUND_FAILED");
                }
            }
            var now = clock.instant();
            store.moveSeats(row, "sold", "available");
            jdbc.sql("""
                    UPDATE transport.reservation SET status='CANCELLED',cancelled_at=:now,refunded_amount=:refund
                    WHERE id=:id
                    """).param("now", utc(now)).param("refund", quote.refundAmount()).param("id", id).update();
            events.changed(id, now, false);
            return new Cancelled(store.find(id, false).orElseThrow().reservation(), quote);
        });
    }

    private record RefundAttempt(Quote quote, HttpRequest request) {}

    private static boolean refunded(TossGateway.Result result, Stored row, String order, Quote quote) {
        return result instanceof TossGateway.Payment payment
                && payment.refunded(row.paymentKey(), order, quote.originalAmount(), quote.refundAmount());
    }

    private Stored confirmed(UUID account, String id, boolean lock) {
        var row = owned(account, id, lock);
        if (row.reservation().status() != Status.CONFIRMED) throw new Rejected("NOT_CANCELLABLE");
        return row;
    }

    private Quote refund(Stored row) {
        var booking = row.reservation();
        var now = row.cancellationQuoteAt() == null ? clock.instant() : row.cancellationQuoteAt();
        int feePercent = !now.isBefore(booking.startsAt()) ? 15
                : now.atZone(SEOUL).toLocalDate().equals(booking.selection().date()) ? 5 : 0;
        long fee = booking.amount() * feePercent / 100;
        return new Quote(booking.id(), booking.amount(), feePercent, fee, booking.amount() - fee, POLICY);
    }
}
