package dev.tourist.lodging.internal.reservation;

import dev.tourist.shared.api.payment.TossGateway;
import dev.tourist.lodging.internal.demo.DemoLodging;
import dev.tourist.lodging.api.LodgingBookings.Reservation;
import dev.tourist.lodging.api.LodgingBookings.Status;
import dev.tourist.lodging.internal.reservation.ReservationStore.Stored;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static dev.tourist.lodging.internal.reservation.ReservationStore.utc;

@Service
class PaymentState {
    private final ReservationStore reservations;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final ReservationEvents events;
    private final TossGateway toss;

    PaymentState(ReservationStore reservations, JdbcClient jdbc, Clock clock, ReservationEvents events, TossGateway toss) {
        this.reservations = reservations;
        this.jdbc = jdbc;
        this.clock = clock;
        this.events = events;
        this.toss = toss;
    }

    record Prepared(String orderId, long amount, String orderName, String customerKey) { }

    record Claim(Stored row, boolean send) { }

    enum Source { BATCH, WEBHOOK }

    @Transactional
    public Prepared prepare(UUID account, String id, String name) {
        var row = owned(account, id);
        var now = clock.instant();
        requirePayable(row.reservation(), now);
        requireTestPaymentForDemo(row.reservation());
        jdbc.sql("UPDATE lodging.reservation SET guest_name=:guest,updated_at=:now WHERE id=:id")
                .param("guest", name).param("now", utc(now)).param("id", id).update();
        String customer = jdbc.sql("""
                INSERT INTO lodging.payment_customer(account_id) VALUES (:account)
                ON CONFLICT(account_id) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING customer_key
                """).param("account", account).query(UUID.class).single().toString();
        String fullName = row.reservation().title() + " " + row.reservation().detail();
        String label = fullName.substring(0, fullName.offsetByCodePoints(0, Math.min(100, fullName.codePointCount(0, fullName.length()))));
        return new Prepared(PaymentService.orderId(id), row.reservation().amount(), label, customer);
    }

    @Transactional
    public Claim claim(UUID account, String id, long amount, String key, long leaseSeconds) {
        var row = owned(account, id);
        var reservation = row.reservation();
        if (amount != reservation.amount()) throw new PaymentRejected("AMOUNT_MISMATCH");
        if (reservation.status() == Status.CONFIRMED && key.equals(row.paymentKey())) return new Claim(row, false);
        if (reservation.status() == Status.CONFIRMING) {
            if (key.equals(row.paymentKey())) throw new PaymentRejected("PAYMENT_UNKNOWN", id);
            throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
        }
        Instant now = clock.instant();
        requirePayable(reservation, now);
        requireTestPaymentForDemo(reservation);
        if (reservation.guestName() == null) throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
        // Persist a confirming reservation before the request can reach Toss.
        jdbc.sql("""
                UPDATE lodging.reservation SET status='CONFIRMING',payment_key=:key,confirming_since=:now,
                    payment_check_after=:checkAfter,updated_at=:now WHERE id=:id
                """).param("key", key).param("now", utc(now)).param("checkAfter", utc(now.plusSeconds(leaseSeconds)))
                .param("id", id).update();
        events.changed(id, now);
        return new Claim(reservations.find(id, false).orElseThrow(), true);
    }

    private void requireTestPaymentForDemo(Reservation reservation) {
        if (reservation.selection().property() == DemoLodging.ID && !toss.testMode()) {
            throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
        }
    }

    @Transactional
    public Reservation confirm(Stored attempt) {
        var current = lockAttempt(attempt);
        if (current.reservation().status() == Status.CONFIRMING) markConfirmed(current, clock.instant());
        return reservations.find(attempt.reservation().id(), false).orElseThrow().reservation();
    }

    @Transactional
    public void declined(Stored attempt) {
        var current = lockAttempt(attempt);
        if (current.reservation().status() != Status.CONFIRMING) return;
        var now = clock.instant();
        jdbc.sql("""
                UPDATE lodging.reservation SET status='PAYMENT_PENDING',payment_key=NULL,confirming_since=NULL,
                    payment_check_after=NULL,updated_at=:now WHERE id=:id
                """).param("now", utc(now)).param("id", current.reservation().id()).update();
        events.changed(current.reservation().id(), now);
    }

