package dev.tourist.transport.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Optional;

public interface TripCartOffers {
    Optional<Offer> find(long trip, LocalDate date, Grade grade, int passengers);

    enum Grade { STANDARD, FIRST }

    record Offer(String title, String detail, Instant startsAt, String routeId, long amount) { }
}
