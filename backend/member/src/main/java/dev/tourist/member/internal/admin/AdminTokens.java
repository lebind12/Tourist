package dev.tourist.member.internal.admin;

import java.text.ParseException;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.UUID;

import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.member.internal.token.SigningKeys;
import dev.tourist.member.internal.token.TokenSigner;
import dev.tourist.shared.api.auth.AccessTokenClaims;
import dev.tourist.shared.api.auth.AdminAccess;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.api.auth.VerifierSettings;
import dev.tourist.shared.internal.auth.Es256AccessTokenVerifier;
import dev.tourist.shared.internal.auth.StaticJwksSource;
import org.springframework.stereotype.Component;

@Component
class AdminTokens implements AdminAccess {

    static final long LIFETIME_SECONDS = 900;

    private static final Pattern BEARER = Pattern.compile("^Bearer ([^,\\s]+)$", Pattern.CASE_INSENSITIVE);

    private final TokenSigner signer;
    private final Clock clock;
    private final Es256AccessTokenVerifier verifier;

    AdminTokens(TokenSigner signer, SigningKeys keys, Clock clock) {
        this.signer = signer;
        this.clock = clock;
        this.verifier = new Es256AccessTokenVerifier(
                new VerifierSettings(AccessTokenClaims.ISSUER, AccessTokenClaims.SUPPORT_ADMIN),
                new StaticJwksSource(keys.publicJwkSet()), clock);
    }

    String issue(UUID accountId, Role role, String displayName) {
        var now = clock.instant().truncatedTo(ChronoUnit.SECONDS);
        return signer.sign(new JWTClaimsSet.Builder()
                .issuer(AccessTokenClaims.ISSUER)
                .audience(AccessTokenClaims.SUPPORT_ADMIN)
                .subject(accountId.toString())
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(LIFETIME_SECONDS)))
                .jwtID(UUID.randomUUID().toString())
                .claim("role", role.name())
                .claim("display_name", displayName)
                .build());
    }

    @Override
    public Optional<Role> roleForAuthorization(String authorization) {
        var bearer = BEARER.matcher(authorization == null ? "" : authorization);
        return bearer.matches() ? Optional.ofNullable(role(bearer.group(1)))
                : Optional.empty();
    }

    private Role role(String token) {
        try {
            verifier.verify(token);
            String role = SignedJWT.parse(token).getJWTClaimsSet().getStringClaim("role");
            return role == null ? null : Role.valueOf(role);
        } catch (InvalidAccessTokenException | ParseException | IllegalArgumentException ignored) {
            return null;
        }
    }
}
