package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;
import reactor.core.publisher.Mono;

@Component
final class CrowdBoundary implements WebFilter {

    static final String INTERNAL = "/internal/queue";
    private static final String ACTOR = "X-Tourist-Actor";
    private static final PathPattern INTERNAL_PATH = PathPatternParser.defaultInstance.parse(INTERNAL + "/**");

    private final byte[] token;
    private final boolean remote;

    CrowdBoundary(Environment environment) {
        String secret = environment.getProperty("tourist.queue.crowd-token",
                environment.getProperty("TOURIST_QUEUE_CROWD_TOKEN", ""));
        boolean local = environment.matchesProfiles("local");
        remote = environment.getProperty("tourist.queue.crowd-remote-enabled", Boolean.class,
                environment.getProperty("TOURIST_QUEUE_CROWD_REMOTE_ENABLED", Boolean.class, false));
        if (remote && secret.isBlank()) {
            throw new IllegalArgumentException("TOURIST_QUEUE_CROWD_TOKEN is required for remote crowd access");
        }
        token = (local || remote) && !secret.isBlank() ? secret.getBytes(StandardCharsets.UTF_8) : null;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        var request = exchange.getRequest();
        if (INTERNAL_PATH.matches(request.getPath().pathWithinApplication())) {
            var peer = request.getRemoteAddress();
            var credentials = request.getHeaders().get(HttpHeaders.AUTHORIZATION);
            String auth = credentials != null && credentials.size() == 1 ? credentials.getFirst() : null;
            boolean loopback = peer != null && peer.getAddress() != null && peer.getAddress().isLoopbackAddress();
            if (token == null || (!remote && !loopback) || !List.of("bot").equals(request.getHeaders().get(ACTOR))
                    || auth == null || !auth.regionMatches(true, 0, "Bearer ", 0, 7)
                    || !MessageDigest.isEqual(token, auth.substring(7).getBytes(StandardCharsets.UTF_8))) {
                exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
                return exchange.getResponse().setComplete();
            }
        } else if (request.getHeaders().getFirst(ACTOR) != null) {
            return chain.filter(exchange.mutate()
                    .request(request.mutate().headers(headers -> headers.remove(ACTOR)).build()).build());
        }
        return chain.filter(exchange);
    }
}
