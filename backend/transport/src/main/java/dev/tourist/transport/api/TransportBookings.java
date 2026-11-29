package dev.tourist.transport.api;

import dev.tourist.transport.api.TransportQueries.Selection;
import dev.tourist.transport.api.TransportQueries.Mode;
import java.time.Instant;
import java.util.stream.Collectors;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface TransportBookings {
    Reservation start(UUID account, UUID cartItem, Selection selection);
    void abandonSelection(UUID account, String id);
    Optional<Reservation> find(UUID account, String id);
    Quote quote(UUID account, String id);
    Cancelled cancel(UUID account, String id);

    enum Status { SEAT_SELECTION, PAYMENT_PENDING, CONFIRMING, CONFIRMED, EXPIRED, CANCELLED }
    record Seat(int carNumber, String seatNumber) {}
    record Reservation(String id, UUID cartItemId, Status status, Selection selection, Mode mode,
                       String title, String detail, String routeId,
                       long amount, Instant startsAt, Instant endsAt, Instant holdExpiresAt, Instant paidAt,
                       List<Seat> seats) {
        public String displayDetail() {
            if (seats.isEmpty()) return detail;
            return detail + " · " + seats.stream()
                    .map(seat -> mode == Mode.BUS ? seat.seatNumber() : seat.carNumber() + "호차 " + seat.seatNumber())
                    .collect(Collectors.joining(", "));
        }
    }
    record Rule(String when, String terms) {}
    record Policy(String article, List<Rule> rules) {}
    record Quote(String reservationId, long originalAmount, int feeRate, long feeAmount, long refundAmount,
                 Policy policy) {}
    record Cancelled(Reservation reservation, Quote quote) {}

    final class Rejected extends RuntimeException {
        private final String reservationId;
        private final String holidayEventId;

        public Rejected(String code) {
            this(code, null);
        }

        public Rejected(String code, String reservationId) {
            this(code, reservationId, null);
        }

        private Rejected(String code, String reservationId, String holidayEventId) {
            super(code);
            this.reservationId = reservationId;
            this.holidayEventId = holidayEventId;
        }

        public static Rejected holidayOnly(String eventId) {
            return new Rejected("HOLIDAY_ONLY", null, eventId);
        }

        public String holidayEventId() {
            return holidayEventId;
        }

        public String reservationId() {
            return reservationId;
        }
    }
}
