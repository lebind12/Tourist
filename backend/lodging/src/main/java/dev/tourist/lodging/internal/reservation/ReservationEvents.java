package dev.tourist.lodging.internal.reservation;

import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.EventTrace;
import dev.tourist.shared.api.events.JdbcOutbox;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
class ReservationEvents {
    private final JdbcClient jdbc;
    private final JdbcTemplate template;
    private final ReservationStore reservations;
    private final JdbcOutbox outbox = new JdbcOutbox("lodging");
    private final JsonMapper json;

    ReservationEvents(JdbcClient jdbc, JdbcTemplate template, ReservationStore reservations, JsonMapper json) {
        this.jdbc = jdbc;
        this.template = template;
        this.reservations = reservations;
        this.json = json;
    }

    void changed(String id, Instant time) {
        changed(id, time, false);
    }

    void changed(String id, Instant time, boolean paymentFailed) {
        long revision = jdbc.sql("""
                UPDATE lodging.reservation SET event_revision = event_revision + 1 WHERE id = :id
                RETURNING event_revision
                """).param("id", id).query(Long.class).single();
        var row = reservations.find(id, false).orElseThrow();
        var reservation = row.reservation();
        var payload = json.createObjectNode().put("title", reservation.title())
                .put("startsAt", row.startsAt().toString()).put("endsAt", row.endsAt().toString())
                .put("amount", reservation.amount()).put("status", reservation.status().name()).put("revision", revision);
        if (paymentFailed) payload.put("paymentFailed", true);
        var display = payload.putObject("display").put("detail", reservation.detail())
                .put("party", reservation.selection().guests() + "명");
        if (reservation.paidAt() == null) display.putNull("paidAt");
        else display.put("paidAt", reservation.paidAt().toString());
        display.set("point", json.valueToTree(row.point()));
        display.set("selection", json.valueToTree(reservation.selection()));
        String type = switch (reservation.status()) {
            case PAYMENT_PENDING -> "held";
            case CONFIRMING -> "confirming";
            case CONFIRMED -> "confirmed";
            case EXPIRED -> "expired";
            case CANCELLED -> "cancelled";
        };
        var event = new EventEnvelope(UUID.randomUUID(), "lodging.reservation." + type, id,
                row.account(), time, 1, payload);
        template.execute((ConnectionCallback<Void>) connection -> {
            outbox.append(connection, event, EventTrace.current());
            return null;
        });
    }
}
