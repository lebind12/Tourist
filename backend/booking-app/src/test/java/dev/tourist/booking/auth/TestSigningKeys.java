package dev.tourist.booking.auth;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

public final class TestSigningKeys {

    private TestSigningKeys() {
    }

    static KeyPair generate() throws GeneralSecurityException {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        return generator.generateKeyPair();
    }

    public static Path temporaryPrivateKey() {
        try {
            Path file = Files.createTempFile("tourist-test-signing-", ".pem");
            file.toFile().deleteOnExit();
            writePrivateKey(file, generate());
            return file;
        } catch (IOException | GeneralSecurityException error) {
            throw new IllegalStateException("Could not create test signing key", error);
        }
    }

    static void writePrivateKey(Path file, KeyPair pair) throws IOException {
        writePem(file, "PRIVATE KEY", pair.getPrivate().getEncoded());
    }

    static void writePublicKey(Path file, KeyPair pair) throws IOException {
        writePem(file, "PUBLIC KEY", pair.getPublic().getEncoded());
    }

    private static void writePem(Path file, String label, byte[] bytes) throws IOException {
        String encoded = Base64.getMimeEncoder(64, new byte[] {'\n'}).encodeToString(bytes);
        Files.writeString(file, "-----BEGIN " + label + "-----\n" + encoded + "\n-----END " + label + "-----\n");
    }
}
