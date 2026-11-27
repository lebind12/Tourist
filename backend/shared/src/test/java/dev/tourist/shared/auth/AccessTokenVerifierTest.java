package dev.tourist.shared.auth;

import java.net.InetSocketAddress;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jose.jwk.gen.OctetSequenceKeyGenerator;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.util.Base64URL;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import dev.tourist.shared.api.auth.AccessTokenClaims;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.api.auth.VerifiedAccess;
import dev.tourist.shared.api.auth.VerifierSettings;
import dev.tourist.shared.internal.auth.Es256AccessTokenVerifier;
import dev.tourist.shared.internal.auth.StaticJwksSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.*;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AccessTokenVerifierTest {

    private static final Instant NOW = Instant.parse("2026-11-28T00:00:00Z");
    private static final UUID SUBJECT = UUID.randomUUID();
    private static final String TOKEN_ID = UUID.randomUUID().toString();
    private ECKey key;
    private Es256AccessTokenVerifier verifier;

    @BeforeEach
    void setUp() throws Exception {
        key = new ECKeyGenerator(Curve.P_256).keyID("active").generate();
        verifier = new Es256AccessTokenVerifier(new VerifierSettings(AccessTokenClaims.MEMBER),
                new StaticJwksSource(new JWKSet(key.toPublicJWK())), Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void acceptsValidToken() throws Exception {
        String token = sign(header("active").build(), claims().build());
        assertEquals(new VerifiedAccess(SUBJECT, TOKEN_ID, NOW.plusSeconds(900)), verifier.verify(token));
    }

    @Test
    void rejectsMismatchedPayloadAndSignature() throws Exception {
        var original = sign(header("active").build(), claims().build()).split("\\.");
        var distinct = sign(header("active").build(), claims().subject(UUID.randomUUID().toString()).build()).split("\\.");
        rejects(SIGNATURE, String.join(".", original[0], distinct[1], original[2]));
    }

    @Test
    void rejectsUnsignedAlgorithm() throws Exception {
        String header = Base64URL.encode("{\"alg\":\"none\"}").toString();
        rejects(ALGORITHM, header + "." + Base64URL.encode(claims().build().toString()) + ".");
    }

    @Test
    void rejectsAnOtherwiseValidHs256Token() throws Exception {
        var secret = new OctetSequenceKeyGenerator(256).generate();
        var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.HS256).keyID("active").build(), claims().build());
        jwt.sign(new MACSigner(secret));
        rejects(ALGORITHM, jwt.serialize());
    }

    @Test
    void rejectsNonEs256BeforeKeyLookup() {
        var activeKeys = new StaticJwksSource(new JWKSet(key.toPublicJWK()));
        var lookups = new AtomicInteger();
        var guardedVerifier = new Es256AccessTokenVerifier(new VerifierSettings(AccessTokenClaims.MEMBER), kid -> {
            lookups.incrementAndGet();
            return activeKeys.find(kid);
        }, Clock.fixed(NOW, ZoneOffset.UTC));
        var payload = Base64URL.encode(claims().build().toString());
        var placeholder = Base64URL.encode(new byte[] {1, 2, 3});

        for (String algorithm : List.of("none", "HS256", "HS384", "RS256", "ES384", "PS256", "es256", "ES256 ")) {
            var header = Base64URL.encode("{\"alg\":\"" + algorithm + "\",\"kid\":\"active\"}");
            String token = header + "." + payload + "." + placeholder;
            var failure = assertThrows(InvalidAccessTokenException.class, () -> guardedVerifier.verify(token), algorithm);
            assertEquals(ALGORITHM, failure.reason(), algorithm);
        }
        assertEquals(0, lookups.get());
    }

    @Test
    void rejectsAnUnconfiguredTouristAudience() {
        assertThrows(IllegalArgumentException.class, () -> new VerifierSettings("unknown"));
    }

    @Test
    void rejectsUnknownKid() throws Exception {
        rejects(UNKNOWN_KEY, sign(header("missing").build(), claims().build()));
    }

    @Test
    void neverFetchesFromTheTokenHeader() throws Exception {
        var requests = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/unused", exchange -> {
            requests.incrementAndGet();
            exchange.sendResponseHeaders(404, -1);
            exchange.close();
        });
        server.start();
        try {
            var url = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/unused");
            rejects(UNKNOWN_KEY, sign(header("missing").jwkURL(url).build(), claims().build()));
            assertEquals(SUBJECT, verifier.verify(sign(header("active").jwkURL(url).build(), claims().build())).subject());
            assertEquals(0, requests.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void rejectsWrongIssuer() throws Exception {
        rejects(ISSUER, sign(header("active").build(), claims().issuer("other").build()));
    }

    @Test
    void rejectsWrongAudience() throws Exception {
        rejects(AUDIENCE, sign(header("active").build(), claims().audience("transport").build()));
    }

    @Test
    void appliesThirtySecondsOfExpirySkew() throws Exception {
        rejects(EXPIRED, sign(header("active").build(), claims().expirationTime(Date.from(NOW.minusSeconds(31))).build()));
        assertEquals(SUBJECT, verifier.verify(sign(header("active").build(),
                claims().expirationTime(Date.from(NOW.minusSeconds(29))).build())).subject());
    }

    @Test
    void appliesTheSameSkewToNotBefore() throws Exception {
        String future = sign(header("active").build(), claims().notBeforeTime(Date.from(NOW.plusSeconds(31))).build());
        rejects(NOT_YET_VALID, future);
        assertEquals(SUBJECT, verifier.verify(sign(header("active").build(),
                claims().notBeforeTime(Date.from(NOW.plusSeconds(29))).build())).subject());
    }

    @Test
    void malformedInputDoesNotAppearInFailure() {
        rejects(MALFORMED, "not-a-compact-jwt");
    }

    @Test
    void rejectsEncryptionUseAsUnknownKey() throws Exception {
        useKey(new ECKey.Builder(key.toPublicJWK()).keyUse(KeyUse.ENCRYPTION).build());
        rejects(UNKNOWN_KEY, sign(header("active").build(), claims().build()));
    }

    @Test
    void rejectsMismatchedJwkAlgorithmAsUnknownKey() throws Exception {
        useKey(new ECKey.Builder(key.toPublicJWK()).algorithm(JWSAlgorithm.ES384).build());
        rejects(UNKNOWN_KEY, sign(header("active").build(), claims().build()));
    }

    @Test
    void rejectsRsaAsUnknownKey() throws Exception {
        useKey(new RSAKeyGenerator(2048).keyID("active").generate().toPublicJWK());
        rejects(UNKNOWN_KEY, sign(header("active").build(), claims().build()));
    }

    @Test
    void embeddedJwkDoesNotChangeInvalidSignatureResult() throws Exception {
        var unrelated = new ECKeyGenerator(Curve.P_256).generate().toPublicJWK();
        var signed = sign(header("active").jwk(unrelated).build(), claims().build()).split("\\.");
        rejects(SIGNATURE, String.join(".", signed[0], signed[1], Base64URL.encode(new byte[64]).toString()));
    }

    @Test
    void rejectsUnknownCriticalHeader() throws Exception {
        var extension = header("active").criticalParams(Set.of("test-extension")).customParam("test-extension", true);
        rejects(SIGNATURE, sign(extension.build(), claims().build()));
    }

    @Test
    void acceptsSingleStringAudience() throws Exception {
        var payload = claims().build().toJSONObject();
        payload.put("aud", "member");
        var jwt = new JWSObject(header("active").build(), new Payload(payload));
        jwt.sign(new ECDSASigner(key));
        assertEquals(SUBJECT, verifier.verify(jwt.serialize()).subject());
    }

    @Test
    void rejectsMissingExpiration() throws Exception {
        rejects(MALFORMED, sign(header("active").build(), claims().expirationTime(null).build()));
    }

    @Test
    void rejectsWrongEs256SignatureLength() throws Exception {
        var signed = sign(header("active").build(), claims().build()).split("\\.");
        rejects(SIGNATURE, String.join(".", signed[0], signed[1], Base64URL.encode(new byte[63]).toString()));
    }

    private void useKey(JWK candidate) {
        verifier = new Es256AccessTokenVerifier(new VerifierSettings("tourist-member", "member"),
                new StaticJwksSource(new JWKSet(candidate)), Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private JWTClaimsSet.Builder claims() {
        return new JWTClaimsSet.Builder().subject(SUBJECT.toString()).jwtID(TOKEN_ID)
                .issuer("tourist-member").audience(List.of("member", "lodging", "transport"))
                .issueTime(Date.from(NOW)).expirationTime(Date.from(NOW.plusSeconds(900)));
    }

    private static JWSHeader.Builder header(String kid) {
        return new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(kid);
    }

    private String sign(JWSHeader header, JWTClaimsSet claims) throws Exception {
        var jwt = new SignedJWT(header, claims);
        jwt.sign(new ECDSASigner(key));
        return jwt.serialize();
    }

    private void rejects(InvalidAccessTokenException.Reason reason, String token) {
        var failure = assertThrows(InvalidAccessTokenException.class, () -> verifier.verify(token));
        assertEquals(reason, failure.reason());
        assertFalse(failure.getMessage().contains(token));
    }
}
