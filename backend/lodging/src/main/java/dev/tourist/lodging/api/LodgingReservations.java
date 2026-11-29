package dev.tourist.lodging.api;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import dev.tourist.lodging.api.LodgingBookings.Reservation;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface LodgingReservations {
    Quote quote(UUID account, String id);
    Cancelled cancel(UUID account, String id);

    record Entry(Reservation reservation, Instant startsAt, Instant endsAt, List<Double> point) { }

    record Quote(String reservationId, long originalAmount, int feeRate, long feeAmount, long refundAmount,
                 Policy policy) { }

    record Policy(String article, List<Rule> rules) { }

    record Rule(String when, String terms) { }

    record Cancelled(@JsonIgnore Entry entry, Quote quote) {
        @JsonProperty("reservation")
        public Reservation reservation() { return entry.reservation(); }
    }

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
