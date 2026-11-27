package dev.tourist.member.internal.token;

import java.io.IOException;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.PKCS8EncodedKeySpec;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x9.X9ObjectIdentifiers;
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
            var encoded = PemKeys.read(path, "PRIVATE KEY");
            var info = PrivateKeyInfo.getInstance(encoded);
            if (!X9ObjectIdentifiers.prime256v1.equals(info.getPrivateKeyAlgorithm().getParameters())) {
                throw new GeneralSecurityException();
            }
            var privateKey = (ECPrivateKey) factory.generatePrivate(
                    new PKCS8EncodedKeySpec(encoded));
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
            this.publicKey = PemKeys.publicJwk(derivedKey, keyId);
            this.signer = new ECDSASigner(privateKey);
        } catch (IOException | GeneralSecurityException | JOSEException | IllegalArgumentException error) {
            throw new IllegalStateException("Could not load P-256 private key at " + path
                    + " (PKCS#8 PEM, named P-256 curve required)");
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

    @Override
    public ECKey currentPublicJwk() {
        return publicKey;
    }
}
