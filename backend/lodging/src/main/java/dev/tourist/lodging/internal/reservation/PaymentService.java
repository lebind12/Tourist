package dev.tourist.lodging.internal.reservation;

import dev.tourist.shared.api.payment.TossGateway;
import dev.tourist.lodging.api.LodgingBookings.Reservation;
import dev.tourist.lodging.api.LodgingBookings.Status;
import dev.tourist.lodging.api.LodgingFaultControls;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import static dev.tourist.lodging.internal.reservation.PaymentState.Source;

@Service
public class PaymentService {
    private static final Duration SWEEP_BUDGET = Duration.ofSeconds(10);
    private static final String ORDER_PREFIX = "lodging-";
    private final PaymentState state;
    private final TossGateway toss;
    private final LodgingFaultControls faults;
    private final Clock clock;

    PaymentService(PaymentState state, TossGateway toss, LodgingFaultControls faults, Clock clock) {
        this.state = state;
        this.toss = toss;
        this.faults = faults;
        this.clock = clock;
    }

    PaymentState.Prepared prepare(UUID account, String id, String name) {
        return state.prepare(account, id, name);
    }

    Reservation approve(UUID account, String order, String key, long amount) {
        String id = reservationId(order);
        if (id == null) throw new PaymentRejected("RESERVATION_NOT_FOUND");
        if (!toss.configured()) throw new PaymentRejected("PAYMENT_NOT_AVAILABLE");
        var settings = faults.current();
        var claim = state.claim(account, id, amount, key, toss.approvalLeaseSeconds(settings.approvalDelaySeconds()));
        if (!claim.send()) return claim.row().reservation();

        String attempt = UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)).toString();
        var result = toss.approve(key, order, claim.row().reservation().amount(), "approve-" + id + "-" + attempt,
                settings.approvalDelaySeconds(), settings.dropApprovalResponse());
        if (result instanceof TossGateway.Payment payment && PaymentState.matches(claim.row(), payment)
                && payment.status().equals("DONE")) {
            var updated = state.confirm(claim.row());
            if (updated.status() == Status.CONFIRMED) return updated;
            throw new PaymentRejected("HOLD_EXPIRED");
        }
        if (result instanceof TossGateway.Declined) {
            state.declined(claim.row());
            throw new PaymentRejected("PAYMENT_DECLINED");
        }
        state.uncertain(claim.row());
        throw new PaymentRejected("PAYMENT_UNKNOWN", id);
    }

    void webhook(String order) {
        String id = reservationId(order);
        if (id != null && toss.configured()) {
            state.claimLookup(id, toss.approvalLeaseSeconds(0)).ifPresent(row ->
                    state.reconcile(row, toss.lookup(orderId(id)), Source.WEBHOOK, clock.instant()));
        }
    }

    @Scheduled(fixedDelayString = "${tourist.lodging.payment-sweep-ms:60000}", scheduler = "lodgingPaymentScheduler")
    public void reconcileDue() {
        if (!toss.configured()) return;
        Instant now = clock.instant();
        long deadline = System.nanoTime() + SWEEP_BUDGET.toNanos();
        for (String id : state.due(now)) {
            if (deadline - System.nanoTime() <= 0) return;
            var attempt = state.claimLookup(id, toss.approvalLeaseSeconds(0));
            if (attempt.isEmpty()) continue;
            long left = deadline - System.nanoTime();
            if (left <= 0) return;
            var result = toss.lookup(orderId(id), Duration.ofNanos(left));
            state.reconcile(attempt.get(), result, Source.BATCH, now);
        }
    }

    static String orderId(String id) { return ORDER_PREFIX + id; }

    private static String reservationId(String order) {
        return order.startsWith(ORDER_PREFIX + "R-") ? order.substring(ORDER_PREFIX.length()) : null;
    }
}
