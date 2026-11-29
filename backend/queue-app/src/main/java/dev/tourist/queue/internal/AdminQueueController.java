package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

@RestController
final class AdminQueueController {

    private final QueueMonitor monitor;
    private final byte[] localToken;

    AdminQueueController(QueueMonitor monitor, Environment environment, QueueSettings settings) {
        this.monitor = monitor;
        String token = settings.adminToken();
        this.localToken = environment.matchesProfiles("local") && token != null && !token.isBlank()
                ? token.getBytes(StandardCharsets.UTF_8) : null;
    }

    @GetMapping("/admin/queue")
    Mono<ResponseEntity<?>> read(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String auth) {
        if (localToken == null || auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)
                || !MessageDigest.isEqual(localToken, auth.substring(7).getBytes(StandardCharsets.UTF_8))) {
            return Mono.just(ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .header(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                    .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                    .body(new QueueProblemHandler.Problem("about:blank", "Unauthorized", 401, "ADMIN_AUTH_REQUIRED")));
        }
        return internalRead();
    }

    @GetMapping(CrowdBoundary.INTERNAL + "/monitor")
    Mono<ResponseEntity<?>> internalRead() {
        return monitor.read().map(ResponseEntity::ok);
    }
}
