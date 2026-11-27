package dev.tourist.member.internal.token;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.List;
import java.util.UUID;

import com.nimbusds.jwt.JWTClaimsSet;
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
                .issuer("tourist-member")
                .audience(List.of("member", "lodging", "transport"))
                .subject(accountId.toString())
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(LIFETIME_SECONDS)))
                .jwtID(UUID.randomUUID().toString())
                .build();
        return new IssuedAccessToken(signer.sign(claims), LIFETIME_SECONDS);
    }

    public record IssuedAccessToken(String token, long expiresIn) {
    }
}
