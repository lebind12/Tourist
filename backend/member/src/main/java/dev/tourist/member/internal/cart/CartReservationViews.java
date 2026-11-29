package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.member.internal.cart.CartReservationController.View;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
class CartReservationViews {
    private static final String VISIBLE = """
            SELECT * FROM member.reservation_view WHERE account_id = :account
                AND kind = 'LODGING' AND status <> 'PAYMENT_PENDING' AND display -> 'selection' IS NOT NULL
            """;
    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final Clock clock;

    CartReservationViews(JdbcClient jdbc, JsonMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    List<View> list(UUID account, boolean past) {
        String sort = past ? "starts_at DESC, reservation_id DESC" : "starts_at, reservation_id";
        return jdbc.sql(VISIBLE + " AND (status = 'CANCELLED' OR starts_at <= :now) = :past ORDER BY " + sort)
                .param("account", account).param("now", clock.instant().atOffset(ZoneOffset.UTC))
                .param("past", past).query(this::view).list();
    }

    Optional<View> find(UUID account, String id) {
        return jdbc.sql(VISIBLE + " AND reservation_id = :id")
                .param("account", account).param("id", id).query(this::view).optional();
    }

    private View view(ResultSet rows, int row) throws SQLException {
        var display = json.readTree(rows.getString("display"));
        var point = display.path("point");
        String status = rows.getString("status");
        String paidAt = display.path("paidAt").asString(null);
        return new View(rows.getString("reservation_id"), rows.getString("kind"),
                status.equals("CONFIRMING") ? "PAYMENT_CHECKING" : status, rows.getString("title"),
                display.path("detail").asString(""), display.path("party").asString(""),
                time(rows, "starts_at"), time(rows, "ends_at"),
                paidAt == null ? null : OffsetDateTime.parse(paidAt).toInstant(), rows.getLong("amount"),
                List.of(point.path(0).asDouble(), point.path(1).asDouble()), Selection.parse(display.path("selection")));
    }

    Map<String, ?> notifications(UUID account) {
        return jdbc.sql("""
                SELECT recent.*,
                    (SELECT count(*) FROM member.notification WHERE account_id = :account AND NOT read) AS unread_count
                FROM (
                    SELECT * FROM member.notification WHERE account_id = :account
                    ORDER BY created_at DESC, id DESC LIMIT 50
                ) recent
                ORDER BY recent.created_at DESC, recent.id DESC
                """).param("account", account).query(rows -> {
                    var items = new ArrayList<Notice>();
                    if (!rows.next()) return Map.of("items", items, "unreadCount", 0L);
                    long unreadCount = rows.getLong("unread_count");
                    do {
                        items.add(new Notice(rows.getString("id"), rows.getString("kind"), rows.getString("title"),
                                rows.getString("body"), time(rows, "created_at"), rows.getBoolean("read"),
                                rows.getString("reservation_id")));
                    } while (rows.next());
                    return Map.of("items", items, "unreadCount", unreadCount);
                });
    }

    void readAll(UUID account) {
        jdbc.sql("UPDATE member.notification SET read = true WHERE account_id = :account AND NOT read")
                .param("account", account).update();
    }

    boolean read(UUID account, String id) {
        UUID notification;
        try {
            notification = UUID.fromString(id);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
        if (!notification.toString().equalsIgnoreCase(id)) return false;
        return jdbc.sql("UPDATE member.notification SET read = true WHERE account_id = :account AND id = :id")
                .param("account", account).param("id", notification).update() == 1;
    }

    private static Instant time(ResultSet rows, String column) throws SQLException {
        return rows.getObject(column, OffsetDateTime.class).toInstant();
    }

    record Notice(String id, String kind, String title, String body, Instant createdAt, boolean read,
                  String reservationId) { }
}
