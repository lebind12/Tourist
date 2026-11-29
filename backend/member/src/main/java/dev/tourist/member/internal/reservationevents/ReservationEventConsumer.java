package dev.tourist.member.internal.reservationevents;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.List;
import javax.sql.DataSource;

import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.JdbcEventConsumer;
import dev.tourist.shared.api.events.KafkaEventSubscriber.InvalidEvent;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
public final class ReservationEventConsumer {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String RESERVATION_UPSERT = """
            INSERT INTO member.reservation_view AS current
                (kind, reservation_id, account_id, title, starts_at, ends_at, amount, status, display,
                 updated_at, updated_at_nanos, source_revision)
            VALUES ('LODGING', ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?)
            ON CONFLICT (kind, reservation_id) DO UPDATE SET
                title = EXCLUDED.title, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at,
                amount = EXCLUDED.amount, status = EXCLUDED.status, display = EXCLUDED.display,
                updated_at = EXCLUDED.updated_at, updated_at_nanos = EXCLUDED.updated_at_nanos,
                source_revision = EXCLUDED.source_revision
            WHERE current.account_id = EXCLUDED.account_id AND (
                (EXCLUDED.source_revision IS NOT NULL AND
                    (current.source_revision IS NULL OR current.source_revision < EXCLUDED.source_revision))
                OR (EXCLUDED.source_revision IS NULL AND current.source_revision IS NULL AND
                    (current.updated_at, current.updated_at_nanos, current.status_order)
                    < (EXCLUDED.updated_at, EXCLUDED.updated_at_nanos, EXCLUDED.status_order)))
            """;
    private static final String NOTIFICATION_INSERT = """
            INSERT INTO member.notification (id, account_id, kind, title, body, reservation_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """;
    private final JdbcEventConsumer consumer;

    public ReservationEventConsumer(DataSource dataSource) {
        consumer = new JdbcEventConsumer(dataSource, "member", ReservationEventConsumer::project);
    }

    public boolean consume(EventEnvelope event) throws SQLException {
        try {
            return consumer.consume(event);
        } catch (SQLException failure) {
            String state = failure.getSQLState();
            if (state != null && (state.startsWith("22") || state.equals("23514"))) {
                throw new InvalidEvent("invalid_storage_value");
            }
            throw failure;
        }
    }

    private static void project(Connection transaction, EventEnvelope event) throws SQLException {
        var reservation = LodgingView.from(event);
        boolean changed;
        try (var update = transaction.prepareStatement(RESERVATION_UPSERT)) {
            update.setString(1, event.aggregateId());
            update.setObject(2, event.accountId());
            update.setString(3, reservation.title());
            update.setObject(4, reservation.startsAt().atOffset(ZoneOffset.UTC));
            update.setObject(5, reservation.endsAt().atOffset(ZoneOffset.UTC));
            update.setLong(6, reservation.amount());
            update.setString(7, reservation.status().name());
            update.setString(8, reservation.display());
            update.setObject(9, event.occurredAt().truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC));
            update.setInt(10, event.occurredAt().getNano() % 1000);
            update.setObject(11, reservation.revision(), java.sql.Types.BIGINT);
            changed = update.executeUpdate() > 0;
        }
        if (!changed) return;
        updateCart(transaction, event, reservation.status());
        if (reservation.snapshot()) return;
        Notice notice = reservation.notice();
        if (notice == null) return;

