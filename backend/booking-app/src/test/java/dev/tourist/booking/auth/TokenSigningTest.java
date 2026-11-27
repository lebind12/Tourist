package dev.tourist.booking.auth;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.ECDSAVerifier;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jwt.SignedJWT;
import dev.tourist.member.internal.token.AccessTokenIssuer;
import dev.tourist.member.internal.token.LocalEcKeySigner;
import dev.tourist.member.internal.token.SigningKeys;
import dev.tourist.member.internal.token.TokenSigner;
import dev.tourist.member.internal.web.JwksController;
import org.bouncycastle.asn1.pkcs.PrivateKeyInfo;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.crypto.ec.CustomNamedCurves;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static com.atlassian.oai.validator.mockmvc.OpenApiValidationMatchers.openApi;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(OutputCaptureExtension.class)
class TokenSigningTest {

    private static final Instant NOW = Instant.parse("2026-11-28T00:00:00Z");
    private static final String PREFIX = "tourist.auth.signing.";
    private static final String JWKS = "/member/.well-known/jwks.json";
    private static final String CONTRACT = Path.of(System.getProperty("tourist.contracts.dir", "../contracts"),
            "member-auth.yaml").toUri().toString();

    @TempDir
    Path keys;

    private ApplicationContextRunner context(Path privateKey) {
        return new ApplicationContextRunner()
                .withUserConfiguration(LocalEcKeySigner.class, SigningKeys.class, AccessTokenIssuer.class,
                        JwksController.class)
                .withBean(Clock.class, () -> Clock.fixed(NOW, ZoneOffset.UTC))
                .withPropertyValues(PREFIX + "private-key-path=" + privateKey, PREFIX + "key-id=active");
    }

    @Test
    void issuedTokenHasExpectedHeaderAndClaims() throws Exception {
        var pair = TestSigningKeys.generate();
        var privateKey = keys.resolve("active.pem");
        TestSigningKeys.writePrivateKey(privateKey, pair);

        context(privateKey).run(context -> {
            assertThat(context).hasNotFailed();
            var accountId = UUID.randomUUID();
            var issued = context.getBean(AccessTokenIssuer.class).issue(accountId);
            var jwt = SignedJWT.parse(issued.token());
            var claims = jwt.getJWTClaimsSet();

            assertThat(context.getBean(TokenSigner.class).currentKeyId()).isEqualTo("active");
            assertThat(jwt.verify(new ECDSAVerifier((ECPublicKey) pair.getPublic()))).isTrue();
            assertThat(jwt.getHeader().getAlgorithm()).isEqualTo(JWSAlgorithm.ES256);
            assertThat(jwt.getHeader().getKeyID()).isEqualTo("active");
            assertThat(jwt.getHeader().getType()).isEqualTo(JOSEObjectType.JWT);
            assertThat(jwt.getSignature().decode()).hasSize(64);
            assertThat(claims.getIssuer()).isEqualTo("tourist-member");
            assertThat(claims.getAudience()).isEqualTo(List.of("member", "lodging", "transport"));
            assertThat(claims.getSubject()).isEqualTo(accountId.toString());
            assertThat(claims.getIssueTime().toInstant()).isEqualTo(NOW);
            assertThat(claims.getExpirationTime().toInstant()).isEqualTo(NOW.plusSeconds(900));
            assertThat(UUID.fromString(claims.getJWTID())).isNotNull();
            assertThat(issued.expiresIn()).isEqualTo(900L);
            assertThat(issued.toString()).doesNotContain(issued.token());
        });
    }

