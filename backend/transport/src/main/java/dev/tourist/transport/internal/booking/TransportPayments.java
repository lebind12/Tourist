package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.payment.TossGateway;
import dev.tourist.transport.api.TransportBookings.Confirmed;
import dev.tourist.transport.api.TransportBookings.Rejected;
import dev.tourist.transport.api.TransportBookings.Reservation;
import dev.tourist.transport.api.TransportBookings.Status;
import dev.tourist.transport.internal.booking.TransportBookingStore.Stored;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static dev.tourist.transport.internal.booking.TransportBookingStore.utc;

@Service
class TransportPayments {
    private static final String PREFIX = "transport-";
    private final TransportBookingService bookings;
    private final TransportBookingStore store;
    private final TossGateway toss;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    TransportPayments(TransportBookingService bookings, TransportBookingStore store, TossGateway toss, JdbcClient jdbc,
            Clock clock, ApplicationEventPublisher events, PlatformTransactionManager transactions) {
        this.bookings = bookings;
        this.store = store;
        this.toss = toss;
        this.jdbc = jdbc;
        this.clock = clock;
        this.events = events;
        this.tx = new TransactionTemplate(transactions);
    }

    record Prepared(String orderId, long amount, String orderName, String customerKey) {}
    private record Claim(Stored row, boolean send) {}

    Prepared prepare(UUID account, String id) {
        return tx.execute(status -> {
            var row = bookings.owned(account, id, true);
            requirePayable(row, clock.instant());
            var label = row.reservation().title();
            label = label.substring(0, label.offsetByCodePoints(0, Math.min(100, label.codePointCount(0, label.length()))));
            String customer = jdbc.sql("""
                    INSERT INTO transport.payment_customer(account_id) VALUES(:account)
                    ON CONFLICT(account_id) DO UPDATE SET account_id=EXCLUDED.account_id RETURNING customer_key
                    """).param("account", account).query(UUID.class).single().toString();
            return new Prepared(order(id), row.reservation().amount(), label, customer);
        });
    }

