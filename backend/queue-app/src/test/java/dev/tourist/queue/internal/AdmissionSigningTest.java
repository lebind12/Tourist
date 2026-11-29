package dev.tourist.queue.internal;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.security.interfaces.ECPrivateKey;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.queue.QueueTestKeys;
import dev.tourist.shared.api.auth.AdmissionPassVerifier;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.internal.auth.StaticJwksSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;

import static com.atlassian.oai.validator.model.Request.Method.GET;
import static com.atlassian.oai.validator.model.Request.Method.POST;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AdmissionSigningTest extends QueueRedisTest {

    @Autowired ReactiveStringRedisTemplate redis;
    @Autowired Clock clock;

    @Test
    void admissionHasTransportClaimsAndPublicKeyIsAvailable() throws Exception {
        var keys = request(GET, "/holiday/.well-known/jwks.json");
        assertEquals(200, keys.statusCode(), keys.body());
        var jwks = JWKSet.parse(keys.body());
        assertFalse(jwks.getKeys().isEmpty());
        assertFalse(jwks.getKeys().stream().anyMatch(key -> key.isPrivate()));

        var ticket = JSON.readTree(request(POST, TICKETS).body());
        String sequence = ticket.get("sequence").asString();
        redis.opsForValue().set(QueueStore.key("demo", "pointer"), sequence).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), sequence, clock.millis() + 10000)
                .block(Duration.ofSeconds(2));
        var response = request(POST, TICKETS + "/" + ticket.get("id").asString() + "/admission");
        assertEquals(200, response.statusCode(), response.body());
        var body = JSON.readTree(response.body());
        var jwt = SignedJWT.parse(body.get("token").asString());
        var claims = jwt.getJWTClaimsSet();
        assertEquals(JWSAlgorithm.ES256, jwt.getHeader().getAlgorithm());
        assertNotNull(jwks.getKeyByKeyId(jwt.getHeader().getKeyID()));
        assertEquals(java.util.List.of("transport"), claims.getAudience());
        assertEquals("demo", claims.getStringClaim("eventId"));
        assertEquals(Long.parseLong(sequence), claims.getLongClaim("sequence"));
        assertNotNull(claims.getJWTID());
        assertEquals(600, Duration.between(claims.getIssueTime().toInstant(), claims.getExpirationTime().toInstant()).toSeconds());
        assertEquals(Instant.parse(body.get("expiresAt").asString()), claims.getExpirationTime().toInstant());
    }

    @Test
    void transportVerifierRejectsExpiredOtherAudienceOtherEventAndForgedAdmission() throws Exception {
        var keys = new StaticJwksSource(JWKSet.parse(request(GET, "/holiday/.well-known/jwks.json").body()));
        var path = "/holiday/events/demo/queue-tickets";
        var ticket = JSON.readTree(request(POST, path).body());
        String sequence = ticket.get("sequence").asString();
        redis.opsForValue().set(QueueStore.key("demo", "pointer"), sequence).block(Duration.ofSeconds(2));
        redis.opsForZSet().add(QueueStore.key("demo", "pending"), sequence, clock.millis() + 10000)
                .block(Duration.ofSeconds(2));
        var admission = request(POST, path + "/" + ticket.get("id").asString() + "/admission");
        assertEquals(200, admission.statusCode(), admission.body());
        String token = JSON.readTree(admission.body()).get("token").asString();
        var jwt = SignedJWT.parse(token);
        var verifier = new AdmissionPassVerifier(keys, clock);
        assertEquals(Long.parseLong(sequence), verifier.verify(token, "demo").sequence());

        assertThrows(InvalidAccessTokenException.class, () -> verifier.verify(token, "future"));
        var atExpiry = Clock.fixed(jwt.getJWTClaimsSet().getExpirationTime().toInstant(), ZoneOffset.UTC);
        assertEquals(InvalidAccessTokenException.Reason.EXPIRED, assertThrows(InvalidAccessTokenException.class,
                () -> new AdmissionPassVerifier(keys, atExpiry).verify(token, "demo")).reason());

        var otherAudience = new SignedJWT(jwt.getHeader(),
                new JWTClaimsSet.Builder(jwt.getJWTClaimsSet()).audience("lodging").build());
        otherAudience.sign(new ECDSASigner((ECPrivateKey) QueueTestKeys.keyPair().getPrivate()));
        assertEquals(InvalidAccessTokenException.Reason.AUDIENCE, assertThrows(InvalidAccessTokenException.class,
                () -> verifier.verify(otherAudience.serialize(), "demo")).reason());

        var forged = new SignedJWT(jwt.getHeader(), jwt.getJWTClaimsSet());
        forged.sign(new ECDSASigner((ECPrivateKey) QueueTestKeys.generate().getPrivate()));
        assertEquals(InvalidAccessTokenException.Reason.SIGNATURE, assertThrows(InvalidAccessTokenException.class,
                () -> verifier.verify(forged.serialize(), "demo")).reason());
    }
}
