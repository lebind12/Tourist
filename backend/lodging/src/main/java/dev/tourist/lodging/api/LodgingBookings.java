package dev.tourist.lodging.api;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

public interface LodgingBookings {
    Optional<Offer> offer(Selection selection);
    LodgingQueries.Alternatives alternatives(Selection selection);
    default Reservation hold(UUID account, Selection selection) {
        return hold(account, selection, null);
    }

    Reservation hold(UUID account, Selection selection, String previousReservation);
    Optional<Reservation> find(UUID account, String id);
    void assertCartReplacementAllowed(UUID account, String id);

    record Selection(String lodgingId, String roomId, LocalDate checkIn, LocalDate checkOut, int guests) {
        public static Selection parse(JsonNode draft) {
            if (!draft.isObject() || draft.size() != 5 || !draft.path("lodgingId").isString()
                    || !draft.path("roomId").isString() || !draft.path("guests").isIntegralNumber()
                    || !draft.path("guests").canConvertToInt()) throw new Rejected(Reason.INVALID_SELECTION);
            try {
                return new Selection(draft.path("lodgingId").asString(null), draft.path("roomId").asString(null),
                        LocalDate.parse(draft.path("checkIn").asString("")), LocalDate.parse(draft.path("checkOut").asString("")),
                        draft.path("guests").asInt());
            } catch (DateTimeParseException invalid) {
                throw new Rejected(Reason.INVALID_SELECTION);
            }
        }

        public long property() { return id(lodgingId); }
        public long room() { return id(roomId); }

        public Selection {
            id(lodgingId);
            id(roomId);
            if (checkIn == null || checkOut == null || checkIn.getYear() < 1900 || checkOut.getYear() > 9999
                    || !checkOut.isAfter(checkIn) || checkOut.isAfter(checkIn.plusDays(60)) || guests < 1 || guests > 8) {
                throw new Rejected(Reason.INVALID_SELECTION);
            }
        }

        private static long id(String value) {
            if (value != null && value.matches("[1-9][0-9]{0,18}")) {
                try { return Long.parseLong(value); }
                catch (NumberFormatException ignored) { }
            }
            throw new Rejected(Reason.INVALID_SELECTION);
        }
    }

    enum Status { PAYMENT_PENDING, CONFIRMING, CONFIRMED, EXPIRED, CANCELLED }

    record Offer(String title, String detail, Instant startsAt, Instant endsAt, List<Double> point, long amount) { }

    record Reservation(String id, Status status, String title, String detail, Selection selection, long amount,
                       Instant holdExpiresAt, String guestName, Instant paidAt) { }

    enum Reason { INVALID_SELECTION, SOLD_OUT, ALREADY_BOOKED, BOOKING_IN_PROGRESS }

    final class Rejected extends RuntimeException {
        private final Reason reason;
        private final Selection selection;
        public Rejected(Reason reason) { this(reason, null); }
        public Rejected(Reason reason, Selection selection) {
            super(reason.name());
            this.reason = reason;
            this.selection = selection;
        }
        public Reason reason() { return reason; }
        public Selection selection() { return selection; }
    }
}
