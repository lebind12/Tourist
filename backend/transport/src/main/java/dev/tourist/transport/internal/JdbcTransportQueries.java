package dev.tourist.transport.internal;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

import dev.tourist.transport.api.TransportQueries;
import dev.tourist.transport.internal.booking.HolidayTripGate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

@Repository
class JdbcTransportQueries implements TransportQueries {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter DEPARTURE_LABEL = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT);
    private static final int INVENTORY_DAYS = 60;
    private static final int ALTERNATIVE_DAYS = 7;
    private static final double NEARBY_KM = 40;
    private static final int STOP_LIMIT = 8;
    private static final int TRIP_LIMIT = 100;

    private final JdbcClient jdbc;
    private final Clock clock;
    private final JsonMapper json;
    private final ObjectReader seatStates;
    private final HolidayTripGate holiday;

    JdbcTransportQueries(JdbcClient jdbc, Clock clock, JsonMapper json, HolidayTripGate holiday) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.json = json;
        this.seatStates = json.readerForListOf(SeatState.class);
        this.holiday = holiday;
    }

    @Override
    public List<Stop> stops(String query, Mode mode) {
        String term = query == null ? "" : query.replaceAll("(?U)\\s", "").toLowerCase(Locale.ROOT);
        return jdbc.sql("""
                SELECT id, name, kind, lng, lat
                FROM transport.station
                WHERE (CAST(:kind AS text) IS NULL OR kind = :kind)
                  AND (strpos(lower(regexp_replace(name, '[[:space:]]', '', 'g')), :term) > 0
                    OR (kind = 'rail' AND lower(regexp_replace(name, '[[:space:]]', '', 'g') || '역') = :term)
                    OR strpos(lower(source_id), :term) > 0)
                ORDER BY (lower(regexp_replace(name, '[[:space:]]', '', 'g')) = :term OR lower(source_id) = :term
                          OR (kind = 'rail' AND lower(regexp_replace(name, '[[:space:]]', '', 'g') || '역') = :term)) DESC,
                         name, kind, id
                LIMIT :limit
                """).param("term", term).param("kind", mode == null ? null : mode.name().toLowerCase(Locale.ROOT))
                .param("limit", STOP_LIMIT).query((rs, row) -> new Stop(rs.getString("id"),
                        rs.getString("name"), mode(rs), List.of(rs.getDouble("lng"), rs.getDouble("lat")))).list();
    }

    @Override
    public Optional<List<Trip>> trips(long from, long to, LocalDate date) {
        Instant time = clock.instant();
        LocalDateTime now = LocalDateTime.ofInstant(time, SEOUL);
        if (!inSearchWindow(date, now.toLocalDate()) || from == to) return Optional.empty();

        boolean knownStops = jdbc.sql("SELECT count(*) = 2 FROM transport.station WHERE id IN (:from, :to)")
                .param("from", from).param("to", to).query(Boolean.class).single();
        if (!knownStops) return Optional.empty();

        List<Trip> trips = jdbc.sql("""
                WITH departures AS (
                    SELECT trip.id, trip.layout_code, t.kind, t.service_type, t.from_station_id, t.to_station_id,
                           t.depart_time, t.arrive_time, t.base_fare
                    FROM transport.station f JOIN transport.timetable t ON t.kind = f.kind AND t.from_station_id = f.id
                    JOIN transport.trip trip ON trip.timetable_id = t.id
                    WHERE f.id = :from AND t.to_station_id = :to AND trip.service_date = :day
                      AND :weekday = ANY(t.operating_days) AND trip.service_date + t.depart_time >= :now
                    ORDER BY t.depart_time, trip.id
                    LIMIT :limit
                )
                SELECT d.*, grade.class, coalesce(seats.remaining, 0) AS remaining
                FROM departures d
                JOIN LATERAL (
                    SELECT DISTINCT class FROM transport.car WHERE layout_code = d.layout_code
                ) grade ON true
                LEFT JOIN LATERAL (
                    SELECT count(*) AS remaining FROM transport.seat_inventory
                    WHERE trip_id = d.id AND class = grade.class AND status = 'available'
                ) seats ON true
                ORDER BY d.depart_time, d.id, grade.class DESC
                """).param("from", from).param("to", to).param("day", date).param("now", now)
                .param("weekday", date.getDayOfWeek().getValue()).param("limit", TRIP_LIMIT)
                .query(rs -> {
                    return readTrips(rs, date);
                });
        var events = holiday.eventsFor(trips.stream().map(trip -> Long.parseLong(trip.id())).toList(), time);
        if (events.isEmpty()) return Optional.of(trips);
        return Optional.of(trips.stream().map(trip -> new Trip(trip.id(), trip.routeId(), trip.vehicle(), trip.mode(),
                trip.from(), trip.to(), trip.departureAt(), trip.arrivalAt(), trip.minutes(), trip.grades(),
                events.get(Long.parseLong(trip.id())))).toList());
    }

    @Override
    public Optional<Route> route(long from, long to) {
        return jdbc.sql("""
                SELECT shape.approximate, shape.reverse, ARRAY(
                    SELECT ARRAY[(point->>0)::float8, (point->>1)::float8]
                    FROM jsonb_array_elements(shape.geojson->'coordinates') WITH ORDINALITY AS p(point, n)
                    ORDER BY CASE WHEN shape.reverse THEN -n ELSE n END
                ) AS coordinates
                FROM (
                    SELECT geojson, approximate, from_station_id <> :from AS reverse
                    FROM transport.route_shape
                    WHERE ((from_station_id = :from AND to_station_id = :to)
                       OR (kind = 'rail' AND from_station_id = :to AND to_station_id = :from))
                      AND NOT (approximate AND jsonb_array_length(geojson->'coordinates') = 2)
                    ORDER BY reverse
                    LIMIT 1
                ) shape
                """).param("from", from).param("to", to).query((rs, row) -> new Route(routeId(from, to),
                        rs.getBoolean("approximate"), new LineString("LineString", coordinates(rs)))).optional();
    }

    @Override
    public Optional<List<Alternative>> alternatives(long tripId, LocalDate date, GradeCode grade, int passengers) {
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), SEOUL);
        LocalDate today = now.toLocalDate();
        if (!inSearchWindow(date, today)) return Optional.empty();

        var original = jdbc.sql("""
                SELECT t.kind, t.from_station_id, t.to_station_id, t.depart_time
                FROM transport.trip trip JOIN transport.timetable t ON t.id = trip.timetable_id
                WHERE trip.id = :id AND trip.service_date = :day
                  AND EXISTS (SELECT 1 FROM transport.car WHERE layout_code = trip.layout_code AND class = :grade)
                """).param("id", tripId).param("day", date).param("grade", grade.name().toLowerCase(Locale.ROOT))
                .query((rs, row) -> new Original(rs.getString("kind"), rs.getLong("from_station_id"),
                        rs.getLong("to_station_id"), rs.getObject("depart_time", LocalTime.class))).optional();
        return original.map(selected -> findAlternatives(selected, tripId, date, grade, passengers, now));
    }

    @Override
    public Optional<SeatMap> seatMap(long tripId) {
        return jdbc.sql("""
                SELECT trip.id, layout.layout, coalesce((
                    SELECT jsonb_agg(jsonb_build_object('carNumber', s.car_no, 'seatNumber', s.seat_no,
                                     'status', s.status) ORDER BY s.car_no, s.seat_no)
                    FROM transport.seat_inventory s WHERE s.trip_id = trip.id
                ), '[]'::jsonb) AS states
                FROM transport.trip trip JOIN transport.seat_layout layout ON layout.code = trip.layout_code
                WHERE trip.id = :trip
                """).param("trip", tripId).query((rs, row) -> new SeatMap(rs.getString("id"),
                        json.readTree(rs.getString("layout")),
                        List.copyOf(seatStates.<List<SeatState>>readValue(rs.getString("states"))))).optional();
    }

    private List<Alternative> findAlternatives(Original original, long tripId, LocalDate date,
                                               GradeCode grade, int passengers, LocalDateTime now) {
        LocalDate today = now.toLocalDate();
        LocalDate left = date.minusDays(ALTERNATIVE_DAYS);
        LocalDate right = date.plusDays(ALTERNATIVE_DAYS);
        LocalDate lastDay = today.plusDays(INVENTORY_DAYS - 1);
        return jdbc.sql("""
                WITH nearby_stops AS (
                    SELECT anchor.id AS anchor_id, s.id, s.kind,
                           111.195 * (point(0, 0) <-> point(
                               (s.lng - anchor.lng) * cos(radians(anchor.lat)), s.lat - anchor.lat)) AS km
                    FROM transport.station anchor CROSS JOIN transport.station s
                    WHERE anchor.id IN (:from, :to)
                ), other_routes AS (
                    SELECT f.id AS from_id, d.id AS to_id, f.kind, f.km + d.km AS distance
                    FROM nearby_stops f JOIN nearby_stops d ON f.kind = d.kind
                    WHERE f.anchor_id = :from AND d.anchor_id = :to
                      AND f.km <= :nearby AND d.km <= :nearby
                      AND (f.id <> :from OR d.id <> :to)
                ), candidates AS (
                    SELECT trip.id, trip.service_date, t.depart_time, t.kind, t.service_type, t.base_fare,
                           t.from_station_id, t.to_station_id, CAST(0 AS float8) AS distance,
                           CASE WHEN trip.service_date = :day THEN 1 ELSE 3 END AS priority
                    FROM transport.timetable t JOIN transport.trip trip ON trip.timetable_id = t.id
                    WHERE t.kind = :kind AND t.from_station_id = :from AND t.to_station_id = :to
                      AND trip.service_date BETWEEN :left AND :right
                      AND extract(isodow FROM trip.service_date) = ANY(t.operating_days)
                    UNION ALL
                    SELECT trip.id, trip.service_date, t.depart_time, t.kind, t.service_type, t.base_fare,
                           t.from_station_id, t.to_station_id, routes.distance, 2 AS priority
                    FROM other_routes routes
                    JOIN transport.timetable t ON t.kind = routes.kind AND t.from_station_id = routes.from_id
                        AND t.to_station_id = routes.to_id
                    JOIN transport.trip trip ON trip.timetable_id = t.id
                    WHERE trip.service_date = :day
                      AND extract(isodow FROM trip.service_date) = ANY(t.operating_days)
                ), winners AS (
                    SELECT DISTINCT ON (c.priority) c.*, seats.class
                    FROM candidates c
                    JOIN LATERAL (
                        SELECT s.class
                        FROM transport.seat_inventory s
                        WHERE s.trip_id = c.id AND s.status = 'available'
                        GROUP BY s.class
                        HAVING count(*) >= :passengers
                        ORDER BY (s.class = :grade) DESC, s.class DESC
                        LIMIT 1
                    ) seats ON true
                    WHERE c.id <> :trip AND c.service_date + c.depart_time >= :now
                    ORDER BY c.priority, abs(c.service_date - CAST(:day AS date)),
                             abs(extract(epoch FROM (c.depart_time - CAST(:departure AS time)))),
                             c.distance, c.service_date, c.depart_time, c.id
                )
                SELECT w.*, f.name AS origin, d.name AS destination
                FROM winners w JOIN transport.station f ON f.id = w.from_station_id
                JOIN transport.station d ON d.id = w.to_station_id
                ORDER BY w.priority
                """).param("trip", tripId).param("kind", original.kind()).param("from", original.from())
                .param("to", original.to()).param("day", date).param("departure", original.departure())
                .param("left", left.isBefore(today) ? today : left).param("right", right.isAfter(lastDay) ? lastDay : right)
                .param("nearby", NEARBY_KM).param("passengers", passengers).param("now", now)
                .param("grade", grade.name().toLowerCase(Locale.ROOT)).query((rs, row) -> alternative(rs, passengers))
                .list();
    }

    private static List<Trip> readTrips(ResultSet rs, LocalDate date) throws SQLException {
        var trips = new LinkedHashMap<String, Trip>();
        while (rs.next()) {
            String id = rs.getString("id");
            Trip trip = trips.get(id);
            if (trip == null) {
                long from = rs.getLong("from_station_id");
                long to = rs.getLong("to_station_id");
                var departure = date.atTime(rs.getObject("depart_time", LocalTime.class)).atZone(SEOUL);
                var arrival = date.atTime(rs.getObject("arrive_time", LocalTime.class)).atZone(SEOUL);
                if (arrival.isBefore(departure)) arrival = arrival.plusDays(1);
                trip = new Trip(id, routeId(from, to), rs.getString("service_type"), mode(rs),
                        Long.toString(from), Long.toString(to), departure.toOffsetDateTime(), arrival.toOffsetDateTime(),
                        Duration.between(departure, arrival).toMinutes(), new ArrayList<>(), null);
                trips.put(id, trip);
            }
            GradeCode code = grade(rs);
            trip.grades().add(new Grade(code, gradeLabel(trip.mode(), trip.vehicle(), code),
                    code.fare(rs.getInt("base_fare")), rs.getLong("remaining")));
        }
        return List.copyOf(trips.values());
    }

    private static Alternative alternative(ResultSet rs, int passengers) throws SQLException {
        GradeCode grade = grade(rs);
        var selection = new Selection(rs.getString("id"), rs.getObject("service_date", LocalDate.class), grade, passengers);
        String vehicle = rs.getString("service_type");
        String title = "%s %s → %s".formatted(vehicle, rs.getString("origin"), rs.getString("destination"));
        String detail = rs.getObject("depart_time", LocalTime.class).format(DEPARTURE_LABEL)
                + " · " + gradeLabel(mode(rs), vehicle, grade);
        String route = routeId(rs.getLong("from_station_id"), rs.getLong("to_station_id"));
        return new Alternative(Step.values()[rs.getInt("priority") - 1], selection, title, detail,
                grade.fare(rs.getInt("base_fare")) * passengers, route);
    }

    private static String gradeLabel(Mode mode, String vehicle, GradeCode grade) {
        return mode == Mode.BUS ? vehicle : grade.label();
    }

    private static boolean inSearchWindow(LocalDate date, LocalDate today) {
        return !date.isBefore(today) && date.isBefore(today.plusDays(INVENTORY_DAYS));
    }

    private static Mode mode(ResultSet rs) throws SQLException {
        return Mode.valueOf(rs.getString("kind").toUpperCase(Locale.ROOT));
    }

    private static GradeCode grade(ResultSet rs) throws SQLException {
        return GradeCode.valueOf(rs.getString("class").toUpperCase(Locale.ROOT));
    }

    private static String routeId(long from, long to) {
        return from + "-" + to;
    }

    private static List<List<Double>> coordinates(ResultSet rs) throws SQLException {
        Array sqlArray = rs.getArray("coordinates");
        try {
            Double[][] points = (Double[][]) sqlArray.getArray();
            var coordinates = new ArrayList<List<Double>>(points.length);
            for (Double[] point : points) coordinates.add(List.of(point));
            return List.copyOf(coordinates);
        } finally {
            sqlArray.free();
        }
    }

    private record Original(String kind, long from, long to, LocalTime departure) {}
}
