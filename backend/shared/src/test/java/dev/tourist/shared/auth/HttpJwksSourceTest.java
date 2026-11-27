package dev.tourist.shared.auth;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicInteger;

import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.sun.net.httpserver.HttpServer;
import dev.tourist.shared.internal.auth.HttpJwksSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpJwksSourceTest {

    private final AtomicInteger requests = new AtomicInteger();
    private final AdjustableClock clock = new AdjustableClock();
    private HttpServer server;
    private HttpJwksSource source;
    private volatile byte[] body;

    @BeforeEach
    void startServer() throws Exception {
        publish("active");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/jwks", exchange -> {
            requests.incrementAndGet();
            byte[] published = body;
            try (exchange) {
                exchange.sendResponseHeaders(200, published.length);
                exchange.getResponseBody().write(published);
            }
        });
        server.start();
        var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/jwks");
        source = new HttpJwksSource(uri, clock, Duration.ofMinutes(10), Duration.ofSeconds(60),
                HttpClient.newHttpClient());
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void refreshesAfterTenMinutes() throws Exception {
        assertEquals(1, requests.get());
        publish("rotated");
        clock.advance(Duration.ofMinutes(10).minusSeconds(1));
        assertTrue(source.find("active").isPresent());
        assertEquals(1, requests.get());

        clock.advance(Duration.ofSeconds(1));
        assertTrue(source.find("rotated").isPresent());
        assertEquals(2, requests.get());
    }

    @Test
    void rateLimitsUnknownKidsAcrossDifferentValues() {
        for (int i = 0; i < 100; i++) {
            assertTrue(source.find("missing-" + i).isEmpty());
        }
        assertEquals(2, requests.get());

        clock.advance(Duration.ofSeconds(61));
        assertTrue(source.find("missing-again").isEmpty());
        assertEquals(3, requests.get());
    }

    @Test
    void keepsTheLastKeysWhenServerStops() {
        stopServer();
        clock.advance(Duration.ofMinutes(10));
        assertTrue(source.find("active").isPresent());
    }

    @Test
    void keepsTheLastKeysWhenResponseIsInvalid() {
        body = "invalid JSON".getBytes(StandardCharsets.UTF_8);
        clock.advance(Duration.ofMinutes(10));
        assertTrue(source.find("active").isPresent());
        assertEquals(2, requests.get());
    }

    private void publish(String kid) throws Exception {
        var key = new ECKeyGenerator(Curve.P_256).keyID(kid).generate().toPublicJWK();
        body = new JWKSet(key).toString().getBytes(StandardCharsets.UTF_8);
    }

    private static final class AdjustableClock extends Clock {
        private Instant now = Instant.parse("2026-11-28T00:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