    @Transactional
    public void uncertain(Stored attempt) {
        var current = lockAttempt(attempt);
        if (current.reservation().status() != Status.CONFIRMING) return;
        nextCheck(current.reservation().id(), clock.instant());
    }

    List<String> due(Instant time) {
        return jdbc.sql("""
                SELECT id FROM lodging.reservation WHERE status='CONFIRMING' AND payment_check_after<=:now
                ORDER BY payment_check_after,id LIMIT 100
                """).param("now", utc(time)).query(String.class).list();
    }

    @Transactional
    public Optional<Stored> claimLookup(String id, long leaseSeconds) {
        var now = clock.instant();
        var found = reservations.find(id, true).filter(row -> row.reservation().status() == Status.CONFIRMING
                && !row.paymentCheckAfter().isAfter(now));
        found.ifPresent(row -> nextCheck(id, now.plusSeconds(leaseSeconds)));
        return found;
    }

    @Transactional
    public void reconcile(Stored attempt, TossGateway.Result provider, Source source, Instant runAt) {
        var current = reservations.find(attempt.reservation().id(), true).orElseThrow();
        if (current.reservation().status() != Status.CONFIRMING || !attempt.paymentKey().equals(current.paymentKey())) return;

        String observed = "UNAVAILABLE";
        String resolution = "REMAINING";
        var now = clock.instant();
        if (provider instanceof TossGateway.Payment payment) {
            observed = matches(current, payment) ? payment.status() : "MISMATCH";
            switch (observed) {
                case "DONE" -> {
                    markConfirmed(current, now);
                    resolution = "CONFIRMED";
                }
                case "ABORTED", "CANCELED", "EXPIRED" -> resolution = expire(current, now);
                default -> { }
            }
        } else if (provider instanceof TossGateway.Missing) {
            // An authenticated payment may still be within Toss's ten-minute approval window.
            observed = "NOT_FOUND_PAYMENT";
            if (!now.isBefore(current.confirmingSince().plusSeconds(600))) resolution = expire(current, now);
        }
        jdbc.sql("""
                INSERT INTO lodging.payment_reconciliation(reservation_id,source,provider_result,resolution,checked_at)
                VALUES (:id,:source,:provider,:resolution,:at)
                """).param("id", current.reservation().id()).param("source", source.name()).param("provider", observed)
                .param("resolution", resolution).param("at", utc(runAt)).update();
    }

    static boolean matches(Stored row, TossGateway.Payment payment) {
        return payment.matches(row.paymentKey(), PaymentService.orderId(row.reservation().id()), row.reservation().amount());
    }

    private Stored owned(UUID account, String id) {
        return reservations.find(id, true).filter(row -> account.equals(row.account()))
                .orElseThrow(() -> new PaymentRejected("RESERVATION_NOT_FOUND"));
    }

    private Stored lockAttempt(Stored attempt) {
        var current = reservations.find(attempt.reservation().id(), true).orElseThrow();
        if (!attempt.paymentKey().equals(current.paymentKey())) throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
        return current;
    }

    private static void requirePayable(Reservation reservation, Instant now) {
        if (reservation.status() == Status.EXPIRED || reservation.status() == Status.PAYMENT_PENDING
                && !reservation.holdExpiresAt().isAfter(now)) throw new PaymentRejected("HOLD_EXPIRED");
        if (reservation.status() != Status.PAYMENT_PENDING) throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
    }

    private void nextCheck(String id, Instant time) {
        jdbc.sql("UPDATE lodging.reservation SET payment_check_after=:at WHERE id=:id")
                .param("at", utc(time)).param("id", id).update();
    }

    private void markConfirmed(Stored row, Instant now) {
        var reservation = row.reservation();
        reservations.adjustInventory(reservation.selection(), -1, 1);
        jdbc.sql("""
                UPDATE lodging.reservation SET status='CONFIRMED', paid_at=:now,updated_at=:now,
                    confirming_since=NULL,payment_check_after=NULL WHERE id=:id
                """).param("id", reservation.id()).param("now", utc(now)).update();
        events.changed(reservation.id(), now);
    }

    private String expire(Stored row, Instant now) {
        reservations.expire(row, now);
        events.changed(row.reservation().id(), now, true);
        return "EXPIRED";
    }
}
