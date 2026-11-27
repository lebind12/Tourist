package dev.tourist.member.internal.token;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.bouncycastle.crypto.ec.CustomNamedCurves;
import org.bouncycastle.math.ec.FixedPointCombMultiplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class LocalEcKeySigner implements TokenSigner {

    private final String keyId;
    private final ECDSASigner signer;
    private final ECKey publicKey;

    public LocalEcKeySigner(@Value("${tourist.auth.signing.private-key-path:}") String privateKeyPath,
            @Value("${tourist.auth.signing.key-id:}") String keyId) {
        if (privateKeyPath.isBlank() || keyId.isBlank()) {
            throw new IllegalStateException("Both signing private-key-path and key-id are required");
        }
        this.keyId = keyId;
        var path = Path.of(privateKeyPath);
        try {
            var factory = KeyFactory.getInstance("EC");
            var privateKey = (ECPrivateKey) factory.generatePrivate(
                    new PKCS8EncodedKeySpec(readPem(path, "PRIVATE KEY")));
            var parameters = privateKey.getParams();
            var scalar = privateKey.getS();
            if (!Curve.P_256.equals(Curve.forECParameterSpec(parameters))
                    || scalar.signum() <= 0 || scalar.compareTo(parameters.getOrder()) >= 0) {
                throw new GeneralSecurityException();
            }

            var generator = CustomNamedCurves.getByName("secp256r1").getG();
            var point = new FixedPointCombMultiplier().multiply(generator, scalar).normalize();
            var coordinates = new java.security.spec.ECPoint(point.getAffineXCoord().toBigInteger(),
                    point.getAffineYCoord().toBigInteger());
            var derivedKey = (ECPublicKey) factory.generatePublic(new ECPublicKeySpec(coordinates, parameters));
            this.publicKey = publicJwk(derivedKey, keyId);
            this.signer = new ECDSASigner(privateKey);
        } catch (IOException | GeneralSecurityException | JOSEException | IllegalArgumentException error) {
            throw new IllegalStateException("Could not load P-256 private key at " + path);
        }
    }

    @Override
    public String sign(JWTClaimsSet claims) {
        var header = new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(keyId).type(JOSEObjectType.JWT).build();
        var token = new SignedJWT(header, claims);
        try {
            token.sign(signer);
            return token.serialize();
        } catch (JOSEException error) {
            throw new IllegalStateException("Could not sign access token");
        }
    }

    @Override
    public String currentKeyId() {
        return keyId;
    }

    ECKey currentPublicKey() {
        return publicKey;
    }

    static ECKey publicJwk(ECPublicKey key, String id) {
        return new ECKey.Builder(Curve.P_256, key)
                .keyID(id).keyUse(KeyUse.SIGNATURE).algorithm(JWSAlgorithm.ES256).build();
    }

    static byte[] readPem(Path path, String label) throws IOException {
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
