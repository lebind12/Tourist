package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.events.EventEnvelope;
import dev.tourist.shared.api.events.EventTrace;
import dev.tourist.shared.api.events.JdbcOutbox;
import dev.tourist.shared.api.events.ReservationEventChannel;
import dev.tourist.transport.internal.booking.TransportBookingStore.Stored;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
class TransportReservationEvents {
    private final JdbcClient jdbc;
    private final JdbcTemplate template;
    private final TransportBookingStore reservations;
    private final JdbcOutbox outbox = new JdbcOutbox("transport");
    private final JsonMapper json;

    TransportReservationEvents(JdbcClient jdbc, JdbcTemplate template, TransportBookingStore reservations, JsonMapper json) {
        this.jdbc = jdbc;
        this.template = template;
        this.reservations = reservations;
        this.json = json;
    }

    void changed(String id, Instant time, boolean paymentFailed) {
        long revision = jdbc.sql("""
                UPDATE transport.reservation SET event_revision = event_revision + 1 WHERE id = :id
                RETURNING event_revision
                """).param("id", id).query(Long.class).single();
        var row = reservations.find(id, false).orElseThrow();
        var reservation = row.reservation();
        var payload = json.createObjectNode().put("title", reservation.title())
                .put("startsAt", reservation.startsAt().toString()).put("endsAt", reservation.endsAt().toString())
                .put("amount", reservation.amount()).put("status", reservation.status().name()).put("revision", revision);
        if (paymentFailed) payload.put("paymentFailed", true);
        var display = payload.putObject("display").put("detail", reservation.displayDetail())
                .put("party", reservation.selection().passengers() + "명").put("routeId", reservation.routeId());
        if (reservation.paidAt() == null) display.putNull("paidAt");
        else display.put("paidAt", reservation.paidAt().toString());
        display.set("selection", json.valueToTree(reservation.selection()));
        String type = switch (reservation.status()) {
            case PAYMENT_PENDING -> "held";
            case SEAT_SELECTION -> throw new IllegalStateException("Seat selection has no reservation event");
            case CONFIRMING -> "confirming";
            case CONFIRMED -> "confirmed";
            case EXPIRED -> "expired";
            case CANCELLED -> "cancelled";
        };
        append(new EventEnvelope(UUID.randomUUID(), "transport.reservation." + type, id, row.account(), time, 1, payload));
    }

    void admissionEnded(Stored row, HolidayAdmissions.Binding admission, Instant now) {
        var payload = json.createObjectNode().put("eventId", admission.event()).put("sequence", admission.sequence())
                .put("admissionId", admission.id());
        append(new EventEnvelope(UUID.randomUUID(), ReservationEventChannel.HOLIDAY_ADMISSION_ENDED,
                row.reservation().id(), row.account(), now, 1, payload));
    }

    private void append(EventEnvelope event) {
        template.execute((ConnectionCallback<Void>) connection -> {
            outbox.append(connection, event, EventTrace.current());
            return null;
        });
    }
}
