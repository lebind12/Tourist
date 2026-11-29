package dev.tourist.transport.internal.booking;

import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.transport.api.TransportBookings.Rejected;
import dev.tourist.transport.api.TransportBookings.Seat;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.bind.annotation.DeleteMapping;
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
@RequestMapping("/holiday/events/{event}/trips")
class HolidayBookingController {
    private static final String ADMISSION = "X-Holiday-Admission";
    private static final String WINDOW = "X-Holiday-Window";

    private final HolidayAdmissions admissions;
    private final HolidayBookings bookings;
    private final TransportPayments payments;

    HolidayBookingController(HolidayAdmissions admissions, HolidayBookings bookings, TransportPayments payments) {
        this.admissions = admissions;
        this.bookings = bookings;
        this.payments = payments;
    }

    @GetMapping
    ResponseEntity<Map<String, List<HolidayTrips.Trip>>> trips(@CurrentMember UUID account,
            @PathVariable("event") String event, @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window,
            @RequestHeader(name = "X-Holiday-Abandoned-Window", required = false) String abandoned) {
        return privateResponse(Map.of("items", bookings.list(admissions.verify(event, account, token, window), abandoned)));
    }

    @GetMapping("/{trip}/seats")
    ResponseEntity<HolidayBookings.SeatMap> seats(@CurrentMember UUID account, @PathVariable("event") String event,
            @PathVariable("trip") String trip, @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window) {
        return privateResponse(bookings.seats(admissions.verify(event, account, token, window), tripId(trip)));
    }

    @PutMapping("/{trip}/hold")
    ResponseEntity<HolidayBookings.Hold> hold(@CurrentMember UUID account, @PathVariable("event") String event,
            @PathVariable("trip") String trip, @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window, @RequestBody JsonNode body) {
        var request = admissions.verify(event, account, token, window);
        var nodes = body.path("seats");
        if (!body.isObject() || body.size() != 1 || !nodes.isArray() || nodes.isEmpty()) throw new Rejected("INVALID_SEATS");
        if (nodes.size() > 4) throw new Rejected("SEAT_LIMIT_EXCEEDED");
        var seats = new ArrayList<Seat>(nodes.size());
        for (var node : nodes) {
            var coach = node.path("coach");
            var seat = node.path("seatId").asString("");
            if (!node.isObject() || node.size() != 2 || !coach.isIntegralNumber() || !coach.canConvertToInt()
                    || coach.asInt() < 1 || coach.asInt() > Short.MAX_VALUE || !node.path("seatId").isString()
                    || seat.isBlank() || seat.length() > 16 || seat.codePoints().anyMatch(Character::isISOControl)) {
                throw new Rejected("INVALID_SEATS");
            }
            seats.add(new Seat(coach.asInt(), seat));
        }
        return privateResponse(bookings.hold(request, tripId(trip), seats));
    }

    @DeleteMapping("/{trip}/hold")
    ResponseEntity<Void> release(@CurrentMember UUID account, @PathVariable("event") String event,
            @PathVariable("trip") String trip, @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window) {
        bookings.release(admissions.verify(event, account, token, window), tripId(trip));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    record PaymentResult(String id, String status) {}

    @PostMapping("/{trip}/hold/{id}/payment")
    ResponseEntity<TransportPayments.Prepared> prepare(@CurrentMember UUID account,
            @PathVariable("event") String event, @PathVariable("trip") String trip, @PathVariable("id") String id,
            @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window) {
        var request = new TransportPayments.HolidayPayment(admissions.verify(event, account, token, window), tripId(trip));
        return privateResponse(payments.prepare(request, id));
    }

    @PostMapping("/{trip}/hold/{id}/payment/confirm")
    ResponseEntity<PaymentResult> confirm(@CurrentMember UUID account,
            @PathVariable("event") String event, @PathVariable("trip") String trip, @PathVariable("id") String id,
            @RequestHeader(name = ADMISSION, required = false) String token,
            @RequestHeader(name = WINDOW, required = false) String window, @RequestBody JsonNode body) {
        var request = new TransportPayments.HolidayPayment(admissions.verify(event, account, token, window), tripId(trip));
        var result = payments.approve(request, id, TransportBookingController.paymentRequest(body));
        return privateResponse(new PaymentResult(result.id(), result.status().name()));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, HttpMediaTypeNotSupportedException.class})
    ResponseEntity<Map<String, Object>> malformedBody(HttpServletRequest request) {
        return rejected(new Rejected(request.getRequestURI().endsWith("/confirm") ? "INVALID_PAYMENT_REQUEST" : "INVALID_SEATS"));
    }

    @ExceptionHandler(Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(Rejected failure) {
        var status = switch (failure.getMessage()) {
            case "INVALID_TOKEN" -> HttpStatus.UNAUTHORIZED;
            case "EVENT_NOT_FOUND", "TRIP_NOT_FOUND", "RESERVATION_NOT_FOUND" -> HttpStatus.NOT_FOUND;
            case "ADMISSION_EXPIRED", "HOLD_EXPIRED" -> HttpStatus.GONE;
            case "INVALID_SEATS", "INVALID_PAYMENT_REQUEST", "AMOUNT_MISMATCH" -> HttpStatus.BAD_REQUEST;
            case "PAYMENT_UNKNOWN" -> HttpStatus.SERVICE_UNAVAILABLE;
            default -> HttpStatus.CONFLICT;
        };
        var problem = Map.<String, Object>of("type", "about:blank", "title", status.getReasonPhrase(),
                "status", status.value(), "code", failure.getMessage());
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .contentType(MediaType.APPLICATION_PROBLEM_JSON).body(problem);
    }

    private static long tripId(String value) {
        try {
            return Long.parseLong(value);
        } catch (NumberFormatException failure) {
            throw new Rejected("TRIP_NOT_FOUND");
        }
    }

    private static <T> ResponseEntity<T> privateResponse(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
