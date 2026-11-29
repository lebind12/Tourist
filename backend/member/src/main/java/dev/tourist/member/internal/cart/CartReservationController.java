package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.lodging.api.LodgingBookings.Status;
import dev.tourist.lodging.api.LodgingReservations;
import dev.tourist.shared.api.auth.CurrentMember;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import static dev.tourist.member.internal.cart.CartController.problem;

@RestController
@RequestMapping("/cart")
class CartReservationController {
    private final LodgingReservations lodging;

    CartReservationController(LodgingReservations lodging) { this.lodging = lodging; }

    @GetMapping("/reservations")
    ResponseEntity<?> list(@CurrentMember UUID account, @RequestParam(name = "period", required = false) String period) {
        if (!"UPCOMING".equals(period) && !"PAST".equals(period)) return problem(HttpStatus.BAD_REQUEST, "INVALID_PERIOD");
        // Temporary synchronous lodging projection. T07 reads member reservation rows from events.
        return ResponseEntity.ok(Map.of("items", lodging.list(account, "PAST".equals(period)).stream()
                .map(CartReservationController::view).toList()));
    }

    @GetMapping("/reservations/{reservationId}")
    View detail(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        return lodging.entry(account, id).map(CartReservationController::view)
                .orElseThrow(() -> new LodgingReservations.Rejected(LodgingReservations.Reason.RESERVATION_NOT_FOUND));
    }

    @GetMapping("/reservations/support-summary")
    ResponseEntity<SupportSummary> supportSummary(
            @CurrentMember UUID account, @RequestParam(name = "reservationId", required = false) String id) {
        var reservation = lodging.supportSummary(account, id).orElseThrow(
                () -> new LodgingReservations.Rejected(LodgingReservations.Reason.RESERVATION_NOT_FOUND));
        return ResponseEntity.ok().header("Cache-Control", "no-store")
                .body(new SupportSummary(reservation.id(), "LODGING",
                        reservation.status() == Status.CONFIRMING ? "PAYMENT_CHECKING" : reservation.status().name(),
                        reservation.title()));
    }

    @GetMapping("/reservations/{reservationId}/cancellation-quote")
    LodgingReservations.Quote quote(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        return lodging.quote(account, id);
    }

    @PostMapping("/reservations/{reservationId}/cancellation")
    Cancellation cancel(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        var cancelled = lodging.cancel(account, id);
        return new Cancellation(detail(account, id), cancelled.quote());
    }

    @GetMapping("/notifications")
    Map<String, ?> notifications(@CurrentMember UUID account) {
        return Map.of("items", List.of(), "unreadCount", 0);
    }

    @PutMapping("/notifications/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void readAll(@CurrentMember UUID account) { }

    @PutMapping("/notifications/{notificationId}/read")
    ResponseEntity<Map<String, Object>> read(@CurrentMember UUID account, @PathVariable("notificationId") String id) {
        return problem(HttpStatus.NOT_FOUND, "NOTIFICATION_NOT_FOUND");
    }

    @ExceptionHandler(LodgingReservations.Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(LodgingReservations.Rejected failure) {
        var status = switch (failure.reason()) {
            case RESERVATION_NOT_FOUND -> HttpStatus.NOT_FOUND;
            case NOT_CANCELLABLE -> HttpStatus.CONFLICT;
            case REFUND_FAILED -> HttpStatus.BAD_GATEWAY;
        };
        return problem(status, failure.reason().name());
    }

    private static View view(LodgingReservations.Entry entry) {
        var reservation = entry.reservation();
        String status = switch (reservation.status()) {
            case CONFIRMING -> "PAYMENT_CHECKING";
            default -> reservation.status().name();
        };
        return new View(reservation.id(), "LODGING", status, reservation.title(), reservation.detail(),
                reservation.selection().guests() + "명", entry.startsAt(), entry.endsAt(), reservation.paidAt(),
                reservation.amount(), entry.point(), reservation.selection());
    }

    record View(String id, String kind, String status, String title, String detail, String party, Instant startsAt,
                Instant endsAt, Instant paidAt, long amount, List<Double> point, Selection selection) { }

    record Cancellation(View reservation, LodgingReservations.Quote quote) { }

    record SupportSummary(String id, String kind, String status, String title) { }
}
