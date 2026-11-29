package dev.tourist.transport.internal.holiday;

import java.time.Clock;
import java.time.Instant;
import java.util.Collections;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.tourist.shared.api.auth.AdminAccess;
import dev.tourist.shared.api.auth.AdminAccess.Role;
import dev.tourist.transport.internal.holiday.HolidayEventsController.Problem;
import dev.tourist.transport.internal.holiday.HolidayEventsController.PublicEvent;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
final class HolidayEventAdminController {

    private final HolidayEventRepository events;
    private final AdminAccess access;
    private final Clock clock;

    HolidayEventAdminController(HolidayEventRepository events, AdminAccess access,
                                @Qualifier("holidayEventClock") Clock clock) {
        this.events = events;
        this.access = access;
        this.clock = clock;
    }

    @GetMapping("/admin/events")
    ResponseEntity<?> list(HttpServletRequest request) {
        var role = role(request);
        if (role == null) return unauthorized();
        var now = clock.instant();
        return ResponseEntity.ok(new ManagedEvents(events.list().stream()
                .map(event -> managedEvent(event, now, role)).toList()));
    }

    @GetMapping("/admin/events/{eventId}")
    ResponseEntity<?> get(@PathVariable("eventId") String id, HttpServletRequest request) {
        var role = role(request);
        if (role == null) return unauthorized();
        return events.find(id).<ResponseEntity<?>>map(event ->
                ResponseEntity.ok(managedEvent(event, clock.instant(), role)))
                .orElseGet(() -> problem(404, "Not Found", "EVENT_NOT_FOUND"));
    }

    @DeleteMapping("/admin/events/{eventId}")
    ResponseEntity<?> delete(@PathVariable("eventId") String id, HttpServletRequest request) {
        var role = role(request);
        if (role == null) return unauthorized();
        if (role != Role.OWNER) return problem(403, "Forbidden", "DEMO_FORBIDDEN");
        events.delete(id);
        return ResponseEntity.noContent().build();
    }

    private Role role(HttpServletRequest request) {
        var headers = Collections.list(request.getHeaders(HttpHeaders.AUTHORIZATION));
        return access.roleForAuthorization(headers.size() == 1 ? headers.getFirst() : null).orElse(null);
    }

    private static ManagedEvent managedEvent(HolidayEvent event, Instant now, Role role) {
        return new ManagedEvent(PublicEvent.from(event, now), role == Role.OWNER,
                role == Role.DEMO ? "공개 계정은 행사를 조회할 수 있어요." : null);
    }

    private static ResponseEntity<Problem> unauthorized() {
        return ResponseEntity.status(401).header(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", "Unauthorized", 401, "ADMIN_AUTH_REQUIRED"));
    }

    private static ResponseEntity<Problem> problem(int status, String title, String code) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new Problem("about:blank", title, status, code));
    }

    record ManagedEvents(List<ManagedEvent> items) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record ManagedEvent(PublicEvent event, boolean editable, String restrictedReason) {
    }
}
