package dev.tourist.transport.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Optional;
import dev.tourist.transport.api.TransportQueries.Mode;

public interface TripCartOffers {
    Optional<Offer> find(long trip, LocalDate date, Grade grade, int passengers);
    Optional<Offer> findByKey(String stableKey, LocalDate date, Grade grade, int passengers);

    enum Grade { STANDARD, FIRST }

    record Offer(long tripId, String stableKey, Mode mode, String title, String detail, Instant startsAt, Instant endsAt,
                 String routeId, long amount, long remaining) { }
}
