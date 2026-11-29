package dev.tourist.member.internal.reservationevents;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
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
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?)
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
        var reservation = ReservationView.from(event);
        boolean changed;
        try (var update = transaction.prepareStatement(RESERVATION_UPSERT)) {
            update.setString(1, reservation.kind().name());
            update.setString(2, event.aggregateId());
            update.setObject(3, event.accountId());
            update.setString(4, reservation.title());
            update.setObject(5, reservation.startsAt().atOffset(ZoneOffset.UTC));
            update.setObject(6, reservation.endsAt().atOffset(ZoneOffset.UTC));
            update.setLong(7, reservation.amount());
            update.setString(8, reservation.status().name());
            update.setString(9, reservation.display());
            update.setObject(10, event.occurredAt().truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC));
            update.setInt(11, event.occurredAt().getNano() % 1000);
            update.setObject(12, reservation.revision(), java.sql.Types.BIGINT);
            changed = update.executeUpdate() > 0;
        }
        if (!changed) return;
        updateCart(transaction, event, reservation.kind(), reservation.status());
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

    private static void updateCart(Connection transaction, EventEnvelope event, Kind kind, Status status) throws SQLException {
        String sql = switch (status) {
            case CONFIRMED, CANCELLED -> "DELETE FROM member.cart_item";
            case EXPIRED -> "UPDATE member.cart_item SET active_reservation_id = NULL";
            case PAYMENT_PENDING, CONFIRMING -> null;
        };
        if (sql == null) return;
        try (var statement = transaction.prepareStatement(sql + " WHERE account_id = ? AND active_reservation_id = ? AND kind = ?")) {
            statement.setObject(1, event.accountId());
            statement.setString(2, event.aggregateId());
            statement.setString(3, kind.name());
            statement.executeUpdate();
        }
    }

    private enum Status { PAYMENT_PENDING, CONFIRMING, CONFIRMED, EXPIRED, CANCELLED }

    private enum Kind { LODGING, TRANSPORT }

    private record ReservationView(Kind kind, String title, Instant startsAt, Instant endsAt, long amount, Status status,
                               String display, boolean paymentFailed, Long revision, boolean snapshot) {

        private static ReservationView from(EventEnvelope event) {
            if (event.schemaVersion() != 1) throw new InvalidEvent("unsupported_version");
            Status status = switch (event.type()) {
                case "lodging.reservation.held", "transport.reservation.held" -> Status.PAYMENT_PENDING;
                case "lodging.reservation.confirming", "transport.reservation.confirming" -> Status.CONFIRMING;
                case "lodging.reservation.confirmed", "transport.reservation.confirmed" -> Status.CONFIRMED;
                case "lodging.reservation.expired", "transport.reservation.expired" -> Status.EXPIRED;
                case "lodging.reservation.cancelled", "transport.reservation.cancelled" -> Status.CANCELLED;
                default -> throw new InvalidEvent("unsupported_type");
            };
            Kind kind = event.type().startsWith("transport.") ? Kind.TRANSPORT : Kind.LODGING;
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
                    || (kind == Kind.TRANSPORT && revision.isMissingNode())
                    || (!snapshot.isMissingNode() && !snapshot.isBoolean())) {
                throw new InvalidEvent("invalid_payload");
            }
            return new ReservationView(kind, title, startsAt, endsAt, amount.longValue(), status,
                    display(payload.path("display"), kind), paymentFailed.asBoolean(false),
                    revision.isMissingNode() ? null : revision.longValue(), snapshot.asBoolean(false));
        }

        private Notice notice() {
            return switch (status) {
                case CONFIRMED -> new Notice("PAYMENT", "예약이 확정됐어요", title + "의 결제가 완료됐어요.");
                case EXPIRED -> paymentFailed
                        ? new Notice("PAYMENT", "결제가 완료되지 않았어요", title + "의 예약이 만료됐어요.")
                        : kind == Kind.TRANSPORT
                            ? new Notice("EXPIRED", "좌석 예약 시간이 지났어요", title + "의 좌석을 다시 찾아보세요.")
                            : new Notice("EXPIRED", "객실 예약 시간이 지났어요", title + "의 객실을 다시 찾아보세요.");
                case CANCELLED -> new Notice("CANCELLED", "예약이 취소됐어요", title + "의 예약 취소가 완료됐어요.");
                case PAYMENT_PENDING, CONFIRMING -> null;
            };
        }

        private static String display(JsonNode source, Kind kind) {
            if (!source.isObject() && !source.isMissingNode()) {
                throw new InvalidEvent("invalid_payload");
            }
            if (kind == Kind.TRANSPORT) validateTransportDisplay(source);
            var values = JSON.createObjectNode();
            var fields = kind == Kind.TRANSPORT
                    ? List.of("detail", "party", "paidAt", "routeId", "selection")
                    : List.of("detail", "party", "paidAt", "point", "selection");
            for (String name : fields) {
                if (source.has(name)) values.set(name, source.get(name));
            }
            return values.toString();
        }

        private static void validateTransportDisplay(JsonNode source) {
            text(source, "detail");
            text(source, "party");
            text(source, "routeId");
            var selection = source.path("selection");
            var passengers = selection.path("passengers");
            var grade = text(selection, "grade");
            var paidAt = source.path("paidAt");
            try {
                LocalDate.parse(text(selection, "date"));
                if (!paidAt.isMissingNode() && !paidAt.isNull()) OffsetDateTime.parse(text(source, "paidAt"));
                if (!selection.isObject() || selection.size() != 4
                        || Long.parseLong(text(selection, "tripId")) < 1
                        || !List.of("STANDARD", "FIRST").contains(grade)
                        || !passengers.isIntegralNumber() || !passengers.canConvertToInt()
                        || passengers.intValue() < 1 || passengers.intValue() > 8) {
                    throw new InvalidEvent("invalid_payload");
                }
            } catch (DateTimeParseException | NumberFormatException invalid) {
                throw new InvalidEvent("invalid_payload");
            }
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
