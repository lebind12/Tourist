package dev.tourist.lodging.api;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;

public interface LodgingQueries {
    Page search(Search search);

    default Optional<Detail> detail(long lodgingId, Stay stay) {
        return detail(lodgingId, stay, Optional.empty());
    }

    Optional<Detail> detail(long lodgingId, Stay stay, Optional<Point> origin);

    Optional<Room> quote(long lodgingId, long roomId, Stay stay);

    Alternatives alternatives(long lodgingId, long roomId, Stay stay);

    record Point(double lng, double lat) {
        public List<Double> coordinates() {
            return List.of(lng, lat);
        }
    }

    record Bounds(double west, double south, double east, double north) {
        public Point center() {
            return new Point((west + east) / 2, (south + north) / 2);
        }
    }

    record Stay(LocalDate checkIn, LocalDate checkOut, int guests) {
        public Integer nights() {
            return checkIn == null ? null : Math.toIntExact(ChronoUnit.DAYS.between(checkIn, checkOut));
        }

        public Stay shift(int days) {
            return new Stay(checkIn.plusDays(days), checkOut.plusDays(days), guests);
        }
    }

    record Search(Point origin, Bounds bounds, Stay stay, PropertyType type, int minNightlyPrice,
                  int maxNightlyPrice, int maxDistanceMeters, Sort sort, int page, int limit) {
    }

    enum PropertyType { HOTEL, MOTEL, PENSION, GUESTHOUSE }

    enum Sort { DISTANCE, PRICE_ASC, PRICE_DESC }

    record Photo(String url, String alt) {
    }

    record Card(String id, String name, PropertyType type, List<Double> point,
                @JsonInclude(JsonInclude.Include.NON_NULL) Integer distanceMeters,
                long nightlyPrice, Long totalPrice, Integer nights, Photo photo) {
    }

    record Page(List<Card> items, int page, int limit, long total) {
    }

    record Room(String id, String name, int capacity, long nightlyPrice, Long totalPrice) {
    }

    record CheckIn(String from, String checkOutBy, String instructions, String parking) {
    }

    record Detail(@JsonUnwrapped Card card, List<Photo> photos, String description, List<Room> rooms,
                  List<String> facilities, CheckIn checkIn, String cancellationSummary) {
    }

    record Selection(String lodgingId, String roomId, LocalDate checkIn, LocalDate checkOut, int guests) {
    }

    enum Step { SAME_PROPERTY, NEARBY_PROPERTY, OTHER_DATE }

    record Alternative(Step step, Selection selection, String title, String detail, long totalPrice,
                       List<Double> point) {
    }

    record Alternatives(List<Alternative> items) {
    }
}
