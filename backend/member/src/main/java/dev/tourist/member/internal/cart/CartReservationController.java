package dev.tourist.member.internal.cart;

import dev.tourist.lodging.api.LodgingBookings.Selection;
import dev.tourist.lodging.api.LodgingReservations;
import dev.tourist.shared.api.auth.CurrentMember;
import dev.tourist.transport.api.TransportBookings;
import dev.tourist.transport.api.TransportQueries;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.stream.Collectors;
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
    private final TransportBookings transport;

    private final CartReservationViews views;

    CartReservationController(LodgingReservations lodging, TransportBookings transport, CartReservationViews views) {
        this.lodging = lodging;
        this.transport = transport;
        this.views = views;
    }

    @GetMapping("/reservations")
    ResponseEntity<?> list(@CurrentMember UUID account, @RequestParam(name = "period", required = false) String period) {
        if (!"UPCOMING".equals(period) && !"PAST".equals(period)) return problem(HttpStatus.BAD_REQUEST, "INVALID_PERIOD");
        boolean past = "PAST".equals(period);
        Comparator<Summary> order = Comparator.comparing(Summary::startsAt).thenComparing(Summary::id);
        var views = Stream.<Summary>concat(this.views.list(account, past).stream(),
                transport.list(account, past).stream().map(CartReservationController::view));
        return ResponseEntity.ok(Map.of("items", views.sorted(past ? order.reversed() : order).toList()));
    }

    @GetMapping("/reservations/{reservationId}")
    Summary detail(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        if (id.startsWith("T-")) return transport.find(account, id)
                .filter(booking -> booking.status() != TransportBookings.Status.SEAT_SELECTION
                        && booking.status() != TransportBookings.Status.PAYMENT_PENDING
                        && (booking.status() != TransportBookings.Status.EXPIRED || booking.holdExpiresAt() != null))
                .map(CartReservationController::view)
                .orElseThrow(() -> new TransportBookings.Rejected("RESERVATION_NOT_FOUND"));
        return views.find(account, id)
                .orElseThrow(() -> new LodgingReservations.Rejected(LodgingReservations.Reason.RESERVATION_NOT_FOUND));
    }

    @GetMapping("/reservations/{reservationId}/cancellation-quote")
    Object quote(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        return id.startsWith("T-") ? transport.quote(account, id) : lodging.quote(account, id);
    }

    @PostMapping("/reservations/{reservationId}/cancellation")
    Cancellation cancel(@CurrentMember UUID account, @PathVariable("reservationId") String id) {
        if (id.startsWith("T-")) {
            var cancelled = transport.cancel(account, id);
            return new Cancellation(view(cancelled.reservation()), cancelled.quote());
        }
        var cancelled = lodging.cancel(account, id);
        return new Cancellation(view(cancelled.entry()), cancelled.quote());
    }

    @GetMapping("/notifications")
    Map<String, ?> notifications(@CurrentMember UUID account) {
        return views.notifications(account);
    }

    @PutMapping("/notifications/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void readAll(@CurrentMember UUID account) { views.readAll(account); }

    @PutMapping("/notifications/{notificationId}/read")
    ResponseEntity<Map<String, Object>> read(@CurrentMember UUID account, @PathVariable("notificationId") String id) {
        return views.read(account, id) ? ResponseEntity.noContent().build()
                : problem(HttpStatus.NOT_FOUND, "NOTIFICATION_NOT_FOUND");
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

    @ExceptionHandler(TransportBookings.Rejected.class)
    ResponseEntity<Map<String, Object>> transportRejected(TransportBookings.Rejected failure) {
        String code = failure.getMessage();
        HttpStatus status = switch (code) {
            case "RESERVATION_NOT_FOUND" -> HttpStatus.NOT_FOUND;
            case "REFUND_FAILED" -> HttpStatus.BAD_GATEWAY;
            default -> HttpStatus.CONFLICT;
        };
        return problem(status, code);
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

    private static TransportView view(TransportBookings.Reservation reservation) {
        String status = reservation.status() == TransportBookings.Status.CONFIRMING
                ? "PAYMENT_CHECKING" : reservation.status().name();
        String seats = reservation.seats().stream().map(seat -> reservation.mode() == TransportQueries.Mode.BUS
                ? seat.seatNumber() : seat.carNumber() + "호차 " + seat.seatNumber()).collect(Collectors.joining(", "));
        String detail = seats.isEmpty() ? reservation.detail() : reservation.detail() + " · " + seats;
        return new TransportView(reservation.id(), "TRANSPORT", status, reservation.title(), detail,
                reservation.selection().passengers() + "명", reservation.startsAt(), reservation.endsAt(),
                reservation.paidAt(), reservation.amount(), reservation.routeId(), reservation.selection());
    }

    interface Summary {
        String id();
        Instant startsAt();
    }

    record View(String id, String kind, String status, String title, String detail, String party, Instant startsAt,
                Instant endsAt, Instant paidAt, long amount, List<Double> point, Selection selection) implements Summary {}

    record TransportView(String id, String kind, String status, String title, String detail, String party,
                         Instant startsAt, Instant endsAt, Instant paidAt, long amount, String routeId,
                         TransportQueries.Selection selection) implements Summary {}

    record Cancellation(Summary reservation, Object quote) { }
}
