package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

@Component
final class CrowdBoundary implements WebFilter {

    static final String INTERNAL = "/internal/queue";
    private static final String ACTOR = "X-Tourist-Actor";

    private final byte[] token;
    private final boolean legacyLocalMonitor;

    CrowdBoundary(Environment environment, QueueSettings settings) {
        String secret = environment.getProperty("tourist.queue.crowd-token",
                environment.getProperty("TOURIST_QUEUE_CROWD_TOKEN", ""));
        boolean local = environment.matchesProfiles("local");
        token = local && !secret.isBlank() ? secret.getBytes(StandardCharsets.UTF_8) : null;
        legacyLocalMonitor = local && token == null && settings.adminToken() != null && !settings.adminToken().isBlank();
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        var request = exchange.getRequest();
        String path = request.getPath().pathWithinApplication().value();
        if (path.equals(INTERNAL) || path.startsWith(INTERNAL + "/")) {
            var peer = request.getRemoteAddress();
            String auth = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
            if (token == null || peer == null || peer.getAddress() == null || !peer.getAddress().isLoopbackAddress()
                    || !"bot".equals(request.getHeaders().getFirst(ACTOR))
                    || auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)
                    || !MessageDigest.isEqual(token, auth.substring(7).getBytes(StandardCharsets.UTF_8))) {
                exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
                return exchange.getResponse().setComplete();
            }
        } else if (!legacyLocalMonitor && request.getHeaders().getFirst(ACTOR) != null) {
            return chain.filter(exchange.mutate()
                    .request(request.mutate().headers(headers -> headers.remove(ACTOR)).build()).build());
        }
        return chain.filter(exchange);
    }
}
