package dev.tourist.shared.internal.auth;

import java.text.ParseException;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import java.util.regex.Pattern;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.ECDSAVerifier;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.util.Base64URL;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.shared.api.auth.AccessTokenVerifier;
import dev.tourist.shared.api.auth.InvalidAccessTokenException;
import dev.tourist.shared.api.auth.JwksSource;
import dev.tourist.shared.api.auth.VerifiedAccess;
import dev.tourist.shared.api.auth.VerifierSettings;

import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.ALGORITHM;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.AUDIENCE;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.EXPIRED;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.ISSUER;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.MALFORMED;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.NOT_YET_VALID;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.SIGNATURE;
import static dev.tourist.shared.api.auth.InvalidAccessTokenException.Reason.UNKNOWN_KEY;

public class Es256AccessTokenVerifier implements AccessTokenVerifier {

    private static final Pattern COMPACT = Pattern.compile("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*");

    private final VerifierSettings settings;
    private final JwksSource keys;
    private final Clock clock;

    public Es256AccessTokenVerifier(VerifierSettings settings, JwksSource keys, Clock clock) {
        this.settings = settings;
        this.keys = keys;
        this.clock = clock;
    }

    @Override
    public VerifiedAccess verify(String token) {
        var jwt = parse(token);
        verifySignature(jwt);
        try {
            return verifyClaims(jwt.getJWTClaimsSet());
        } catch (ParseException | IllegalArgumentException error) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
    }

    private static SignedJWT parse(String token) {
        if (token == null || !COMPACT.matcher(token).matches()) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
        try {
            String headerPart = token.substring(0, token.indexOf('.'));
            var header = JSONObjectUtils.parse(Base64URL.from(headerPart).decodeToString());
            String algorithm = JSONObjectUtils.getString(header, "alg");
            if (algorithm == null) {
                throw new InvalidAccessTokenException(MALFORMED);
            }
            if (!JWSAlgorithm.ES256.getName().equals(algorithm)) {
                throw new InvalidAccessTokenException(ALGORITHM);
            }
            if (token.endsWith(".")) {
                throw new InvalidAccessTokenException(MALFORMED);
            }
            return SignedJWT.parse(token);
        } catch (ParseException | IllegalArgumentException error) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
    }

    private void verifySignature(SignedJWT jwt) {
        String kid = jwt.getHeader().getKeyID();
        if (kid == null || kid.isBlank()) {
            throw new InvalidAccessTokenException(UNKNOWN_KEY);
        }
        var key = keys.find(kid).orElseThrow(() -> new InvalidAccessTokenException(UNKNOWN_KEY));
        if (!(key instanceof ECKey ec) || !Curve.P_256.equals(ec.getCurve()) || ec.isPrivate()
                || (ec.getKeyUse() != null && !KeyUse.SIGNATURE.equals(ec.getKeyUse()))
                || (ec.getAlgorithm() != null && !JWSAlgorithm.ES256.equals(ec.getAlgorithm()))) {
            throw new InvalidAccessTokenException(UNKNOWN_KEY);
        }
        if (jwt.getSignature().decode().length != 64) {
            throw new InvalidAccessTokenException(SIGNATURE);
        }
        try {
            if (!jwt.verify(new ECDSAVerifier(ec))) {
                throw new InvalidAccessTokenException(SIGNATURE);
            }
        } catch (JOSEException error) {
            throw new InvalidAccessTokenException(SIGNATURE);
        }
    }

    private VerifiedAccess verifyClaims(JWTClaimsSet claims) {
        if (!settings.issuer().equals(claims.getIssuer())) {
            throw new InvalidAccessTokenException(ISSUER);
        }
        if (!claims.getAudience().contains(settings.audience())) {
            throw new InvalidAccessTokenException(AUDIENCE);
        }
        var expiration = claims.getExpirationTime();
        String rawSubject = claims.getSubject();
        String tokenId = claims.getJWTID();
        if (expiration == null || rawSubject == null || tokenId == null || tokenId.isBlank()) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
        Instant expiresAt = expiration.toInstant();
        Instant now = clock.instant();
        var notBefore = claims.getNotBeforeTime();
        if (now.minus(settings.clockSkew()).isAfter(expiresAt)) {
            throw new InvalidAccessTokenException(EXPIRED);
        }
        if (notBefore != null && now.plus(settings.clockSkew()).isBefore(notBefore.toInstant())) {
            throw new InvalidAccessTokenException(NOT_YET_VALID);
        }
        var subject = UUID.fromString(rawSubject);
        if (!subject.toString().equalsIgnoreCase(rawSubject)) {
            throw new InvalidAccessTokenException(MALFORMED);
        }
        return new VerifiedAccess(subject, tokenId, expiresAt);
    }
}
