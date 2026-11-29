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
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import java.util.concurrent.atomic.AtomicInteger;

import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.sun.net.httpserver.HttpServer;
import com.sun.net.httpserver.HttpHandler;
import dev.tourist.shared.internal.auth.HttpJwksSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpJwksSourceTest {

    private final AtomicInteger requests = new AtomicInteger();
    private final AdjustableClock clock = new AdjustableClock();
    private HttpServer server;
    private HttpJwksSource source;
    private volatile byte[] body;
    private volatile HttpHandler response;

    @BeforeEach
    void startServer() throws Exception {
        publish("active");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/jwks", exchange -> {
            requests.incrementAndGet();
            try (exchange) {
                if (response != null) {
                    response.handle(exchange);
                } else {
                    byte[] published = body;
                    exchange.sendResponseHeaders(200, published.length);
                    exchange.getResponseBody().write(published);
                }
            }
        });
        server.start();
        var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/jwks");
        source = new HttpJwksSource(uri, clock, Duration.ofMinutes(10), Duration.ofSeconds(60),
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build());
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void availabilityCheckRecoversAnUnknownKeyAfterAnOutage() throws Exception {
        var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/jwks");
        var required = HttpJwksSource.withAvailabilityCheck(uri, clock,
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build());
        assertEquals(1, requests.get());
        assertTrue(required.find("active").isPresent());

        response = exchange -> exchange.sendResponseHeaders(503, -1);
        assertThrows(HttpJwksSource.Unavailable.class, () -> required.find("rotated"));
        assertThrows(HttpJwksSource.Unavailable.class, () -> required.find("rotated"));
        assertTrue(required.find("active").isPresent());
        assertEquals(3, requests.get());

        response = null;
        publish("rotated");
        clock.advance(Duration.ofSeconds(4));
        assertThrows(HttpJwksSource.Unavailable.class, () -> required.find("rotated"));
        clock.advance(Duration.ofSeconds(1));
        assertTrue(required.find("rotated").isPresent());
        assertTrue(required.find("missing").isEmpty());
    }

    @Test
    void availabilityCheckAcceptsImmediateRotationAndUsesFreshKeysUntilCacheExpiry() throws Exception {
        var uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/jwks");
        var required = HttpJwksSource.withAvailabilityCheck(uri, clock,
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build());

        assertTrue(required.find("active").isPresent());
        publish("active", "rotated");
        assertTrue(required.find("rotated").isPresent());
        assertTrue(required.find("active").isPresent());
        assertTrue(required.find("missing").isEmpty());
        assertEquals(3, requests.get());

        response = exchange -> exchange.sendResponseHeaders(503, -1);
        clock.advance(Duration.ofSeconds(30));
        assertThrows(HttpJwksSource.Unavailable.class, () -> required.find("missing"));
        clock.advance(Duration.ofSeconds(569));
        assertTrue(required.find("active").isPresent());
        clock.advance(Duration.ofSeconds(1));
        assertThrows(HttpJwksSource.Unavailable.class, () -> required.find("active"));

        response = null;
        publish("rotated");
        clock.advance(Duration.ofSeconds(5));
        assertTrue(required.find("rotated").isPresent());
        assertTrue(required.find("active").isEmpty());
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

    @Test
    void knownKeyDoesNotWaitForThreeSecondRefresh() throws Exception {
        var started = new CountDownLatch(1);
        response = exchange -> {
            started.countDown();
            try {
                Thread.sleep(3000);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                return;
            }
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
        };
        clock.advance(Duration.ofMinutes(10));
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var refreshing = workers.submit(() -> source.find("active"));
            assertTrue(started.await(2, TimeUnit.SECONDS));
            long start = System.nanoTime();
            assertTrue(source.find("active").isPresent());
            var elapsed = Duration.ofNanos(System.nanoTime() - start);
            System.out.printf("Known key lookup during 3s refresh: %.3f ms%n", elapsed.toNanos() / 1_000_000.0);
            assertTrue(elapsed.compareTo(Duration.ofSeconds(1)) < 0, elapsed.toString());
            assertTrue(refreshing.get(5, TimeUnit.SECONDS).isPresent());
        }
    }

    @Test
    void fiftyConcurrentUnknownKidsCauseOneAdditionalRequest() throws Exception {
        var gate = new CyclicBarrier(50);
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var lookups = IntStream.range(0, 50).mapToObj(i -> workers.submit(() -> {
                gate.await(5, TimeUnit.SECONDS);
                return source.find("unknown-" + i);
            })).toList();
            for (var lookup : lookups) {
                assertTrue(lookup.get(5, TimeUnit.SECONDS).isEmpty());
            }
        }
        assertEquals(2, requests.get());
    }

    @Test
    void incompleteBodyTimesOutAndKeepsPreviousKeys() throws Exception {
        var release = new CountDownLatch(1);
        response = exchange -> {
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write('{');
            exchange.getResponseBody().flush();
            try {
                release.await(8, TimeUnit.SECONDS);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            }
        };
        clock.advance(Duration.ofMinutes(10));
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            long start = System.nanoTime();
            var lookup = workers.submit(() -> source.find("active"));
            try {
                assertTrue(lookup.get(7, TimeUnit.SECONDS).isPresent());
                var elapsed = Duration.ofNanos(System.nanoTime() - start);
                System.out.printf("Stalled body lookup: %.3f s%n", elapsed.toNanos() / 1_000_000_000.0);
                assertTrue(elapsed.compareTo(Duration.ofSeconds(4)) > 0, elapsed.toString());
            } finally {
                release.countDown();
            }
        }
        assertEquals(2, requests.get());
    }

    @Test
    void responseAt64KiBReplacesCachedKeys() throws Exception {
        publishPadded(64 * 1024);
        clock.advance(Duration.ofMinutes(10));
        assertTrue(source.find("rotated").isPresent());
        assertEquals(2, requests.get());
    }

    @Test
    void responseOver64KiBDoesNotReplaceCachedKeys() throws Exception {
        publishPadded(64 * 1024 + 1);
        clock.advance(Duration.ofMinutes(10));
        assertTrue(source.find("rotated").isEmpty());
        assertTrue(source.find("active").isPresent());
        assertEquals(2, requests.get());
    }

    private void publishPadded(int size) throws Exception {
        publish("rotated");
        body = (new String(body, StandardCharsets.UTF_8) + " ".repeat(size - body.length))
                .getBytes(StandardCharsets.UTF_8);
        assertEquals(size, body.length);
    }

    private void publish(String... kids) throws Exception {
        var keys = new ArrayList<JWK>();
        for (String kid : kids) {
            keys.add(new ECKeyGenerator(Curve.P_256).keyID(kid).generate().toPublicJWK());
        }
        body = new JWKSet(keys).toString().getBytes(StandardCharsets.UTF_8);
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
