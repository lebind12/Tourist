package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingBookings.*;
import dev.tourist.lodging.api.LodgingReservations.SupportSummary;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class ReservationStore {
    static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final String SELECT = """
            SELECT r.*, l.name AS property_name, t.name AS room_name, l.lng, l.lat,
            coalesce(l.checkin_time, time '15:00') AS arrival,
            coalesce(l.checkout_time, time '11:00') AS departure
            FROM lodging.reservation r JOIN lodging.lodging l ON l.id=r.lodging_id
            JOIN lodging.room_type t ON t.id=r.room_type_id
            """;
    private final JdbcClient jdbc;

    ReservationStore(JdbcClient jdbc) { this.jdbc = jdbc; }

    record Stored(UUID account, Reservation reservation, Instant startsAt, Instant endsAt, List<Double> point,
                  String paymentKey, Instant confirmingSince, Instant paymentCheckAfter, Instant cancellationQuoteAt) { }

    Optional<Offer> offer(Selection selection) {
        return jdbc.sql("""
                SELECT l.name AS title, t.name AS detail, l.lng, l.lat, t.base_rate,
                    coalesce(l.checkin_time, time '15:00') AS arrival,
                    coalesce(l.checkout_time, time '11:00') AS departure,
                    (SELECT sum(coalesce(r.rate,t.base_rate))
                     FROM generate_series(CAST(:arrival AS date),CAST(:departure AS date)-1,interval '1 day') d
                     LEFT JOIN lodging.room_rate r ON r.room_type_id=t.id AND r.date=CAST(d AS date)) AS amount
                FROM lodging.lodging l JOIN lodging.room_type t ON t.lodging_id=l.id
                WHERE l.id=:property AND t.id=:room AND t.capacity>=:guests
                """).param("arrival", selection.checkIn()).param("departure", selection.checkOut())
                .param("property", selection.property()).param("room", selection.room()).param("guests", selection.guests())
                .query((rs, n) -> new Offer(rs.getString("title"), rs.getString("detail"),
                        at(selection.checkIn(), rs, "arrival"), at(selection.checkOut(), rs, "departure"),
                        point(rs), rs.getLong("amount"))).optional();
    }

    void lockAccount(UUID account) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
                .param("key", "lodging-hold:" + account).query(rs -> { return rs.next(); });
    }

    Optional<Stored> active(UUID account, Selection selection) {
        return jdbc.sql(SELECT + """
                WHERE r.account_id=:account AND r.room_type_id=:room AND r.check_in=:arrival AND r.check_out=:departure
                AND r.status IN ('PAYMENT_PENDING','CONFIRMING') FOR UPDATE OF r
                """).param("account", account).param("room", selection.room())
                .param("arrival", selection.checkIn()).param("departure", selection.checkOut())
                .query(ReservationStore::read).optional();
    }

    Optional<Stored> find(String id, boolean lock) {
        return jdbc.sql(SELECT + " WHERE r.id=:id" + (lock ? " FOR UPDATE OF r" : ""))
                .param("id", id).query(ReservationStore::read).optional();
    }

    List<Stored> list(UUID account) {
        return jdbc.sql(SELECT + " WHERE r.account_id=:account AND r.status<>'PAYMENT_PENDING'")
                .param("account", account).query(ReservationStore::read).list();
    }

    Optional<SupportSummary> supportSummary(UUID account, String id, Instant now) {
        return jdbc.sql("""
                WITH candidates AS (
                    SELECT r.id,r.status,l.name AS title,
                        (r.check_in+coalesce(l.checkin_time,time '15:00')) AT TIME ZONE :zone AS starts_at
                    FROM lodging.reservation r JOIN lodging.lodging l ON l.id=r.lodging_id
                    WHERE r.account_id=:account AND r.status<>'PAYMENT_PENDING'
                        AND (CAST(:id AS text) IS NULL OR r.id=:id)
                ), by_period AS (
                    SELECT *,status='CANCELLED' OR starts_at<=:now AS past FROM candidates
                )
                SELECT id,status,title FROM by_period
                ORDER BY past,CASE WHEN NOT past THEN starts_at END,CASE WHEN NOT past THEN id END,
                    starts_at DESC,id DESC LIMIT 1
                """).param("zone", SEOUL.getId()).param("account", account).param("id", id).param("now", utc(now))
                .query((rs, n) -> new SupportSummary(rs.getString("id"), Status.valueOf(rs.getString("status")),
                        rs.getString("title"))).optional();
    }

    String create(UUID account, Selection selection, long amount, Instant now, Instant expiresAt) {
        return jdbc.sql("""
                INSERT INTO lodging.reservation(account_id,lodging_id,room_type_id,check_in,check_out,guests,amount,
                    status,hold_expires_at,created_at,updated_at)
                VALUES(:account,:property,:room,:arrival,:departure,:guests,:amount,'PAYMENT_PENDING',:expiry,:now,:now)
                RETURNING id
                """).param("account", account).param("property", selection.property()).param("room", selection.room())
                .param("arrival", selection.checkIn()).param("departure", selection.checkOut())
                .param("guests", selection.guests()).param("amount", amount)
                .param("expiry", utc(expiresAt)).param("now", utc(now)).query(String.class).single();
    }

    Optional<Integer> acquire(Selection selection, LocalDate day) {
        return jdbc.sql("""
                UPDATE lodging.room_inventory i SET held=i.held+1
                FROM lodging.room_rate r WHERE i.room_type_id=:room AND i.date=:day AND i.held+i.sold<i.total
                AND r.room_type_id=i.room_type_id AND r.date=i.date RETURNING r.rate
                """).param("room", selection.room()).param("day", day).query(Integer.class).optional();
    }

    void adjustInventory(Selection selection, int heldChange, int soldChange) {
        selection.checkIn().datesUntil(selection.checkOut()).forEach(day -> {
            int modified = jdbc.sql("""
                    UPDATE lodging.room_inventory SET held=held+:held, sold=sold+:sold
                    WHERE room_type_id=:room AND date=:day
                    """).param("held", heldChange).param("sold", soldChange).param("room", selection.room())
                    .param("day", day).update();
            if (modified != 1) throw new IllegalStateException("Reserved inventory is missing");
        });
    }

    List<String> due(Instant now) {
        return jdbc.sql("""
                SELECT id FROM lodging.reservation WHERE status='PAYMENT_PENDING' AND hold_expires_at<=:now
                ORDER BY hold_expires_at,id LIMIT 500
                """).param("now", utc(now)).query(String.class).list();
    }

    void expire(Stored stored, Instant now) {
        adjustInventory(stored.reservation().selection(), -1, 0);
        jdbc.sql("UPDATE lodging.reservation SET status='EXPIRED',updated_at=:now WHERE id=:id")
                .param("id", stored.reservation().id()).param("now", utc(now)).update();
    }

    static OffsetDateTime utc(Instant instant) { return instant.atOffset(ZoneOffset.UTC); }

    static Instant instant(ResultSet rs, String field) throws SQLException {
        var value = rs.getObject(field, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Instant at(LocalDate day, ResultSet rs, String field) throws SQLException {
        return day.atTime(rs.getObject(field, LocalTime.class)).atZone(SEOUL).toInstant();
    }

    private static List<Double> point(ResultSet rs) throws SQLException {
        return List.of(rs.getDouble("lng"), rs.getDouble("lat"));
    }

    private static Stored read(ResultSet rs, int index) throws SQLException {
        var selection = new Selection(rs.getString("lodging_id"), rs.getString("room_type_id"),
                rs.getObject("check_in", LocalDate.class), rs.getObject("check_out", LocalDate.class), rs.getInt("guests"));
        var reservation = new Reservation(rs.getString("id"), Status.valueOf(rs.getString("status")),
                rs.getString("property_name"), rs.getString("room_name"), selection, rs.getLong("amount"),
                rs.getObject("hold_expires_at", OffsetDateTime.class).toInstant(), rs.getString("guest_name"),
                instant(rs, "paid_at"));
        return new Stored(rs.getObject("account_id", UUID.class), reservation, at(selection.checkIn(), rs, "arrival"),
                at(selection.checkOut(), rs, "departure"), point(rs), rs.getString("payment_key"),
                instant(rs, "confirming_since"), instant(rs, "payment_check_after"), instant(rs, "cancellation_quote_at"));
    }
}
