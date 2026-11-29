package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingReservations;
import dev.tourist.shared.api.auth.CurrentMember;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/lodging/reservations/{id}")
class LodgingCancellationController {
    private final LodgingReservations cancellations;

    LodgingCancellationController(LodgingReservations cancellations) { this.cancellations = cancellations; }

    @GetMapping("/cancellation-quote")
    LodgingReservations.Quote quote(@CurrentMember UUID account, @PathVariable("id") String id) {
        return cancellations.quote(account, id);
    }

    @PostMapping("/cancellation")
    LodgingReservations.Cancelled cancel(@CurrentMember UUID account, @PathVariable("id") String id) {
        return cancellations.cancel(account, id);
    }

    @ExceptionHandler(LodgingReservations.Rejected.class)
    ResponseEntity<Map<String, Object>> rejected(LodgingReservations.Rejected failure) {
        var status = switch (failure.reason()) {
            case RESERVATION_NOT_FOUND -> HttpStatus.NOT_FOUND;
            case NOT_CANCELLABLE -> HttpStatus.CONFLICT;
            case REFUND_FAILED -> HttpStatus.BAD_GATEWAY;
        };
        return LodgingReservationController.problem(status, failure.reason().name());
    }
}
