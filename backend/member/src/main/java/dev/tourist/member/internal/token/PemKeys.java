package dev.tourist.member.internal.token;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.interfaces.ECPublicKey;
import java.util.Base64;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.KeyUse;

final class PemKeys {

    private PemKeys() {
    }

    static ECKey publicJwk(ECPublicKey key, String id) {
        return new ECKey.Builder(Curve.P_256, key)
                .keyID(id).keyUse(KeyUse.SIGNATURE).algorithm(JWSAlgorithm.ES256).build();
    }

    static byte[] read(Path path, String label) throws IOException {
        String text = Files.readString(path).strip();
        String prefix = "-----BEGIN " + label + "-----";
        String suffix = "-----END " + label + "-----";
        if (!text.startsWith(prefix) || !text.endsWith(suffix)) {
            throw new IllegalArgumentException("Unexpected PEM format");
        }
        String payload = text.substring(prefix.length(), text.length() - suffix.length());
        return Base64.getDecoder().decode(payload.replaceAll("\\s", ""));
    }
}
