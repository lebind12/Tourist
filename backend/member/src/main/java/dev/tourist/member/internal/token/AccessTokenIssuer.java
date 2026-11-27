package dev.tourist.member.internal.token;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.UUID;

import com.nimbusds.jwt.JWTClaimsSet;
import dev.tourist.shared.api.auth.AccessTokenClaims;
import org.springframework.stereotype.Component;

@Component
public class AccessTokenIssuer {

    private static final long LIFETIME_SECONDS = 900;
    private final TokenSigner signer;
    private final Clock clock;

    public AccessTokenIssuer(TokenSigner signer, Clock clock) {
        this.signer = signer;
        this.clock = clock;
    }

    public IssuedAccessToken issue(UUID accountId) {
        var now = clock.instant().truncatedTo(ChronoUnit.SECONDS);
        var claims = new JWTClaimsSet.Builder()
                .issuer(AccessTokenClaims.ISSUER)
                .audience(AccessTokenClaims.AUDIENCES)
                .subject(accountId.toString())
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(LIFETIME_SECONDS)))
                .jwtID(UUID.randomUUID().toString())
                .build();
        return new IssuedAccessToken(signer.sign(claims), LIFETIME_SECONDS);
    }

    public record IssuedAccessToken(String token, long expiresIn) {
        @Override
        public String toString() {
            return "IssuedAccessToken[expiresIn=" + expiresIn + "]";
        }
    }
}
