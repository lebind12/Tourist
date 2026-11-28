package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingBookings;
import dev.tourist.lodging.api.LodgingBookings.Rejected;
import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.shared.api.auth.CurrentMember;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/lodging/reservations")
class LodgingReservationController {
    private final LodgingBookings bookings;

    LodgingReservationController(LodgingBookings bookings) { this.bookings = bookings; }

    @PostMapping
    ResponseEntity<LodgingBookings.Reservation> hold(@CurrentMember UUID account, @RequestBody JsonNode draft) {
        return ResponseEntity.status(HttpStatus.CREATED).body(bookings.hold(account, Selection.parse(draft)));
    }

    @GetMapping("/{id}")
    ResponseEntity<?> get(@CurrentMember UUID account, @PathVariable("id") String id) {
        return bookings.find(account, id).<ResponseEntity<?>>map(ResponseEntity::ok)
                .orElseGet(() -> problem(HttpStatus.NOT_FOUND, "RESERVATION_NOT_FOUND"));
    }

    @ExceptionHandler(Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(Rejected rejected) {
        if (rejected.reason() != LodgingBookings.Reason.SOLD_OUT) return problem(HttpStatus.BAD_REQUEST, "INVALID_SELECTION");
        var failure = body(HttpStatus.CONFLICT, "SOLD_OUT");
        failure.put("alternatives", bookings.alternatives(rejected.selection()));
        return response(HttpStatus.CONFLICT, failure);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Map<String, Object>> invalidBody() { return problem(HttpStatus.BAD_REQUEST, "INVALID_SELECTION"); }

    static Map<String, Object> body(HttpStatus status, String code) {
        return new LinkedHashMap<>(Map.of("type", "about:blank", "title", status.getReasonPhrase(),
                "status", status.value(), "code", code));
    }

    static ResponseEntity<Map<String, Object>> problem(HttpStatus status, String code) {
        return response(status, body(status, code));
    }

    static ResponseEntity<Map<String, Object>> response(HttpStatus status, Map<String, Object> body) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);
    }
}
