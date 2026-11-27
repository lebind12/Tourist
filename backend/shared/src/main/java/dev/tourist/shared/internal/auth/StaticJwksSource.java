package dev.tourist.shared.internal.auth;

import java.util.Optional;

import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import dev.tourist.shared.api.auth.JwksSource;

public class StaticJwksSource implements JwksSource {

    private final JWKSet keys;

    public StaticJwksSource(JWKSet keys) {
        this.keys = keys;
    }

    @Override
    public Optional<JWK> find(String kid) {
        return Optional.ofNullable(keys.getKeyByKeyId(kid));
    }
}
