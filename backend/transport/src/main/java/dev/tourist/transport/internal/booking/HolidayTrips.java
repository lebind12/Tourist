package dev.tourist.transport.internal.booking;

import dev.tourist.transport.api.TransportBookings.Rejected;
import dev.tourist.transport.api.TransportQueries.Mode;
import dev.tourist.transport.internal.TripTimes;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import static dev.tourist.transport.internal.booking.TransportBookingStore.utc;

@Repository
class HolidayTrips {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private final JdbcClient jdbc;

    HolidayTrips(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    record Trip(String id, String vehicle, Mode mode, String from, String to, OffsetDateTime departureAt,
                OffsetDateTime arrivalAt, int fare, long remaining) {}

    int openEvent(String id, Instant now) {
        var max = jdbc.sql("""
                SELECT CASE WHEN always_open OR (opens_at<=:now AND travel_to>=:today) THEN max_seats ELSE 0 END
                FROM transport.holiday_event WHERE id=:event
                """).param("now", utc(now)).param("today", LocalDate.ofInstant(now, SEOUL))
                .param("event", id).query(Integer.class).optional().orElseThrow(() -> new Rejected("EVENT_NOT_FOUND"));
        if (max == 0) throw new Rejected("EVENT_NOT_OPEN");
        return max;
    }

    List<Trip> list(String event, Instant now) {
        return query(event, now).query(HolidayTrips::read).list();
    }

    Trip get(String event, long trip, Instant now) {
        return query(event, now, trip).query(HolidayTrips::read).optional()
                .orElseThrow(() -> new Rejected("TRIP_NOT_FOUND"));
    }

    private JdbcClient.StatementSpec query(String event, Instant now, long... trip) {
        var query = jdbc.sql("""
                SELECT p.id, t.service_type, t.number, t.kind, f.name AS origin, d.name AS destination, t.base_fare,
                       p.service_date, t.depart_time, t.arrive_time,
                       (SELECT count(*) FROM transport.seat_inventory i
                         WHERE i.trip_id=p.id AND i.status='available') AS remaining
                """ + HolidayTripGate.EVENT_TRIPS + """
                WHERE e.id=:event AND p.service_date BETWEEN e.travel_from AND e.travel_to
                  AND extract(isodow FROM p.service_date) = ANY(t.operating_days)
                  AND (p.service_date + t.depart_time) AT TIME ZONE 'Asia/Seoul' > :now
                """ + (trip.length == 0 ? "" : " AND p.id=:trip") + " ORDER BY p.service_date,t.depart_time,p.id")
                .param("event", event).param("now", utc(now));
        return trip.length == 0 ? query : query.param("trip", trip[0]);
    }

    private static Trip read(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        var times = TripTimes.on(rs.getObject("service_date", LocalDate.class), rs.getObject("depart_time", LocalTime.class),
                rs.getObject("arrive_time", LocalTime.class));
        return new Trip(rs.getString("id"), rs.getString("service_type") + " " + rs.getString("number"),
                Mode.valueOf(rs.getString("kind").toUpperCase(Locale.ROOT)), rs.getString("origin"),
                rs.getString("destination"), times.departure().toOffsetDateTime(),
                times.arrival().toOffsetDateTime(), rs.getInt("base_fare"), rs.getLong("remaining"));
    }
}
