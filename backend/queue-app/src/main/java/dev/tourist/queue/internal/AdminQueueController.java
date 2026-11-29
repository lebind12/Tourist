package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import dev.tourist.shared.internal.auth.HttpJwksSource;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@RestController
final class AdminQueueController {

    private final QueueMonitor monitor;
    private final AdminQueueTokens tokens;
    private final byte[] localToken;

    AdminQueueController(QueueMonitor monitor, AdminQueueTokens tokens, Environment environment, QueueSettings settings) {
        this.monitor = monitor;
        this.tokens = tokens;
        String token = settings.adminToken();
        this.localToken = environment.matchesProfiles("local") && token != null && !token.isBlank()
                ? token.getBytes(StandardCharsets.UTF_8) : null;
    }

    @GetMapping("/admin/queue")
    Mono<ResponseEntity<?>> read(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String auth) {
        if (auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return Mono.just(unauthorized());
        }
        String bearer = auth.substring(7);
        if (localToken != null && MessageDigest.isEqual(localToken, bearer.getBytes(StandardCharsets.UTF_8))) {
            return monitor.read().map(ResponseEntity::ok);
        }
        // A browser leaving the page must not interrupt the shared JWKS refresh.
        return Mono.fromCallable(() -> tokens.allows(bearer)).subscribeOn(Schedulers.boundedElastic()).cache()
                .<ResponseEntity<?>>flatMap(allowed -> allowed ? monitor.read().map(ResponseEntity::ok)
                        : Mono.just(unauthorized()))
                .onErrorResume(HttpJwksSource.Unavailable.class,
                        failure -> Mono.just(ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                                .body(new QueueProblemHandler.Problem("about:blank", "Service Unavailable", 503,
                                        "ADMIN_JWKS_UNAVAILABLE"))));
    }

    private static ResponseEntity<QueueProblemHandler.Problem> unauthorized() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .header(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(new QueueProblemHandler.Problem("about:blank", "Unauthorized", 401, "ADMIN_AUTH_REQUIRED"));
    }
}
