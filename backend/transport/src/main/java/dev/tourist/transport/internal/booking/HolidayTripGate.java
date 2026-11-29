package dev.tourist.transport.internal.booking;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class HolidayTripGate {
    static final String EVENT_TRIPS = """
                FROM transport.trip p JOIN transport.timetable t ON t.id=p.timetable_id
                JOIN transport.station f ON f.id=t.from_station_id
                JOIN transport.station d ON d.id=t.to_station_id
                JOIN transport.holiday_event_route r ON r.mode=upper(t.kind)
                    AND r.source=f.source AND r.source=d.source
                    AND r.from_source_id=f.source_id AND r.to_source_id=d.source_id
                JOIN transport.holiday_event e ON e.id=r.event_id
            """;
    private final JdbcClient jdbc;

    HolidayTripGate(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    boolean requiresHolidayBooking(long trip, Instant now) {
        return eventsFor(List.of(trip), now).containsKey(trip);
    }

    public Map<Long, String> eventsFor(Collection<Long> trips, Instant now) {
        if (trips.isEmpty()) return Map.of();
        boolean installed = jdbc.sql("""
                SELECT to_regclass('transport.holiday_event') IS NOT NULL
                   AND to_regclass('transport.holiday_event_route') IS NOT NULL
                """).query(Boolean.class).single();
        if (!installed) return Map.of();
        return jdbc.sql("""
                    SELECT DISTINCT ON (p.id) p.id, e.id AS event_id
                """ + EVENT_TRIPS + """
                    WHERE p.id IN (:trips) AND p.service_date BETWEEN e.travel_from AND e.travel_to
                      AND (e.always_open OR (e.opens_at<=:now AND e.travel_to>=:today))
                    ORDER BY p.id, e.id
                """).param("trips", trips).param("now", now.atOffset(ZoneOffset.UTC))
                .param("today", LocalDate.ofInstant(now, ZoneId.of("Asia/Seoul"))).query(rs -> {
                    var events = new HashMap<Long, String>();
                    while (rs.next()) events.put(rs.getLong("id"), rs.getString("event_id"));
                    return Map.copyOf(events);
                });
    }
}
