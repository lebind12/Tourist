package dev.tourist.lodging.internal.reservation;

import dev.tourist.shared.api.auth.CurrentMember;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
class LodgingPaymentController {
    private final PaymentService payments;

    LodgingPaymentController(PaymentService payments) { this.payments = payments; }

    @PostMapping("/lodging/reservations/{id}/payment")
    PaymentState.Prepared prepare(@CurrentMember UUID account, @PathVariable("id") String id, @RequestBody JsonNode body) {
        var field = body.path("guestName");
        String name = field.isString() ? field.asString().strip() : "";
        if (body.size() != 1 || name.isBlank() || name.codePointCount(0, name.length()) > 80
                || name.codePoints().anyMatch(Character::isISOControl)) throw new PaymentRejected("INVALID_GUEST_NAME");
        return payments.prepare(account, id, name);
    }

    @PostMapping("/lodging/payments/confirm")
    Object confirm(@CurrentMember UUID account, @RequestBody JsonNode body) {
        var amount = body.path("amount");
        if (!body.isObject() || body.size() != 3 || !hasText(body.path("paymentKey"), 200)
                || !hasText(body.path("orderId"), 64) || !body.path("orderId").asString().matches("[A-Za-z0-9_-]{6,64}")
                || !amount.isIntegralNumber() || !amount.canConvertToLong() || amount.asLong() < 0) {
            throw new PaymentRejected("INVALID_PAYMENT_REQUEST");
        }
        return payments.approve(account, body.path("orderId").asString(), body.path("paymentKey").asString(), amount.asLong());
    }

    @PostMapping("/lodging/payments/webhook")
    Map<String, Boolean> webhook(@RequestBody JsonNode body) {
        var data = body.path("data");
        var order = data.path("orderId");
        if (!"PAYMENT_STATUS_CHANGED".equals(body.path("eventType").asString(""))
                || !hasText(body.path("createdAt"), 100) || !hasText(data.path("status"), 100)
                || !hasText(data.path("paymentKey"), 200) || !hasText(order, 64)) {
            throw new PaymentRejected("INVALID_WEBHOOK");
        }
        payments.webhook(order.asString());
        return Map.of("received", true);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Map<String, Object>> malformed(jakarta.servlet.http.HttpServletRequest request) {
        String path = request.getRequestURI();
        String code = path.endsWith("/webhook") ? "INVALID_WEBHOOK"
                : path.endsWith("/confirm") ? "INVALID_PAYMENT_REQUEST" : "INVALID_GUEST_NAME";
        return rejected(new PaymentRejected(code));
    }

    @ExceptionHandler(PaymentRejected.class)
    ResponseEntity<Map<String, Object>> rejected(PaymentRejected failure) {
        var status = switch (failure.code) {
            case "RESERVATION_NOT_FOUND" -> HttpStatus.NOT_FOUND;
            case "HOLD_EXPIRED" -> HttpStatus.GONE;
            case "PAYMENT_UNKNOWN" -> HttpStatus.SERVICE_UNAVAILABLE;
            case "PAYMENT_DECLINED", "PAYMENT_NOT_AVAILABLE" -> HttpStatus.CONFLICT;
            default -> HttpStatus.BAD_REQUEST;
        };
        var problem = LodgingReservationController.body(status, failure.code);
        if (failure.reservationId != null) problem.put("reservationId", failure.reservationId);
        return LodgingReservationController.response(status, problem);
    }

    private static boolean hasText(JsonNode node, int limit) {
        if (!node.isString()) return false;
        String value = node.asString();
        return !value.isBlank() && value.length() <= limit && value.codePoints().noneMatch(Character::isISOControl);
    }
}
