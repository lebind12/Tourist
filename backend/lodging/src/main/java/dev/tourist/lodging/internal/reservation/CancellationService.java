package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingBookings.Status;
import dev.tourist.lodging.api.LodgingReservations;
import dev.tourist.lodging.internal.reservation.ReservationStore.Stored;
import java.net.http.HttpRequest;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static dev.tourist.lodging.internal.reservation.ReservationStore.SEOUL;
import static dev.tourist.lodging.internal.reservation.ReservationStore.utc;

@Service
class CancellationService implements LodgingReservations {
    private static final Policy POLICY = new Policy("규정 2.3 숙소 예약 취소", List.of(
            new Rule("체크인 7일 전까지", "100% 환불"),
            new Rule("체크인 3~6일 전", "70% 환불"),
            new Rule("체크인 1~2일 전", "50% 환불"),
            new Rule("체크인 당일 및 이후", "환불 없음")));
    private final ReservationStore reservations;
    private final JdbcClient jdbc;
    private final Clock clock;
    private final TossGateway toss;
    private final TransactionTemplate transaction;

    CancellationService(ReservationStore reservations, JdbcClient jdbc, Clock clock, TossGateway toss,
                        PlatformTransactionManager transactions) {
        this.reservations = reservations;
        this.jdbc = jdbc;
        this.clock = clock;
        this.toss = toss;
        this.transaction = new TransactionTemplate(transactions);
    }

    @Override
    public List<Entry> list(UUID account, boolean past) {
        Instant now = clock.instant();
        Comparator<Entry> byUseTime = Comparator.comparing(Entry::startsAt).thenComparing(entry -> entry.reservation().id());
        return reservations.list(account).stream().filter(row ->
                (row.reservation().status() == Status.CANCELLED || !row.startsAt().isAfter(now)) == past)
                .map(CancellationService::asEntry).sorted(past ? byUseTime.reversed() : byUseTime).toList();
    }

    @Override
    public Optional<Entry> entry(UUID account, String id) {
        return owned(account, id, false).filter(row -> row.reservation().status() != Status.PAYMENT_PENDING)
                .map(CancellationService::asEntry);
    }

    @Override
    public Optional<SupportSummary> supportSummary(UUID account, String id) {
        return reservations.supportSummary(account, id, clock.instant());
    }

    @Override
    public Quote quote(UUID account, String id) {
        return refund(confirmed(account, id, false), clock.instant());
    }

    @Override
    public Cancelled cancel(UUID account, String id) {
        var attempt = transaction.execute(status -> {
            var row = confirmed(account, id, true);
            var now = clock.instant();
            var quote = refund(row, now);
            if (quote.refundAmount() == 0) return new RefundAttempt(quote, null);
            var request = toss.prepareCancellation(row.paymentKey(), quote.refundAmount(), "cancel-" + id)
                    .orElseThrow(() -> new Rejected(Reason.REFUND_FAILED));
            if (row.cancellationQuoteAt() == null) {
                // Persist the amount before dispatch. A lost response must reuse the same provider request.
                jdbc.sql("UPDATE lodging.reservation SET cancellation_quote_at=:when WHERE id=:id")
                        .param("when", utc(now)).param("id", id).update();
            }
            return new RefundAttempt(quote, request);
        });
        return transaction.execute(status -> {
            var row = confirmed(account, id, true);
            var quote = attempt.quote();
            if (attempt.request() != null) refundAtToss(row, quote, attempt.request());
            reservations.adjustInventory(row.reservation().selection(), 0, -1);
            jdbc.sql("""
                    UPDATE lodging.reservation SET status='CANCELLED',cancelled_at=:now,refunded_amount=:refund,
                        updated_at=:now WHERE id=:id
                    """).param("now", utc(clock.instant())).param("refund", quote.refundAmount()).param("id", id).update();
            return new Cancelled(reservations.find(id, false).orElseThrow().reservation(), quote);
        });
    }

    private record RefundAttempt(Quote quote, HttpRequest request) { }

    private void refundAtToss(Stored row, Quote quote, HttpRequest request) {
        var result = toss.cancel(request);
        if (refundMatches(row, quote, result)) return;

        // Confirmation by lookup also covers a successful refund whose response was lost.
        var lookup = toss.lookup(PaymentService.orderId(quote.reservationId()));
        if (!refundMatches(row, quote, lookup)) throw new Rejected(Reason.REFUND_FAILED);
    }

    private static boolean refundMatches(Stored row, Quote quote, TossGateway.Result result) {
        return result instanceof TossGateway.Payment payment && PaymentState.matches(row, payment)
                && (payment.status().equals("CANCELED") || payment.status().equals("PARTIAL_CANCELED"))
                && payment.balance() == quote.originalAmount() - quote.refundAmount();
    }

    private Optional<Stored> owned(UUID account, String id, boolean lock) {
        return reservations.find(id, lock).filter(row -> row.account().equals(account));
    }

    private Stored confirmed(UUID account, String id, boolean lock) {
        var stored = owned(account, id, lock).orElseThrow(() -> new Rejected(Reason.RESERVATION_NOT_FOUND));
        if (stored.reservation().status() != Status.CONFIRMED) throw new Rejected(Reason.NOT_CANCELLABLE);
        return stored;
    }

    private Quote refund(Stored stored, Instant now) {
        var reservation = stored.reservation();
        Instant quoteAt = stored.cancellationQuoteAt() == null ? now : stored.cancellationQuoteAt();
        long days = ChronoUnit.DAYS.between(quoteAt.atZone(SEOUL).toLocalDate(), reservation.selection().checkIn());
        int percent = days >= 7 ? 100 : days >= 3 ? 70 : days >= 1 ? 50 : 0;
        long refund = reservation.amount() * percent / 100_000 * 1_000;
        return new Quote(reservation.id(), reservation.amount(), 100 - percent, reservation.amount() - refund, refund, POLICY);
    }

    private static Entry asEntry(Stored row) {
        return new Entry(row.reservation(), row.startsAt(), row.endsAt(), row.point());
    }
}
