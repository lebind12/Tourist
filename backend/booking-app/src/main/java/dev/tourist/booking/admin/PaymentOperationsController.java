package dev.tourist.booking.admin;

import dev.tourist.lodging.api.LodgingPaymentOperations;
import dev.tourist.shared.api.auth.AdminAccess;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
final class PaymentOperationsController {
    private final AdminAccess access;
    private final LodgingPaymentOperations payments;

    PaymentOperationsController(AdminAccess access, LodgingPaymentOperations payments) {
        this.access = access;
        this.payments = payments;
    }

    @GetMapping("/admin/payments")
    ResponseEntity<?> report(HttpServletRequest request) {
        var authorization = Collections.list(request.getHeaders(HttpHeaders.AUTHORIZATION));
        if (authorization.size() != 1 || access.roleForAuthorization(authorization.getFirst()).isEmpty()) {
            return ResponseEntity.status(401)
                    .header(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                    .cacheControl(CacheControl.noStore())
                    .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                    .body(new Problem("about:blank", "Unauthorized", 401, "ADMIN_AUTH_REQUIRED"));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(payments.report());
    }

    record Problem(String type, String title, int status, String code) {}
}
