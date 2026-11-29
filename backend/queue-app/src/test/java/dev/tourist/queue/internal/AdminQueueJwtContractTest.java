package dev.tourist.queue.internal;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Date;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;

@ActiveProfiles("production")
class AdminQueueJwtContractTest extends QueueRedisTest {
    private static final String PATH = "/admin/queue";
    private static final String ADMIN_AUDIENCE = "support-admin";
    private static final OpenApiInteractionValidator ADMIN = OpenApiInteractionValidator.createForSpecificationUrl(
            Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "admin.yaml").toUri().toString()).build();
    private static final ECKey KEY = key("booking-test");
    private static final ECKey OTHER_KEY = key("new-booking-key");
    private static final AtomicBoolean AVAILABLE = new AtomicBoolean(true);
    private static final HttpServer BOOKING = bookingJwks();

    @DynamicPropertySource
    static void adminProperties(DynamicPropertyRegistry registry) {
        registry.add("tourist.queue.admin-jwks-url",
                () -> "http://127.0.0.1:" + BOOKING.getAddress().getPort() + "/member/.well-known/jwks.json");
        registry.add("tourist.queue.admin-token", () -> "queue-monitor-test");
        registry.add("tourist.queue.monitor-event-id", () -> "monitor");
    }

    @AfterAll
    static void stopBooking() {
        BOOKING.stop(0);
    }

    @Test
    void verifiesBookingJwtClaimsAndDistinguishesKeyLookupFailure() throws Exception {
        Instant expiry = Instant.now().plusSeconds(120);
        var demo = token(KEY, KEY.getKeyID(), ADMIN_AUDIENCE, "DEMO", expiry);
        var owner = token(KEY, KEY.getKeyID(), ADMIN_AUDIENCE, "OWNER", expiry);
        var member = token(KEY, KEY.getKeyID(), "member", null, expiry);
        var invalidRole = token(KEY, KEY.getKeyID(), ADMIN_AUDIENCE, "MEMBER", expiry);
        var expired = token(KEY, KEY.getKeyID(), ADMIN_AUDIENCE, "OWNER", Instant.now().minusSeconds(60));
        var forged = token(OTHER_KEY, KEY.getKeyID(), ADMIN_AUDIENCE, "OWNER", expiry);
        var unknown = token(OTHER_KEY, OTHER_KEY.getKeyID(), ADMIN_AUDIENCE, "OWNER", expiry);

        assertAll(
                () -> read(demo, 200, null),
                () -> read(owner, 200, null),
                () -> read(member, 401, "ADMIN_AUTH_REQUIRED"),
                () -> read(invalidRole, 401, "ADMIN_AUTH_REQUIRED"),
                () -> read(expired, 401, "ADMIN_AUTH_REQUIRED"),
                () -> read(forged, 401, "ADMIN_AUTH_REQUIRED"),
                () -> read("queue-monitor-test", 401, "ADMIN_AUTH_REQUIRED"),
                () -> {
                    AVAILABLE.set(false);
                    try {
                        read(unknown, 503, "ADMIN_JWKS_UNAVAILABLE");
                        read(unknown, 503, "ADMIN_JWKS_UNAVAILABLE");
                        read(owner, 200, null);
                    } finally {
                        AVAILABLE.set(true);
                    }
                });
    }

    private void read(String bearer, int status, String code) throws Exception {
        var response = request(GET, PATH, Map.of("Authorization", "Bearer " + bearer));
        assertContract(ADMIN, GET, PATH, response, status);
        if (status == 200) assertEquals(2000, JSON.readTree(response.body()).get("pollAfterMs").asInt());
        else assertEquals(code, JSON.readTree(response.body()).get("code").asString());
    }

    private static ECKey key(String id) {
        try {
            return new ECKeyGenerator(Curve.P_256).keyID(id).generate();
        } catch (JOSEException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String token(ECKey key, String kid, String audience, String role, Instant expiry) throws Exception {
        var claims = new JWTClaimsSet.Builder().issuer("tourist-member").audience(audience)
                .subject(UUID.randomUUID().toString()).jwtID(UUID.randomUUID().toString())
                .issueTime(Date.from(expiry.minusSeconds(900))).expirationTime(Date.from(expiry)).claim("role", role).build();
        var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(kid).build(), claims);
        jwt.sign(new ECDSASigner(key));
        return jwt.serialize();
    }

    private static HttpServer bookingJwks() {
        try {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            var jwks = new JWKSet(KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
            server.createContext("/member/.well-known/jwks.json", exchange -> {
                try (exchange) {
                    if (!AVAILABLE.get()) {
                        exchange.sendResponseHeaders(503, -1);
                        return;
                    }
                    exchange.sendResponseHeaders(200, jwks.length);
                    exchange.getResponseBody().write(jwks);
                }
            });
            server.start();
            return server;
        } catch (IOException error) {
            throw new IllegalStateException(error);
        }
    }
}
