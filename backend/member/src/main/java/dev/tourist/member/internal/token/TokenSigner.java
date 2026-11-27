package dev.tourist.member.internal.token;

import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jwt.JWTClaimsSet;

public interface TokenSigner {

    String sign(JWTClaimsSet claims);

    String currentKeyId();

    ECKey currentPublicJwk();
}
