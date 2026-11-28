package dev.tourist.queue.internal;

import java.time.Instant;
import java.util.Date;
import java.util.UUID;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.springframework.stereotype.Component;

import static dev.tourist.shared.api.auth.AdmissionPassVerifier.AUDIENCE;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.EVENT_ID;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.ISSUER;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.LIFETIME;
import static dev.tourist.shared.api.auth.AdmissionPassVerifier.SEQUENCE;

@Component
final class AdmissionIssuer {

    private final AdmissionSigningKeys keys;
    private final JWSHeader header;

    AdmissionIssuer(AdmissionSigningKeys keys) {
        this.keys = keys;
        this.header = new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(keys.keyId).type(JOSEObjectType.JWT).build();
    }

    String issue(String eventId, QueueTicketCodec.Ticket ticket, Instant expiresAt) {
        String tokenId = UUID.randomUUID().toString();
        var claims = new JWTClaimsSet.Builder()
                .issuer(ISSUER).audience(AUDIENCE).subject(tokenId).jwtID(tokenId)
                .issueTime(Date.from(expiresAt.minus(LIFETIME))).expirationTime(Date.from(expiresAt))
                .claim(EVENT_ID, eventId).claim(SEQUENCE, ticket.sequence()).build();
        var jwt = new SignedJWT(header, claims);
        try {
            jwt.sign(keys.signer);
            return jwt.serialize();
        } catch (JOSEException error) {
            throw new IllegalStateException("Could not sign holiday admission", error);
        }
    }
}
