package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.transport.api.TransportBookings.Rejected;
import dev.tourist.transport.api.TransportBookings.Reservation;
import dev.tourist.transport.api.TransportBookings.Seat;
import dev.tourist.transport.api.TransportQueries;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/transport")
class TransportBookingController {
    private final TransportBookingService bookings;
    private final TransportPayments payments;
    private final TransportQueries queries;

    TransportBookingController(TransportBookingService bookings, TransportPayments payments, TransportQueries queries) {
        this.bookings = bookings;
        this.payments = payments;
        this.queries = queries;
    }

    @GetMapping("/reservations/{id}")
    ResponseEntity<Reservation> detail(@CurrentMember UUID account, @PathVariable("id") String id,
            @RequestHeader(name = "X-Transport-Payment-Key", required = false) String paymentKey) {
        var booking = reservation(account, id);
        var response = ResponseEntity.ok().cacheControl(CacheControl.noStore());
        if (paymentKey != null && !paymentKey.isBlank() && paymentKey.length() <= 200) {
            payments.recordedDecline(id, paymentKey).ifPresent(result -> response.header("X-Transport-Payment-Result", result));
        }
        if (bookings.holdElapsed(booking)) response.header("X-Transport-Hold-Elapsed", "true");
        return response.body(booking);
    }

    @PutMapping("/reservations/{id}/seats")
    Reservation hold(@CurrentMember UUID account, @PathVariable("id") String id, @RequestBody JsonNode body) {
        var requested = body.path("seats");
        if (!body.isObject() || body.size() != 1 || !requested.isArray() || requested.isEmpty() || requested.size() > 8) {
            throw new Rejected("INVALID_SEATS");
        }
        var seats = new ArrayList<Seat>(requested.size());
        for (var entry : requested) {
            var car = entry.path("carNumber");
            var seat = entry.path("seatNumber");
            if (!entry.isObject() || entry.size() != 2 || !car.isIntegralNumber() || !car.canConvertToInt()
                    || car.asInt() < 1 || car.asInt() > Short.MAX_VALUE || !hasText(seat, 16)) {
                throw new Rejected("INVALID_SEATS");
            }
            seats.add(new Seat(car.asInt(), seat.asString()));
        }
        try {
            return bookings.hold(account, id, seats);
        } catch (Rejected rejection) {
            if (!"SOLD_OUT".equals(rejection.getMessage())) throw rejection;
            throw new SeatsSoldOut(reservation(account, id).selection());
        }
    }

    @PostMapping("/reservations/{id}/payment")
    TransportPayments.Prepared prepare(@CurrentMember UUID account, @PathVariable("id") String id) {
        return payments.prepare(account, id);
    }

    @PostMapping("/payments/confirm")
    Reservation confirm(@CurrentMember UUID account, @RequestBody JsonNode body) {
        var approval = paymentRequest(body);
        return payments.approve(account, approval.orderId(), approval.paymentKey(), approval.amount());
    }

    static TransportPayments.Approval paymentRequest(JsonNode body) {
        var key = body.path("paymentKey");
        var order = body.path("orderId");
        var amount = body.path("amount");
        if (!body.isObject() || body.size() != 3 || !hasText(key, 200) || !hasText(order, 64)
                || !order.asString().matches("[A-Za-z0-9_-]{6,64}")
                || !amount.isIntegralNumber() || !amount.canConvertToLong() || amount.asLong() < 0) {
            throw new Rejected("INVALID_PAYMENT_REQUEST");
        }
        return new TransportPayments.Approval(order.asString(), key.asString(), amount.asLong());
    }

    @PostMapping("/payments/webhook")
    Map<String, Boolean> webhook(@RequestBody JsonNode body) {
        var order = body.path("data").path("orderId");
        if (!"PAYMENT_STATUS_CHANGED".equals(body.path("eventType").asString("")) || !hasText(order, 64)) {
            throw new Rejected("INVALID_WEBHOOK");
        }
        payments.webhook(order.asString());
        return Map.of("received", true);
    }

    @ExceptionHandler(SeatsSoldOut.class)
    ResponseEntity<Map<String, Object>> soldOut(SeatsSoldOut failure) {
        var selection = failure.selection;
        var alternatives = queries.alternatives(Long.parseLong(selection.tripId()), selection.date(),
                selection.grade(), selection.passengers()).orElseGet(java.util.List::of);
        return problem(HttpStatus.CONFLICT, "SOLD_OUT", Map.of("alternatives", Map.of("items", alternatives)));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, HttpMediaTypeNotSupportedException.class})
    ResponseEntity<Map<String, Object>> malformed(HttpServletRequest request) {
        var path = request.getRequestURI();
        return rejected(new Rejected(path.endsWith("/seats") ? "INVALID_SEATS"
                : path.endsWith("/webhook") ? "INVALID_WEBHOOK" : "INVALID_PAYMENT_REQUEST"));
    }

    @ExceptionHandler(Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(Rejected failure) {
        String code = failure.getMessage();
        var status = switch (code) {
            case "RESERVATION_NOT_FOUND" -> HttpStatus.NOT_FOUND;
            case "HOLD_EXPIRED" -> HttpStatus.GONE;
            case "PAYMENT_UNKNOWN" -> HttpStatus.SERVICE_UNAVAILABLE;
            case "PAYMENT_DECLINED", "PAYMENT_NOT_AVAILABLE", "BOOKING_ACTIVE", "HOLIDAY_ONLY", "SOLD_OUT" ->
                    HttpStatus.CONFLICT;
            default -> HttpStatus.BAD_REQUEST;
        };
        if (failure.holidayEventId() != null) return problem(status, code, Map.of("holidayEventId", failure.holidayEventId()));
        return problem(status, code, failure.reservationId() == null ? Map.of()
                : Map.of("reservationId", failure.reservationId()));
    }

    private Reservation reservation(UUID account, String id) {
        return bookings.find(account, id).orElseThrow(() -> new Rejected("RESERVATION_NOT_FOUND"));
    }

    private static boolean hasText(JsonNode node, int limit) {
        if (!node.isString()) return false;
        String value = node.asString();
        return !value.isBlank() && value.length() <= limit && value.codePoints().noneMatch(Character::isISOControl);
    }

    private static ResponseEntity<Map<String, Object>> problem(HttpStatus status, String code, Map<String, ?> details) {
        var body = new LinkedHashMap<String, Object>(Map.of("type", "about:blank", "title", status.getReasonPhrase(),
                "status", status.value(), "code", code));
        body.putAll(details);
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);
    }

    private static final class SeatsSoldOut extends RuntimeException {
        private final TransportQueries.Selection selection;
        SeatsSoldOut(TransportQueries.Selection selection) {
            this.selection = selection;
        }
    }
}
