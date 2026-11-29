package dev.tourist.transport.internal.cart;

import dev.tourist.transport.api.TripCartOffers;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Locale;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class JdbcTripCartOffers implements TripCartOffers {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private final JdbcClient jdbc;

    JdbcTripCartOffers(JdbcClient jdbc) { this.jdbc = jdbc; }

    @Override
    public Optional<Offer> find(long trip, LocalDate date, Grade grade, int passengers) {
        return jdbc.sql("""
                SELECT t.service_type, a.name AS departure, b.name AS arrival, t.depart_time, t.base_fare,
                       concat(t.kind, '-', a.id, '-', b.id) AS route_id
                FROM transport.trip p JOIN transport.timetable t ON t.id=p.timetable_id
                JOIN transport.station a ON a.id=t.from_station_id JOIN transport.station b ON b.id=t.to_station_id
                WHERE p.id=:trip AND p.service_date=:date AND EXISTS (
                    SELECT 1 FROM transport.car c WHERE c.layout_code=p.layout_code AND c.class=:grade)
                """).param("trip", trip).param("date", date).param("grade", grade.name().toLowerCase(Locale.ROOT))
                .query((rs, i) -> new Offer(rs.getString("service_type") + " " + rs.getString("departure") + " → "
                        + rs.getString("arrival"), grade == Grade.FIRST ? "특실" : "일반실",
                        date.atTime(rs.getObject("depart_time", LocalTime.class)).atZone(SEOUL).toInstant(),
                        rs.getString("route_id"), (long) rs.getInt("base_fare") * passengers)).optional();
    }
}
