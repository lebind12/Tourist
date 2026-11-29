package dev.tourist.transport.internal.cart;

import dev.tourist.transport.api.TripCartOffers;
import dev.tourist.transport.api.TransportQueries.GradeCode;
import dev.tourist.transport.api.TransportQueries.Mode;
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
        return find("p.id = :identity", trip, date, grade, passengers);
    }

    @Override
    public Optional<Offer> findByKey(String stableKey, LocalDate date, Grade grade, int passengers) {
        return find("identity.stable_key = :identity", stableKey, date, grade, passengers);
    }

    private Optional<Offer> find(String predicate, Object identity, LocalDate date, Grade grade, int passengers) {
        return jdbc.sql("""
                SELECT p.id AS trip_id, identity.stable_key, t.kind, t.service_type, a.name AS departure,
                       b.name AS arrival, t.depart_time, t.arrive_time, t.base_fare, concat(a.id, '-', b.id) AS route_id,
                       (SELECT count(*) FROM transport.seat_inventory
                        WHERE trip_id=p.id AND class=:grade AND status='available') AS remaining
                FROM transport.trip p JOIN transport.timetable t ON t.id=p.timetable_id
                JOIN transport.station a ON a.id=t.from_station_id JOIN transport.station b ON b.id=t.to_station_id
                JOIN transport.trip_identity identity ON identity.trip_id=p.id
                WHERE %s AND p.service_date=:date AND extract(isodow FROM p.service_date) = ANY(t.operating_days)
                  AND EXISTS (
                    SELECT 1 FROM transport.car c WHERE c.layout_code=p.layout_code AND c.class=:grade)
                """.formatted(predicate)).param("identity", identity).param("date", date)
                .param("grade", grade.name().toLowerCase(Locale.ROOT))
                .query((rs, i) -> {
                    var code = GradeCode.valueOf(grade.name());
                    var service = rs.getString("service_type");
                    var departure = date.atTime(rs.getObject("depart_time", LocalTime.class)).atZone(SEOUL);
                    var arrival = date.atTime(rs.getObject("arrive_time", LocalTime.class)).atZone(SEOUL);
                    if (arrival.isBefore(departure)) arrival = arrival.plusDays(1);
                    return new Offer(rs.getLong("trip_id"), rs.getString("stable_key"),
                            Mode.valueOf(rs.getString("kind").toUpperCase(Locale.ROOT)),
                            service + " " + rs.getString("departure") + " → " + rs.getString("arrival"),
                            rs.getString("kind").equals("bus") ? service : code.label(),
                            departure.toInstant(), arrival.toInstant(), rs.getString("route_id"),
                            code.fare(rs.getInt("base_fare")) * passengers, rs.getLong("remaining"));
                }).optional();
    }
}
