package dev.tourist.lodging.api;

import java.util.Optional;

import dev.tourist.lodging.api.LodgingQueries.Point;

@FunctionalInterface
public interface AttractionLocations {
    Optional<Point> find(long attractionId);
}
