package dev.tourist.transport.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import tools.jackson.databind.JsonNode;

public interface TransportQueries {
    List<Stop> stops(String query, Mode mode);

    Optional<List<Trip>> trips(long from, long to, LocalDate date);

    Optional<Route> route(long from, long to);

    Optional<List<Alternative>> alternatives(long tripId, LocalDate date, GradeCode grade, int passengers);

    Optional<SeatMap> seatMap(long tripId);

    enum Mode { RAIL, BUS }

    enum GradeCode {
        STANDARD("일반실"), FIRST("특실");

        private final String label;

        GradeCode(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }

        public long fare(int baseFare) {
            // The sample timetable only carries the standard fare. Round the simulated first-class fare up to ₩100.
            return this == STANDARD ? baseFare : (baseFare * 13L + 999) / 1000 * 100;
        }
    }

    enum Step { NEARBY_TIME, OTHER_ROUTE, OTHER_DATE }

    record Stop(String id, String name, Mode mode, List<Double> point) {}

    record Grade(GradeCode code, String name, long fare, long remaining) {}

    record Trip(String id, String routeId, String vehicle, Mode mode, String from, String to,
                OffsetDateTime departureAt, OffsetDateTime arrivalAt, long minutes, List<Grade> grades,
                @JsonInclude(JsonInclude.Include.NON_NULL) String holidayEventId) {}

    record LineString(String type, List<List<Double>> coordinates) {}

    record Route(String id, boolean approximate, LineString geometry) {}

    record Selection(String tripId, LocalDate date, GradeCode grade, int passengers) {}

    record Alternative(Step step, Selection selection, String title, String detail, long totalPrice, String routeId) {}

    enum SeatStatus { available, held, sold }

    record SeatState(int carNumber, String seatNumber, SeatStatus status) {}

    record SeatMap(String tripId, JsonNode layout, List<SeatState> states) {}
}
