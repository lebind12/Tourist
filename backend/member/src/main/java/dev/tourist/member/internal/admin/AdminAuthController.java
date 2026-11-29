package dev.tourist.member.internal.admin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AdminAuthController {

    private final JdbcTemplate jdbc;
    private final AdminTokens tokens;
    private final String ownerPassword;

    AdminAuthController(JdbcTemplate jdbc, AdminTokens tokens,
            @Value("${tourist.admin.owner-password:${TOURIST_ADMIN_OWNER_PASSWORD:}}") String ownerPassword) {
        this.jdbc = jdbc;
        this.tokens = tokens;
        this.ownerPassword = ownerPassword;
    }

    @PostMapping("/admin/auth/login")
    ResponseEntity<?> login(@RequestBody Map<String, Object> input) {
        if (input.size() != 2 || !(input.get("username") instanceof String username)
                || !(input.get("password") instanceof String password)
                || username.isEmpty() || username.length() > 100 || password.isEmpty() || password.length() > 1024) {
            return invalidRequest();
        }
        var accounts = jdbc.query("""
                SELECT id, display_name, role FROM member.admin_account WHERE username = ?
                """, (row, ignored) -> new Account(row.getObject("id", UUID.class),
                        row.getString("display_name"), AdminRole.valueOf(row.getString("role"))), username);
        if (accounts.isEmpty()) {
            return error(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS");
        }
        var account = accounts.getFirst();
        String expected = account.role() == AdminRole.DEMO ? "tourist-demo" : ownerPassword;
        if (expected.isBlank() || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                password.getBytes(StandardCharsets.UTF_8))) {
            return error(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of(
                "accessToken", tokens.issue(account.id(), account.role(), account.name()),
                "tokenType", "Bearer", "expiresIn", AdminTokens.LIFETIME_SECONDS,
                "role", account.role().name(), "displayName", account.name()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetail> invalidRequest() {
        return error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST");
    }

    private static ResponseEntity<ProblemDetail> error(HttpStatus status, String code) {
        var problem = ProblemDetail.forStatus(status);
        problem.setProperty("code", code);
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .cacheControl(CacheControl.noStore()).body(problem);
    }

    private record Account(UUID id, String name, AdminRole role) {}
}
