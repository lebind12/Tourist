package dev.tourist.transport.internal.booking;

import dev.tourist.transport.api.TransportBookings.Reservation;
import dev.tourist.transport.api.TransportBookings.Seat;
import dev.tourist.transport.api.TransportBookings.Status;
import dev.tourist.transport.api.TransportQueries.GradeCode;
import dev.tourist.transport.api.TransportQueries.Mode;
import dev.tourist.transport.api.TransportQueries.Selection;
import dev.tourist.transport.api.TripCartOffers.Offer;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
class TransportBookingStore {
    private static final String ROW = """
            SELECT r.*, coalesce((
               SELECT jsonb_agg(jsonb_build_object('carNumber',s.car_no,'seatNumber',s.seat_no)
                                ORDER BY s.car_no,s.seat_no)
               FROM transport.reservation_seat s WHERE s.reservation_id=r.id
            ), '[]'::jsonb) AS seats
            FROM transport.reservation r
            """;
    private final JdbcClient jdbc;
    private final JsonMapper json;

    TransportBookingStore(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    record Stored(Reservation reservation, UUID account, long trip, String paymentKey, Instant confirmingSince,
                  Instant checkAfter, Instant cancellationQuoteAt, String admissionId) {}

    Optional<Stored> find(String id, boolean lock) {
        return jdbc.sql(ROW + " WHERE r.id=:id" + (lock ? " FOR UPDATE OF r" : ""))
                .param("id", id).query(this::read).optional();
    }

    Optional<Stored> active(UUID account, UUID cartItem) {
        return jdbc.sql(ROW + """
                WHERE r.account_id=:account AND r.cart_item_id=:item AND r.status <> 'EXPIRED'
                FOR UPDATE OF r
                """).param("account", account).param("item", cartItem).query(this::read).optional();
    }

    Optional<Stored> holidayHold(String admission, long trip) {
        return jdbc.sql(ROW
                + " WHERE admission_id=:admission AND trip_id=:trip AND status IN ('PAYMENT_PENDING','CONFIRMING') FOR UPDATE OF r")
                .param("admission", admission).param("trip", trip).query(this::read).optional();
    }

    boolean holidayPaymentPending(String admission) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM transport.reservation WHERE admission_id=:id AND status='CONFIRMING')
                """).param("id", admission).query(Boolean.class).single();
    }

    List<Stored> pendingHolidayHolds(String admission) {
        return jdbc.sql(ROW + """
                WHERE admission_id=:admission AND status='PAYMENT_PENDING'
                ORDER BY r.id FOR UPDATE OF r
                """).param("admission", admission).query(this::read).list();
    }

    void insert(String id, UUID account, UUID item, Selection requested, Offer offer, Instant now) {
        insert(id, account, item, null, requested, offer, now);
    }

    void insert(String id, UUID account, UUID item, String admission, Selection requested, Offer offer, Instant now) {
        jdbc.sql("""
                INSERT INTO transport.reservation(id,account_id,cart_item_id,admission_id,trip_id,service_date,grade,passengers,mode,
                    title,detail,route_id,starts_at,ends_at,amount,status,created_at)
                VALUES (:id,:account,:item,:admission,:trip,:day,:grade,:passengers,:mode,:title,:detail,:route,
                    :starts,:ends,:amount,'SEAT_SELECTION',:now)
                """).param("id", id).param("account", account).param("item", item).param("admission", admission)
                .param("trip", Long.parseLong(requested.tripId())).param("day", requested.date())
                .param("grade", requested.grade().name()).param("passengers", requested.passengers())
                .param("mode", offer.mode().name())
                .param("title", offer.title()).param("detail", offer.detail()).param("route", offer.routeId())
                .param("starts", utc(offer.startsAt())).param("ends", utc(offer.endsAt())).param("amount", offer.amount())
                .param("now", utc(now)).update();
    }

    boolean hold(Stored row, Seat seat) {
        return hold(row.reservation().id(), row.trip(), row.reservation().selection().grade(), seat);
    }

    boolean hold(String id, long trip, GradeCode grade, Seat seat) {
        int matched = jdbc.sql("""
                UPDATE transport.seat_inventory SET status='held'
                WHERE trip_id=:trip AND car_no=:car AND seat_no=:seat AND class=:grade AND status='available'
                """).param("trip", trip).param("car", seat.carNumber()).param("seat", seat.seatNumber())
                .param("grade", grade.name().toLowerCase(Locale.ROOT)).update();
        if (matched == 0) return false;
        jdbc.sql("INSERT INTO transport.reservation_seat VALUES (:id,:car,:seat)")
                .param("id", id).param("car", seat.carNumber()).param("seat", seat.seatNumber())
                .update();
        return true;
    }

    void release(Stored row, Seat seat) {
        int changed = jdbc.sql("""
                UPDATE transport.seat_inventory SET status='available'
                WHERE trip_id=:trip AND car_no=:car AND seat_no=:seat AND status='held'
                """).param("trip", row.trip()).param("car", seat.carNumber()).param("seat", seat.seatNumber()).update();
        if (changed != 1) throw new IllegalStateException("Seat inventory and reservation disagree");
        jdbc.sql("DELETE FROM transport.reservation_seat WHERE reservation_id=:id AND car_no=:car AND seat_no=:seat")
                .param("id", row.reservation().id()).param("car", seat.carNumber()).param("seat", seat.seatNumber()).update();
    }

    void moveSeats(Stored row, String expected, String next) {
        int changed = jdbc.sql("""
                UPDATE transport.seat_inventory i SET status=:next
                FROM transport.reservation_seat s
                WHERE s.reservation_id=:id AND i.trip_id=:trip AND i.car_no=s.car_no AND i.seat_no=s.seat_no
                  AND i.status=:expected
                """).param("id", row.reservation().id()).param("trip", row.trip())
                .param("expected", expected).param("next", next).update();
        if (changed != row.reservation().seats().size()) {
            throw new IllegalStateException("Seat inventory and reservation disagree for " + row.reservation().id());
        }
    }

    private Stored read(ResultSet rs, int row) throws SQLException {
        long trip = rs.getLong("trip_id");
        var selection = new Selection(Long.toString(trip), rs.getObject("service_date", LocalDate.class),
                GradeCode.valueOf(rs.getString("grade")), rs.getInt("passengers"));
        var reservation = new Reservation(rs.getString("id"), rs.getObject("cart_item_id", UUID.class),
                Status.valueOf(rs.getString("status")), selection, Mode.valueOf(rs.getString("mode")),
                rs.getString("title"), rs.getString("detail"), rs.getString("route_id"), rs.getLong("amount"),
                time(rs, "starts_at"), time(rs, "ends_at"), time(rs, "hold_expires_at"), time(rs, "paid_at"),
                List.of(json.readValue(rs.getString("seats"), Seat[].class)));
        return new Stored(reservation, rs.getObject("account_id", UUID.class), trip, rs.getString("payment_key"),
                time(rs, "confirming_since"), time(rs, "payment_check_after"), time(rs, "cancellation_quote_at"), rs.getString("admission_id"));
    }

    static Instant time(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    static OffsetDateTime utc(Instant now) {
        return now.atOffset(ZoneOffset.UTC);
    }
}