        try (var insert = transaction.prepareStatement(NOTIFICATION_INSERT)) {
            insert.setObject(1, event.eventId());
            insert.setObject(2, event.accountId());
            insert.setString(3, notice.kind());
            insert.setString(4, notice.title());
            insert.setString(5, notice.body());
            insert.setString(6, event.aggregateId());
            insert.setObject(7, event.occurredAt().atOffset(ZoneOffset.UTC));
            insert.executeUpdate();
        }
    }

    private static void updateCart(Connection transaction, EventEnvelope event, Status status) throws SQLException {
        String sql = switch (status) {
            case CONFIRMED, CANCELLED -> "DELETE FROM member.cart_item";
            case EXPIRED -> "UPDATE member.cart_item SET active_reservation_id = NULL";
            case PAYMENT_PENDING, CONFIRMING -> null;
        };
        if (sql == null) return;
        try (var statement = transaction.prepareStatement(sql + " WHERE account_id = ? AND active_reservation_id = ?")) {
            statement.setObject(1, event.accountId());
            statement.setString(2, event.aggregateId());
            statement.executeUpdate();
        }
    }

    private enum Status { PAYMENT_PENDING, CONFIRMING, CONFIRMED, EXPIRED, CANCELLED }

    private record LodgingView(String title, Instant startsAt, Instant endsAt, long amount, Status status,
                               String display, boolean paymentFailed, Long revision, boolean snapshot) {

        private static LodgingView from(EventEnvelope event) {
            if (event.schemaVersion() != 1) throw new InvalidEvent("unsupported_version");
            Status status = switch (event.type()) {
                case "lodging.reservation.held" -> Status.PAYMENT_PENDING;
                case "lodging.reservation.confirming" -> Status.CONFIRMING;
                case "lodging.reservation.confirmed" -> Status.CONFIRMED;
                case "lodging.reservation.expired" -> Status.EXPIRED;
                case "lodging.reservation.cancelled" -> Status.CANCELLED;
                default -> throw new InvalidEvent("unsupported_type");
            };
            var payload = event.payload();
            String title = text(payload, "title");
            Instant startsAt = time(payload, "startsAt");
            Instant endsAt = time(payload, "endsAt");
            var amount = payload.path("amount");
            var paymentFailed = payload.path("paymentFailed");
            var revision = payload.path("revision");
            var snapshot = payload.path("snapshot");
            if (!status.name().equals(text(payload, "status")) || !startsAt.isBefore(endsAt)
                    || !amount.isIntegralNumber() || !amount.canConvertToLong() || amount.longValue() < 0
                    || (!paymentFailed.isMissingNode() && (!paymentFailed.isBoolean() || status != Status.EXPIRED))
                    || (!revision.isMissingNode() && (!revision.isIntegralNumber() || !revision.canConvertToLong()
                        || revision.longValue() < 1))
                    || (!snapshot.isMissingNode() && !snapshot.isBoolean())) {
                throw new InvalidEvent("invalid_payload");
            }
            return new LodgingView(title, startsAt, endsAt, amount.longValue(), status,
                    display(payload.path("display")), paymentFailed.asBoolean(false),
                    revision.isMissingNode() ? null : revision.longValue(), snapshot.asBoolean(false));
        }

        private Notice notice() {
            return switch (status) {
                case CONFIRMED -> new Notice("PAYMENT", "예약이 확정됐어요", title + "의 결제가 완료됐어요.");
                case EXPIRED -> paymentFailed
                        ? new Notice("PAYMENT", "결제가 완료되지 않았어요", title + "의 예약이 만료됐어요.")
                        : new Notice("EXPIRED", "객실 예약 시간이 지났어요", title + "의 객실을 다시 찾아보세요.");
                case CANCELLED -> new Notice("CANCELLED", "예약이 취소됐어요", title + "의 예약 취소가 완료됐어요.");
                case PAYMENT_PENDING, CONFIRMING -> null;
            };
        }

        private static String display(JsonNode source) {
            if (!source.isObject() && !source.isMissingNode()) {
                throw new InvalidEvent("invalid_payload");
            }
            var values = JSON.createObjectNode();
            for (String name : List.of("detail", "party", "paidAt", "point", "selection")) {
                if (source.has(name)) values.set(name, source.get(name));
            }
            return values.toString();
        }

        private static String text(JsonNode payload, String name) {
            var value = payload.path(name);
            if (!value.isString() || value.asString().isBlank()) {
                throw new InvalidEvent("invalid_payload");
            }
            return value.asString();
        }

        private static Instant time(JsonNode payload, String name) {
            try {
                return Instant.parse(text(payload, name));
            } catch (DateTimeParseException invalid) {
                throw new InvalidEvent("invalid_payload");
            }
        }
    }

    private record Notice(String kind, String title, String body) {
    }
}
