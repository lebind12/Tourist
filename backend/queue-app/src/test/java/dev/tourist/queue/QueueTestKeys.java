package dev.tourist.queue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

import org.springframework.test.context.DynamicPropertyRegistry;

public final class QueueTestKeys {

    public static final String KEY_ID = "queue-test-1";
    private static final KeyPair KEY_PAIR = generate();
    private static final Path DIRECTORY = writeKeys();

    private QueueTestKeys() {
    }

    public static void register(DynamicPropertyRegistry registry) {
        registry.add("tourist.queue.signing.key-id", () -> KEY_ID);
        registry.add("tourist.queue.signing.private-key-path", () -> DIRECTORY.resolve("private.pem").toString());
        registry.add("tourist.queue.signing.public-key-path", () -> DIRECTORY.resolve("public.pem").toString());
    }

    public static KeyPair keyPair() {
        return KEY_PAIR;
    }

    public static KeyPair generate() {
        try {
            var generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            return generator.generateKeyPair();
        } catch (GeneralSecurityException error) {
            throw new AssertionError(error);
        }
    }

    private static Path writeKeys() {
        try {
            var directory = Files.createTempDirectory("tourist-queue-keys");
            directory.toFile().deleteOnExit();
            writePem(directory.resolve("private.pem"), "PRIVATE KEY", KEY_PAIR.getPrivate().getEncoded());
            writePem(directory.resolve("public.pem"), "PUBLIC KEY", KEY_PAIR.getPublic().getEncoded());
            return directory;
        } catch (IOException error) {
            throw new AssertionError(error);
        }
    }

    private static void writePem(Path path, String kind, byte[] key) throws IOException {
        Files.writeString(path, "-----BEGIN " + kind + "-----\n" + Base64.getEncoder().encodeToString(key)
                + "\n-----END " + kind + "-----\n");
        path.toFile().deleteOnExit();
    }
}
