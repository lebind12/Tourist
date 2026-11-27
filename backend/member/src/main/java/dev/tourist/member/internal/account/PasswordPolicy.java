package dev.tourist.member.internal.account;

import java.nio.charset.StandardCharsets;

final class PasswordPolicy {

    private static final int BCRYPT_MAX_BYTES = 72;

    private PasswordPolicy() {
    }

    static void validate(String password) {
        if (!fitsBcrypt(password)) {
            throw new ValidationFailedException("Password must be at most 72 UTF-8 bytes");
        }
        int characters = password.codePointCount(0, password.length());
        if (characters < 8 || characters > 64) {
            throw new ValidationFailedException("Password must contain 8 to 64 characters");
        }
    }

    static boolean fitsBcrypt(String password) {
        return password != null && password.length() <= BCRYPT_MAX_BYTES
                && password.getBytes(StandardCharsets.UTF_8).length <= BCRYPT_MAX_BYTES;
    }
}
