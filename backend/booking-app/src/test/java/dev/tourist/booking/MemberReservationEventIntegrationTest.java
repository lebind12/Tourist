package dev.tourist.booking;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import dev.tourist.member.internal.reservationevents.ReservationEventConsumer;
import dev.tourist.shared.api.events.EventEnvelope;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(classes = BookingApplication.class)
class MemberReservationEventIntegrationTest extends PostgresIntegrationTest {
    private static final Instant NOW = Instant.parse("2026-12-01T02:00:00Z");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired private JdbcClient jdbc;
    @Autowired private ReservationEventConsumer consumer;

    private final UUID account = UUID.randomUUID();
    private final String reservation = "R-" + UUID.randomUUID();

    @Test
    void migrationInstallsProjectionAndDeduplicatesTheDisplayAndNotification() throws Exception {
        try (var connection = connectAsMigrator(); var sql = connection.createStatement();
             var rows = sql.executeQuery("""
                     SELECT count(*) FROM member.flyway_schema_history WHERE version = '20' AND success
                     """)) {
            rows.next();
            assertThat(rows.getInt(1)).isEqualTo(1);
        }

        var held = event("held", "PAYMENT_PENDING", NOW, false);
        var confirming = event("confirming", "CONFIRMING", NOW, false);
        var confirmed = event("confirmed", "CONFIRMED", NOW.plusSeconds(1), false);

        assertThat(consumer.consume(held)).isTrue();
        assertThat(consumer.consume(confirming)).isTrue();
        assertThat(status()).isEqualTo("CONFIRMING");
        assertThat(consumer.consume(confirmed)).isTrue();
        assertThat(consumer.consume(confirmed)).isFalse();

        var view = jdbc.sql("""
                SELECT account_id, kind, title, starts_at, ends_at, amount, status
                FROM member.reservation_view WHERE reservation_id = :id
                """).param("id", reservation).query().singleRow();
        assertThat(view).containsEntry("account_id", account).containsEntry("kind", "LODGING")
                .containsEntry("title", "해운대 숙소").containsEntry("amount", 120000L)
                .containsEntry("status", "CONFIRMED");
        assertThat(view.get("starts_at").toString()).startsWith("2027-01-29");
        assertThat(view.get("ends_at").toString()).startsWith("2027-01-31");
        assertThat(notifications()).containsExactly("PAYMENT");
        assertThat(jdbc.sql("SELECT count(*) FROM member.processed_event WHERE event_id IN (:ids)")
                .param("ids", List.of(held.eventId(), confirming.eventId(), confirmed.eventId())).query(Long.class)
                .single()).isEqualTo(3L);
        assertThat(jdbc.sql("SELECT read FROM member.notification WHERE reservation_id = :id")
                .param("id", reservation).query(Boolean.class).single()).isFalse();
    }

    @Test
    void ignoresStaleEventsAndKeepsCancelledReservationsVisible() throws Exception {
        var cancelled = event("cancelled", "CANCELLED", NOW.plusNanos(300), false);
        var stale = event("confirmed", "CONFIRMED", NOW.plusNanos(200), false);
        consumer.consume(cancelled);
        consumer.consume(stale);
        consumer.consume(event("held", "PAYMENT_PENDING", NOW.minusSeconds(1), false));

        assertThat(status()).isEqualTo("CANCELLED");
        assertThat(notifications()).containsExactly("CANCELLED");
    }

    @Test
    void timestampPrecedesStateOrderWithinTheSameDatabaseMicrosecond() throws Exception {
        consumer.consume(event("confirmed", "CONFIRMED", NOW.plusNanos(300), false));
        consumer.consume(event("cancelled", "CANCELLED", NOW.plusNanos(200), false));

        assertThat(status()).isEqualTo("CONFIRMED");
        assertThat(notifications()).containsExactly("PAYMENT");
        assertThat(jdbc.sql("SELECT display ->> 'detail' FROM member.reservation_view WHERE reservation_id = :id")
                .param("id", reservation).query(String.class).single()).isEqualTo("디럭스 트윈");
    }

    @Test
    void distinguishesHoldExpirationFromPaymentFailure() throws Exception {
        var timeout = event("expired", "EXPIRED", NOW.plusSeconds(1), false);
        consumer.consume(timeout);
        assertThat(status()).isEqualTo("EXPIRED");
        assertThat(notifications()).containsExactly("EXPIRED");

        var failure = event("expired", "EXPIRED", NOW.plusSeconds(2), true);
        var other = new EventEnvelope(failure.eventId(), failure.type(), reservation + "-payment",
                account, failure.occurredAt(), failure.schemaVersion(), failure.payload());
        consumer.consume(other);
        assertThat(jdbc.sql("SELECT kind FROM member.notification WHERE reservation_id = :id")
                .param("id", other.aggregateId()).query(String.class).single()).isEqualTo("PAYMENT");
    }

    @Test
    void invalidEventRollsBackItsReceiptAndCannotCreateANotification() {
        var inconsistent = event("confirmed", "PAYMENT_PENDING", NOW, false);
        assertThatThrownBy(() -> consumer.consume(inconsistent)).isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.sql("SELECT count(*) FROM member.processed_event WHERE event_id = :id")
                .param("id", inconsistent.eventId()).query(Long.class).single()).isZero();
        assertThat(notifications()).isEmpty();
    }

    private EventEnvelope event(String name, String state, Instant occurredAt, boolean paymentFailed) {
        var payload = JSON.createObjectNode().put("title", "해운대 숙소")
                .put("startsAt", "2027-01-29T06:00:00Z").put("endsAt", "2027-01-31T02:00:00Z")
                .put("amount", 120_000L).put("status", state);
        payload.putObject("display").put("detail", "디럭스 트윈");
        if (paymentFailed) payload.put("paymentFailed", true);
        return new EventEnvelope(UUID.randomUUID(), "lodging.reservation." + name, reservation,
                account, occurredAt, 1, payload);
    }

    private String status() {
        return jdbc.sql("SELECT status FROM member.reservation_view WHERE reservation_id = :id")
                .param("id", reservation).query(String.class).single();
    }

    private List<String> notifications() {
        return jdbc.sql("SELECT kind FROM member.notification WHERE reservation_id = :id ORDER BY created_at")
                .param("id", reservation).query(String.class).list();
    }
}
