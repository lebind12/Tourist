package dev.tourist.transport.internal.holiday;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
@DependsOn("schemaMigrations")
class HolidayEventRepository {

    private static final String EVENT_COLUMNS = """
            SELECT e.*, COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'from', r.from_name, 'to', r.to_name, 'mode', r.mode, 'source', r.source,
                    'fromSourceId', r.from_source_id, 'toSourceId', r.to_source_id
                ) ORDER BY r.mode DESC, r.source, r.from_source_id, r.to_source_id)
                FROM transport.holiday_event_route r WHERE r.event_id = e.id
            ), '[]'::jsonb) AS routes
            FROM transport.holiday_event e
            """;

    private final JdbcClient jdbc;
    private final JsonMapper json;

    HolidayEventRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    List<HolidayEvent> list() {
        return jdbc.sql(EVENT_COLUMNS + " ORDER BY e.id").query(this::map).list();
    }

    Optional<HolidayEvent> find(String id) {
        return jdbc.sql(EVENT_COLUMNS + " WHERE e.id = :id").param("id", id).query(this::map).optional();
    }

    Map<String, BookingStageCounts> bookingStages(Instant now) {
        var result = new HashMap<String, BookingStageCounts>();
        jdbc.sql("""
                SELECT a.event_id,
                    count(DISTINCT a.account_id) FILTER (WHERE a.ended_at IS NULL AND a.expires_at > :now
                        AND NOT EXISTS (SELECT 1 FROM transport.reservation h WHERE h.admission_id = a.id
                            AND (h.status = 'CONFIRMING' OR (h.status = 'PAYMENT_PENDING' AND h.hold_expires_at > :now)))) AS selecting,
                    count(DISTINCT a.account_id) FILTER (WHERE r.status = 'CONFIRMING'
                        OR (r.status = 'PAYMENT_PENDING' AND r.hold_expires_at > :now)) AS held,
                    count(DISTINCT a.id) FILTER (WHERE r.paid_at IS NOT NULL) AS paid
                FROM transport.holiday_admission a
                LEFT JOIN transport.reservation r ON r.admission_id = a.id
                GROUP BY a.event_id
                """).param("now", now.atOffset(ZoneOffset.UTC))
                .query(row -> {
                    result.put(row.getString("event_id"), new BookingStageCounts(
                            row.getLong("selecting"), row.getLong("held"), row.getLong("paid")));
                });
        return result;
    }

    record BookingStageCounts(long seatSelection, long hold, long paymentComplete) {
    }

    void delete(String id) {
        jdbc.sql("DELETE FROM transport.holiday_event WHERE id = :id").param("id", id).update();
    }

    int rollAlwaysOpenTo(LocalDate start) {
        return jdbc.sql("""
                UPDATE transport.holiday_event
                SET travel_from = :start, travel_to = :start + (travel_to - travel_from)
                WHERE always_open AND travel_from < :start
                """).param("start", start).update();
    }

    private HolidayEvent map(ResultSet row, int rowNumber) throws SQLException {
        return new HolidayEvent(row.getString("id"), row.getString("name"),
                row.getObject("opens_at", OffsetDateTime.class).toInstant(),
                row.getObject("travel_from", LocalDate.class), row.getObject("travel_to", LocalDate.class),
                row.getInt("capacity"), row.getInt("max_per_second"), row.getInt("max_seats"),
                row.getBoolean("always_open"), List.of(json.readValue(row.getString("routes"), HolidayEvent.Route[].class)));
    }
}
