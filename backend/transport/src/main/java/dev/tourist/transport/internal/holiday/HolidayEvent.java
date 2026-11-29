package dev.tourist.transport.internal.holiday;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

record HolidayEvent(String id, String name, Instant opensAt, LocalDate travelFrom, LocalDate travelTo,
                    int capacity, int maxPerSecond, int maxSeats, boolean alwaysOpen, List<Route> routes) {

    static final String SEOUL_ZONE = "Asia/Seoul";
    static final ZoneId SEOUL = ZoneId.of(SEOUL_ZONE);

    Status statusAt(Instant now) {
        if (alwaysOpen) {
            return Status.OPEN;
        }
        if (LocalDate.ofInstant(now, SEOUL).isAfter(travelTo)) {
            return Status.CLOSED;
        }
        return now.isBefore(opensAt) ? Status.UPCOMING : Status.OPEN;
    }

    enum Status { UPCOMING, OPEN, CLOSED }

    enum Mode { RAIL, BUS }

    record Route(String from, String to, Mode mode, String source, String fromSourceId, String toSourceId) {
    }
}