    Reservation approve(UUID account, String order, String key, long amount) {
        String id = reservationId(order).orElseThrow(() -> new Rejected("RESERVATION_NOT_FOUND"));
        Claim claim = tx.execute(status -> claim(account, id, key, amount));
        if (!claim.send()) return claim.row().reservation();

        String attempt = UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)).toString();
        var result = toss.approve(key, order, amount, "approve-" + id + "-" + attempt, 0, false);
        var updated = tx.execute(status -> finishApproval(id, key, result));
        if (updated.status() == Status.CONFIRMED) return updated;
        if (updated.status() == Status.EXPIRED) throw new Rejected("HOLD_EXPIRED");
        if (updated.status() == Status.PAYMENT_PENDING) throw new Rejected("PAYMENT_DECLINED");
        throw new Rejected("PAYMENT_UNKNOWN", id);
    }

    private Claim claim(UUID account, String id, String key, long amount) {
        var row = bookings.owned(account, id, true);
        var booking = row.reservation();
        if (booking.amount() != amount) throw new Rejected("AMOUNT_MISMATCH");
        if (booking.status() == Status.CONFIRMED && key.equals(row.paymentKey())) return new Claim(row, false);
        if (booking.status() == Status.CONFIRMING && key.equals(row.paymentKey())) throw new Rejected("PAYMENT_UNKNOWN", id);
        Instant now = clock.instant();
        requirePayable(row, now);
        if (!toss.configured()) throw new Rejected("PAYMENT_NOT_AVAILABLE");
        jdbc.sql("""
                UPDATE transport.reservation SET status='CONFIRMING',payment_key=:key,confirming_since=:now,
                    payment_check_after=:after WHERE id=:id
                """).param("key", key).param("now", utc(now))
                .param("after", utc(now.plusSeconds(toss.approvalLeaseSeconds(0)))).param("id", id).update();
        return new Claim(row, true);
    }

    private Reservation finishApproval(String id, String key, TossGateway.Result result) {
        var row = store.find(id, true).orElseThrow();
        if (!key.equals(row.paymentKey())) throw new Rejected("PAYMENT_NOT_AVAILABLE");
        if (row.reservation().status() != Status.CONFIRMING) return row.reservation();
        Instant now = clock.instant();
        if (result instanceof TossGateway.Payment payment && matches(row, payment) && payment.status().equals("DONE")) {
            confirm(row, now);
        } else if (result instanceof TossGateway.Declined) {
            if (!row.reservation().holdExpiresAt().isAfter(now)) {
                bookings.expire(row);
            } else {
                jdbc.sql("""
                        UPDATE transport.reservation SET status='PAYMENT_PENDING',payment_key=NULL,confirming_since=NULL,
                            payment_check_after=NULL WHERE id=:id
                        """).param("id", id).update();
            }
        } else {
            nextCheck(id, now);
        }
        return store.find(id, false).orElseThrow().reservation();
    }

    void webhook(String order) {
        reservationId(order).ifPresent(id -> reconcile(id, "WEBHOOK", Duration.ofSeconds(10)));
    }

    @Scheduled(fixedDelayString = "${tourist.transport.payment-sweep-ms:60000}", scheduler = "transportPaymentScheduler")
    public void reconcileDue() {
        if (!toss.configured()) return;
        var due = jdbc.sql("""
                SELECT id FROM transport.reservation WHERE status='CONFIRMING' AND payment_check_after<=:now
                ORDER BY payment_check_after,id LIMIT 100
                """).param("now", utc(clock.instant())).query(String.class).list();
        long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        for (String id : due) {
            long remaining = deadline - System.nanoTime();
            if (remaining <= 0) break;
            reconcile(id, "BATCH", Duration.ofNanos(remaining));
        }
    }

    private void reconcile(String id, String source, Duration budget) {
        if (!toss.configured()) return;
        Instant at = clock.instant();
        var lease = tx.execute(status -> {
            var row = store.find(id, true).filter(candidate -> candidate.reservation().status() == Status.CONFIRMING
                    && !candidate.checkAfter().isAfter(at));
            row.ifPresent(candidate -> nextCheck(id, at.plusSeconds(Math.max(60, toss.approvalLeaseSeconds(0)))));
            return row;
        });
        lease.ifPresent(attempt -> {
            var response = toss.lookup(order(id), budget);
            tx.executeWithoutResult(status -> resolve(attempt, response, source, at));
        });
    }

    private void resolve(Stored attempt, TossGateway.Result result, String source, Instant at) {
        String id = attempt.reservation().id();
        var row = store.find(id, true).orElseThrow();
        if (row.reservation().status() != Status.CONFIRMING || !attempt.paymentKey().equals(row.paymentKey())) return;
        Instant now = clock.instant();
        String observed = switch (result) {
            case TossGateway.Payment payment -> matches(row, payment) ? payment.status() : "MISMATCH";
            case TossGateway.Missing missing -> "NOT_FOUND_PAYMENT";
            default -> "UNAVAILABLE";
        };
        String resolution = "REMAINING";
        if (observed.equals("DONE")) {
            confirm(row, now);
            resolution = "CONFIRMED";
        } else if (observed.equals("ABORTED") || observed.equals("CANCELED") || observed.equals("EXPIRED")
                || observed.equals("NOT_FOUND_PAYMENT") && !now.isBefore(row.confirmingSince().plusSeconds(600))) {
            bookings.expire(row);
            resolution = "EXPIRED";
        }
        jdbc.sql("""
                INSERT INTO transport.payment_reconciliation(reservation_id,source,provider_result,resolution,checked_at)
                VALUES (:id,:source,:provider,:resolution,:at)
                """).param("id", id).param("source", source).param("provider", observed)
                .param("resolution", resolution).param("at", utc(at)).update();
    }

    private void requirePayable(Stored row, Instant now) {
        var booking = row.reservation();
        if (booking.status() == Status.EXPIRED || booking.status() == Status.PAYMENT_PENDING
                && !booking.holdExpiresAt().isAfter(now)) throw new Rejected("HOLD_EXPIRED");
        if (booking.status() != Status.PAYMENT_PENDING) throw new Rejected("PAYMENT_NOT_AVAILABLE");
        bookings.requireOrdinary(row.trip(), now);
    }

    private void confirm(Stored row, Instant now) {
        String id = row.reservation().id();
        store.moveSeats(row, "held", "sold");
        jdbc.sql("""
                UPDATE transport.reservation SET status='CONFIRMED',paid_at=:now,confirming_since=NULL,
                    payment_check_after=NULL WHERE id=:id
                """).param("now", utc(now)).param("id", id).update();
        events.publishEvent(new Confirmed(id));
    }

    private void nextCheck(String id, Instant when) {
        jdbc.sql("UPDATE transport.reservation SET payment_check_after=:at WHERE id=:id")
                .param("at", utc(when)).param("id", id).update();
    }

    private static boolean matches(Stored row, TossGateway.Payment payment) {
        return payment.matches(row.paymentKey(), order(row.reservation().id()), row.reservation().amount());
    }

    static String order(String id) {
        return PREFIX + id;
    }

    private static Optional<String> reservationId(String order) {
        return order.startsWith(PREFIX + "T-") ? Optional.of(order.substring(PREFIX.length())) : Optional.empty();
    }
}
