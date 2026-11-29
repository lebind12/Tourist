package dev.tourist.transport.internal;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;

public record TripTimes(ZonedDateTime departure, ZonedDateTime arrival) {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    public static TripTimes on(LocalDate date, LocalTime departure, LocalTime arrival) {
        var arrivalDate = arrival.isAfter(departure) ? date : date.plusDays(1);
        return new TripTimes(date.atTime(departure).atZone(SEOUL), arrivalDate.atTime(arrival).atZone(SEOUL));
    }
}
