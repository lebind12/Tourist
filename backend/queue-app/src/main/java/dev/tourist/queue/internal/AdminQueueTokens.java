package dev.tourist.queue.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.text.ParseException;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;

import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.shared.api.auth.AccessTokenClaims;
import dev.tourist.shared.api.auth.AccessTokenVerifier;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.api.auth.VerifierSettings;
import dev.tourist.shared.internal.auth.Es256AccessTokenVerifier;
import dev.tourist.shared.internal.auth.HttpJwksSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
final class AdminQueueTokens {
    private final AccessTokenVerifier verifier;
    private final Clock clock;

    AdminQueueTokens(@Value("${tourist.queue.admin-jwks-url}") URI jwksUrl, Clock clock) {
        this.clock = clock;
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        this.verifier = new Es256AccessTokenVerifier(
                new VerifierSettings(AccessTokenClaims.ISSUER, AccessTokenClaims.SUPPORT_ADMIN, Duration.ZERO),
                HttpJwksSource.withAvailabilityCheck(jwksUrl, clock, client), clock);
    }

    boolean allows(String bearer) {
        if (bearer == null || bearer.length() > 8192) return false;
        try {
            var verified = verifier.verify(bearer);
            var claims = JSONObjectUtils.parse(SignedJWT.parse(bearer).getPayload().toString());
            Object role = claims.get("role");
            Object issuedAt = claims.get("iat");
            Object expiresAt = claims.get("exp");
            if (!integer(issuedAt) || !integer(expiresAt)
                    || (claims.containsKey("nbf") && !integer(claims.get("nbf")))
                    || !verified.tokenId().equalsIgnoreCase(UUID.fromString(verified.tokenId()).toString())) {
                return false;
            }
            long issued = ((Number) issuedAt).longValue();
            long expires = ((Number) expiresAt).longValue();
            return clock.instant().isBefore(verified.expiresAt()) && issued <= clock.instant().getEpochSecond() + 30
                    && issued < expires && issued >= expires - 900 && ("DEMO".equals(role) || "OWNER".equals(role));
        } catch (InvalidAccessTokenException | ParseException | IllegalArgumentException rejected) {
            return false;
        }
    }

    private static boolean integer(Object claim) {
        return claim instanceof Integer || claim instanceof Long;
    }
}
