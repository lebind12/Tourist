package dev.tourist.member.internal.token;

import java.io.IOException;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;

import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
public class SigningKeys {

    private final JWKSet jwks;

    public SigningKeys(TokenSigner current, Environment environment) {
        var retired = Binder.get(environment)
                .bind("tourist.auth.signing.retired-public-keys", Bindable.listOf(RetiredKey.class))
                .orElse(List.of());
        var keys = new ArrayList<JWK>();
        keys.add(current.currentPublicJwk().toPublicJWK());
        var ids = new HashSet<String>();
        ids.add(current.currentKeyId());

        for (var entry : retired) {
            if (entry.keyId() == null || entry.keyId().isBlank()
                    || entry.publicKeyPath() == null || entry.publicKeyPath().isBlank()) {
                throw new IllegalStateException("Each retired public key needs a key-id and public-key-path");
            }
            if (!ids.add(entry.keyId())) {
                throw new IllegalStateException("Duplicate signing key id: " + entry.keyId());
            }
            keys.add(loadPublicKey(entry));
        }
        this.jwks = new JWKSet(keys);
    }

    public JWKSet publicJwkSet() {
        return jwks;
    }

    private static ECKey loadPublicKey(RetiredKey entry) {
        var path = Path.of(entry.publicKeyPath());
        try {
            var key = (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(
                    new X509EncodedKeySpec(PemKeys.read(path, "PUBLIC KEY")));
            if (!Curve.P_256.equals(Curve.forECParameterSpec(key.getParams()))) {
                throw new GeneralSecurityException();
            }
            return PemKeys.publicJwk(key, entry.keyId());
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            throw new IllegalStateException("Could not load retired P-256 public key at " + path
                    + " (PUBLIC KEY PEM, named P-256 curve required)");
        }
    }

    record RetiredKey(String keyId, String publicKeyPath) {
    }
}
