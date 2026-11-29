package dev.tourist.queue.internal;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.crypto.ECDSAVerifier;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.KeyUse;
import org.springframework.stereotype.Component;

@Component
final class AdmissionSigningKeys {

    final String keyId;
    final ECDSASigner signer;
    final JWKSet publicKeys;

    AdmissionSigningKeys(QueueSettings settings) {
        var signing = settings.signing();
        if (signing == null || blank(signing.keyId()) || blank(signing.privateKeyPath()) || blank(signing.publicKeyPath())) {
            throw new IllegalStateException("Queue admission signing requires a key id and both PEM paths");
        }
        keyId = signing.keyId();
        var currentPublic = loadPublicKey(keyId, signing.publicKeyPath());
        try {
            var encoded = readPem(signing.privateKeyPath(), "PRIVATE KEY");
            var privateKey = (ECPrivateKey) KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(encoded));
            if (!Curve.P_256.equals(Curve.forECParameterSpec(privateKey.getParams()))) {
                throw new GeneralSecurityException();
            }
            signer = new ECDSASigner(privateKey);
            var probe = new JWSObject(new JWSHeader(JWSAlgorithm.ES256), new Payload("queue admission key pair"));
            probe.sign(signer);
            if (!probe.verify(new ECDSAVerifier(currentPublic))) {
                throw new GeneralSecurityException();
            }
        } catch (IOException | GeneralSecurityException | JOSEException | IllegalArgumentException error) {
            throw new IllegalStateException("Could not load matching P-256 private key at " + signing.privateKeyPath());
        }

        var publicList = new ArrayList<JWK>();
        var ids = new HashSet<String>();
        publicList.add(currentPublic);
        ids.add(keyId);
        for (var entry : signing.additionalPublicKeys()) {
            if (blank(entry.keyId()) || blank(entry.publicKeyPath()) || !ids.add(entry.keyId())) {
                throw new IllegalStateException("Each additional admission key requires a distinct key id and PEM path");
            }
            publicList.add(loadPublicKey(entry.keyId(), entry.publicKeyPath()));
        }
        publicKeys = new JWKSet(publicList);
    }

    private static ECKey loadPublicKey(String keyId, String path) {
        try {
            var encoded = readPem(path, "PUBLIC KEY");
            var key = (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(encoded));
            if (!Curve.P_256.equals(Curve.forECParameterSpec(key.getParams()))) {
                throw new GeneralSecurityException();
            }
            return new ECKey.Builder(Curve.P_256, key).keyID(keyId).keyUse(KeyUse.SIGNATURE)
                    .algorithm(JWSAlgorithm.ES256).build();
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            throw new IllegalStateException("Could not load P-256 public key at " + path);
        }
    }

    private static byte[] readPem(String path, String kind) throws IOException {
        String pem = Files.readString(Path.of(path)).strip();
        String begin = "-----BEGIN " + kind + "-----";
        String end = "-----END " + kind + "-----";
        if (!pem.startsWith(begin) || !pem.endsWith(end)) {
            throw new IllegalArgumentException("Unexpected PEM type");
        }
        return Base64.getDecoder().decode(pem.substring(begin.length(), pem.length() - end.length()).replaceAll("\\s", ""));
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
