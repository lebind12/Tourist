package dev.tourist.queue.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.text.ParseException;
import java.time.Clock;
import java.time.Duration;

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
        try {
            var verified = verifier.verify(bearer);
            String role = SignedJWT.parse(bearer).getJWTClaimsSet().getStringClaim("role");
            return clock.instant().isBefore(verified.expiresAt()) && ("DEMO".equals(role) || "OWNER".equals(role));
        } catch (InvalidAccessTokenException | ParseException rejected) {
            return false;
        }
    }
}
