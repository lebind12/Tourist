package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.member.internal.cart.CartReservationController.Summary;
import dev.tourist.member.internal.cart.CartReservationController.TransportView;
import dev.tourist.member.internal.cart.CartReservationController.View;
import dev.tourist.transport.api.TransportQueries;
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
                AND kind IN ('LODGING', 'TRANSPORT') AND status <> 'PAYMENT_PENDING' AND display -> 'selection' IS NOT NULL
            """;
    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final Clock clock;

    CartReservationViews(JdbcClient jdbc, JsonMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    List<Summary> list(UUID account, boolean past) {
        String sort = past ? "starts_at DESC, reservation_id DESC" : "starts_at, reservation_id";
        return jdbc.sql(VISIBLE + """
                 AND (status = 'CANCELLED' OR (kind = 'TRANSPORT' AND status = 'EXPIRED') OR starts_at <= :now)
                 = :past ORDER BY
                """ + " " + sort)
                .param("account", account).param("now", clock.instant().atOffset(ZoneOffset.UTC))
                .param("past", past).query(this::view).list();
    }

    Optional<Summary> find(UUID account, String id, String kind) {
        return jdbc.sql(VISIBLE + " AND reservation_id = :id AND kind = :kind")
                .param("account", account).param("id", id).param("kind", kind).query(this::view).optional();
    }

    private Summary view(ResultSet rows, int row) throws SQLException {
        var display = json.readTree(rows.getString("display"));
        var point = display.path("point");
        String kind = rows.getString("kind");
        String id = rows.getString("reservation_id");
        String status = rows.getString("status");
        if (status.equals("CONFIRMING")) status = "PAYMENT_CHECKING";
        String title = rows.getString("title");
        String detail = display.path("detail").asString("");
        String party = display.path("party").asString("");
        var starts = time(rows, "starts_at");
        var ends = time(rows, "ends_at");
        String paid = display.path("paidAt").asString(null);
        var paidAt = paid == null ? null : OffsetDateTime.parse(paid).toInstant();
        long amount = rows.getLong("amount");
        var selection = display.path("selection");
        if (kind.equals("TRANSPORT")) {
            return new TransportView(id, kind, status, title, detail, party, starts, ends, paidAt, amount,
                    display.path("routeId").asString(), json.treeToValue(selection, TransportQueries.Selection.class));
        }
        return new View(id, kind, status, title, detail, party, starts, ends, paidAt, amount,
                List.of(point.path(0).asDouble(), point.path(1).asDouble()), Selection.parse(selection));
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
