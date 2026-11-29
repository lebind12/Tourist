package dev.tourist.queue.internal;

import java.net.InetSocketAddress;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;

import static org.junit.jupiter.api.Assertions.assertEquals;

class CrowdBoundaryTest {
    private static final String TOKEN = "service-token";

    @Test
    void internalQueueRemainsClosedWithoutRemoteOptIn() {
        var environment = new MockEnvironment().withProperty("tourist.queue.crowd-token", TOKEN);
        assertEquals(HttpStatus.UNAUTHORIZED, internal(environment, "10.42.0.8", TOKEN, "bot"));
        environment.setActiveProfiles("local");
        assertEquals(HttpStatus.UNAUTHORIZED, internal(environment, "10.42.0.8", TOKEN, "bot"));
        assertEquals(HttpStatus.OK, internal(environment, "127.0.0.1", TOKEN, "bot"));
    }

    @Test
    void optedInRemoteCallerStillNeedsItsOwnCredentialAndBotHeader() {
        var environment = new MockEnvironment()
                .withProperty("tourist.queue.crowd-remote-enabled", "true")
                .withProperty("tourist.queue.crowd-token", TOKEN);
        assertEquals(HttpStatus.OK, internal(environment, "10.42.0.8", TOKEN, "bot"));
        assertEquals(HttpStatus.UNAUTHORIZED, internal(environment, "10.42.0.8", "wrong", "bot"));
        assertEquals(HttpStatus.UNAUTHORIZED, internal(environment, "10.42.0.8", TOKEN, "actual"));
    }

    private static HttpStatus internal(MockEnvironment environment, String address, String token, String actor) {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.get("/internal/queue/monitor")
                .remoteAddress(new InetSocketAddress(address, 12345))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("X-Tourist-Actor", actor)
                .build());
        new CrowdBoundary(environment).filter(exchange, request -> {
            request.getResponse().setStatusCode(HttpStatus.OK);
            return request.getResponse().setComplete();
        }).block(Duration.ofSeconds(1));
        return HttpStatus.valueOf(exchange.getResponse().getStatusCode().value());
    }
}
