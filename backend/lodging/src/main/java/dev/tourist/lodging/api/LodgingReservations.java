package dev.tourist.lodging.api;

import dev.tourist.lodging.api.LodgingBookings.Reservation;
import dev.tourist.lodging.api.LodgingBookings.Status;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface LodgingReservations {
    List<Entry> list(UUID account, boolean past);
    Optional<Entry> entry(UUID account, String id);
    Optional<SupportSummary> supportSummary(UUID account, String id);
    Quote quote(UUID account, String id);
    Cancelled cancel(UUID account, String id);

    record Entry(Reservation reservation, Instant startsAt, Instant endsAt, List<Double> point) { }

    record SupportSummary(String id, Status status, String title) { }

    record Quote(String reservationId, long originalAmount, int feeRate, long feeAmount, long refundAmount,
                 Policy policy) { }

    record Policy(String article, List<Rule> rules) { }

    record Rule(String when, String terms) { }

    record Cancelled(Reservation reservation, Quote quote) { }

    enum Reason { RESERVATION_NOT_FOUND, NOT_CANCELLABLE, REFUND_FAILED }

    final class Rejected extends RuntimeException {
        private final Reason reason;

        public Rejected(Reason reason) {
            super(reason.name());
            this.reason = reason;
        }

        public Reason reason() { return reason; }
    }
}