    @Test
    void jwksExposesOnlyPublicParts() throws Exception {
        var privateKey = keys.resolve("active.pem");
        var pair = TestSigningKeys.generate();
        TestSigningKeys.writePrivateKey(privateKey, pair);
        var expected = new ECKey.Builder(Curve.P_256, (ECPublicKey) pair.getPublic()).build();

        context(privateKey).run(context -> {
            assertThat(context).hasNotFailed();
            MockMvcBuilders.standaloneSetup(context.getBean(JwksController.class)).build()
                    .perform(get(JWKS))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "max-age=300, public"))
                    .andExpect(jsonPath("$..d").isEmpty())
                    .andExpect(jsonPath("$.keys[0].kid").value("active"))
                    .andExpect(jsonPath("$.keys[0].x").value(expected.getX().toString()))
                    .andExpect(jsonPath("$.keys[0].y").value(expected.getY().toString()))
                    .andExpect(openApi().isValid(CONTRACT));
        });
    }

    @Test
    void jwksIncludesRetiredKeys() throws Exception {
        var privateKey = keys.resolve("active.pem");
        var retiredPublicKey = keys.resolve("retired.pub.pem");
        TestSigningKeys.writePrivateKey(privateKey, TestSigningKeys.generate());
        TestSigningKeys.writePublicKey(retiredPublicKey, TestSigningKeys.generate());

        context(privateKey)
                .withPropertyValues(PREFIX + "retired-public-keys[0].key-id=retired",
                        PREFIX + "retired-public-keys[0].public-key-path=" + retiredPublicKey)
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    var keySet = context.getBean(SigningKeys.class).publicJwkSet();
                    assertThat(keySet.getKeys()).hasSize(2);
                    assertThat(keySet.getKeyByKeyId("active").isPrivate()).isFalse();
                    assertThat(keySet.getKeyByKeyId("retired").isPrivate()).isFalse();
                });
    }

    @Test
    void privateKeyFileMissingFailsStartup() {
        var missing = keys.resolve("missing.pem");

        context(missing).run(context -> {
            assertThat(context).hasFailed();
            var failure = NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure());
            assertThat(failure).hasMessageContaining(missing.toString()).hasNoCause();
        });
    }

    @Test
    void malformedPrivateKeyContentDoesNotLeak(CapturedOutput output) throws Exception {
        var malformed = keys.resolve("malformed.pem");
        String contents = "-----BEGIN PRIVATE KEY-----\nmalformed-test-fixture\n-----END PRIVATE KEY-----\n";
        Files.writeString(malformed, contents);

        context(malformed).run(context -> {
            assertThat(context).hasFailed();
            assertThat(context.getStartupFailure()).hasStackTraceContaining(malformed.toString())
                    .hasStackTraceContaining("Could not load P-256 private key")
                    .hasMessageNotContaining("malformed-test-fixture");
            assertThat(NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure())).hasNoCause();
        });
        assertThat(output.getAll()).doesNotContain("malformed-test-fixture");
    }

    @Test
    void rejectsP384Key() throws Exception {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp384r1"));
        var file = keys.resolve("p384.pem");
        TestSigningKeys.writePrivateKey(file, generator.generateKeyPair());
        assertPrivateKeyRejected(file);
    }

    @Test
    void rejectsRsaKey() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        var file = keys.resolve("rsa.pem");
        TestSigningKeys.writePrivateKey(file, generator.generateKeyPair());
        assertPrivateKeyRejected(file);
    }

    @Test
    void rejectsExplicitCurveParameters() throws Exception {
        var named = PrivateKeyInfo.getInstance(TestSigningKeys.generate().getPrivate().getEncoded());
        var explicit = new AlgorithmIdentifier(named.getPrivateKeyAlgorithm().getAlgorithm(),
                CustomNamedCurves.getByName("secp256r1"));
        var file = keys.resolve("explicit.pem");
        var key = new PrivateKeyInfo(explicit, named.parsePrivateKey());
        TestSigningKeys.writePem(file, "PRIVATE KEY", key.getEncoded());
        assertPrivateKeyRejected(file);
    }

    @Test
    void rejectsRetiredPrivatePem() throws Exception {
        var file = keys.resolve("active.pem");
        TestSigningKeys.writePrivateKey(file, TestSigningKeys.generate());
        context(file).withPropertyValues(PREFIX + "retired-public-keys[0].key-id=retired",
                PREFIX + "retired-public-keys[0].public-key-path=" + file)
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure()))
                            .hasMessageContaining("Could not load retired P-256 public key")
                            .hasMessageContaining("PUBLIC KEY PEM, named P-256 curve required").hasNoCause();
                });
    }

    @Test
    void rejectsDuplicateKid() throws Exception {
        var file = keys.resolve("active.pem");
        TestSigningKeys.writePrivateKey(file, TestSigningKeys.generate());
        context(file).withPropertyValues(PREFIX + "retired-public-keys[0].key-id=active",
                PREFIX + "retired-public-keys[0].public-key-path=" + file)
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure()))
                            .hasMessage("Duplicate signing key id: active");
                });
    }

    @Test
    void rejectsBlankSigningConfiguration() {
        for (var name : List.of("private-key-path", "key-id")) {
            context(keys.resolve("unused.pem")).withPropertyValues(PREFIX + name + "=").run(context -> {
                assertThat(context).hasFailed();
                assertThat(NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure()))
                        .hasMessageContaining("Both signing private-key-path and key-id are required");
            });
        }
    }

    private void assertPrivateKeyRejected(Path file) {
        context(file).run(context -> {
            assertThat(context).hasFailed();
            assertThat(NestedExceptionUtils.getMostSpecificCause(context.getStartupFailure()))
                    .hasMessageContaining(file.toString())
                    .hasMessageContaining("PKCS#8 PEM, named P-256 curve required").hasNoCause();
        });
    }
}
