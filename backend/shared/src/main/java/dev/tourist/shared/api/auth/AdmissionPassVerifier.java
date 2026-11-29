package dev.tourist.shared.api.auth;

import java.text.ParseException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

import com.nimbusds.jwt.SignedJWT;
import dev.tourist.shared.internal.auth.Es256AccessTokenVerifier;

import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.EXPIRED;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.MALFORMED;

public final class AdmissionPassVerifier {

    public static final String ISSUER = "tourist-queue";
    public static final String AUDIENCE = "transport";
    public static final String EVENT_ID = "eventId";
    public static final String SEQUENCE = "sequence";
    public static final Duration LIFETIME = Duration.ofMinutes(10);

    private final AccessTokenVerifier verifier;
    private final Clock clock;

    public AdmissionPassVerifier(JwksSource keys, Clock clock) {
        this.verifier = new Es256AccessTokenVerifier(new VerifierSettings(ISSUER, AUDIENCE, Duration.ZERO), keys, clock);
        this.clock = clock;
    }

    public VerifiedAdmission verify(String token, String expectedEventId) {
        var verified = verifier.verify(token);
        if (!clock.instant().isBefore(verified.expiresAt())) {
            throw new InvalidAccessTokenException(EXPIRED);
        }
        try {
            var claims = SignedJWT.parse(token).getJWTClaimsSet();
            String eventId = claims.getStringClaim(EVENT_ID);
            Long sequence = claims.getLongClaim(SEQUENCE);
            if (eventId == null || eventId.isBlank() || !eventId.equals(expectedEventId) || sequence == null || sequence < 1) {
                throw new InvalidAccessTokenException(MALFORMED);
            }
            return new VerifiedAdmission(eventId, sequence, verified.tokenId(), verified.expiresAt());
        } catch (ParseException error) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
    }

    public record VerifiedAdmission(String eventId, long sequence, String tokenId, Instant expiresAt) {
    }
}
