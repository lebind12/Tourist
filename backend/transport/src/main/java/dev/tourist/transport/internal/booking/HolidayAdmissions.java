package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.auth.AdmissionPassVerifier;
import dev.tourist.shared.api.auth.AdmissionPassVerifier.VerifiedAdmission;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.transport.api.TransportBookings.Rejected;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import static dev.tourist.transport.internal.booking.TransportBookingStore.utc;

@Repository
class HolidayAdmissions {
    private final JdbcClient jdbc;
    private final Clock clock;
    private final ObjectProvider<AdmissionPassVerifier> verifier;
    private final TransportReservationEvents events;

    HolidayAdmissions(JdbcClient jdbc, Clock clock, ObjectProvider<AdmissionPassVerifier> verifier,
            TransportReservationEvents events) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.verifier = verifier;
        this.events = events;
    }

    record Request(VerifiedAdmission pass, UUID account, String window) {
        String event() { return pass.eventId(); }
        String id() { return pass.tokenId(); }
    }

    record Binding(String id, String event, UUID account, String window, long sequence, Instant expiresAt,
                   Instant endedAt) {}

    Request verify(String event, UUID account, String token, String window) {
        if (token == null || token.isBlank() || window == null || window.isBlank() || window.length() > 256) {
            throw new Rejected("INVALID_TOKEN");
        }
        try {
            return new Request(verifier.getObject().verify(token, event), account, window);
        } catch (InvalidAccessTokenException failure) {
            throw new Rejected(failure.reason() == InvalidAccessTokenException.Reason.EXPIRED
                    ? "ADMISSION_EXPIRED" : "INVALID_TOKEN");
        }
    }

    Instant claim(Request request, String abandonedWindow) {
        lock(request.event(), request.account());
        Instant now = clock.instant();
        if (!request.pass().expiresAt().isAfter(now)) throw new Rejected("ADMISSION_EXPIRED");

        var current = jdbc.sql("""
                SELECT a.* FROM transport.holiday_account h
                JOIN transport.holiday_admission a ON a.id=h.admission_id
                WHERE h.event_id=:event AND h.account_id=:account
                """).param("event", request.event()).param("account", request.account())
                .query(HolidayAdmissions::read).optional().orElse(null);
        var existing = find(request.id());
        if (existing != null) {
            requireOwner(existing, request);
            if (existing.endedAt() != null || current == null || !current.id().equals(existing.id())) {
                throw new Rejected("ADMISSION_EXPIRED");
            }
            return now;
        }

        if (current != null && current.endedAt() == null && current.expiresAt().isAfter(now)
                && (abandonedWindow == null || !current.window().equals(abandonedWindow)
                || request.window().equals(abandonedWindow) || request.pass().sequence() <= current.sequence())) {
            throw new Rejected("OTHER_WINDOW");
        }
        int inserted = jdbc.sql("""
                INSERT INTO transport.holiday_admission(id,event_id,account_id,window_id,sequence,expires_at)
                VALUES (:id,:event,:account,:window,:sequence,:expiry) ON CONFLICT (id) DO NOTHING
                """).param("id", request.id()).param("event", request.event()).param("account", request.account())
                .param("window", request.window()).param("sequence", request.pass().sequence())
                .param("expiry", utc(request.pass().expiresAt())).update();
        if (inserted == 0) {
            requireOwner(Objects.requireNonNull(find(request.id())), request);
            throw new Rejected("OTHER_WINDOW");
        }
        if (current != null && current.endedAt() == null) end(current, now);
        jdbc.sql("""
                UPDATE transport.holiday_account SET admission_id=:id WHERE event_id=:event AND account_id=:account
                """).param("id", request.id()).param("event", request.event()).param("account", request.account()).update();
        return now;
    }

    void lock(String event, UUID account) {
        jdbc.sql("""
                INSERT INTO transport.holiday_account(event_id,account_id) VALUES (:event,:account) ON CONFLICT DO NOTHING
                """).param("event", event).param("account", account).update();
        jdbc.sql("""
                SELECT account_id FROM transport.holiday_account WHERE event_id=:event AND account_id=:account FOR UPDATE
                """).param("event", event).param("account", account).query(UUID.class).single();
    }

    Binding find(String id) {
        return jdbc.sql("SELECT * FROM transport.holiday_admission WHERE id=:id").param("id", id)
                .query(HolidayAdmissions::read).optional().orElse(null);
    }

    private static Binding read(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new Binding(rs.getString("id"), rs.getString("event_id"),
                rs.getObject("account_id", UUID.class), rs.getString("window_id"), rs.getLong("sequence"),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                TransportBookingStore.time(rs, "ended_at"));
    }

    Binding requireBinding(Request request) {
        var binding = find(request.id());
        if (binding == null) throw new Rejected("ADMISSION_EXPIRED");
        requireOwner(binding, request);
        return binding;
    }

    void requireActive(Request request, Instant now) {
        var binding = requireBinding(request);
        if (binding.endedAt() != null || !binding.expiresAt().isAfter(now)) {
            throw new Rejected("ADMISSION_EXPIRED");
        }
    }

    boolean end(Binding admission, Instant now) {
        int ended = jdbc.sql("UPDATE transport.holiday_admission SET ended_at=:now WHERE id=:id AND ended_at IS NULL")
                .param("id", admission.id()).param("now", utc(now)).update();
        if (ended == 1) events.admissionEnded(admission, now);
        return ended == 1;
    }

    private static void requireOwner(Binding binding, Request request) {
        if (!binding.account().equals(request.account()) || !binding.window().equals(request.window())
                || !binding.event().equals(request.event())) throw new Rejected("OTHER_WINDOW");
    }
}
