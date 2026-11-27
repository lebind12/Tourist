package dev.tourist.shared.api.auth;

import java.util.Optional;

import com.nimbusds.jose.jwk.JWK;

public interface JwksSource {

    Optional<JWK> find(String kid);
}
