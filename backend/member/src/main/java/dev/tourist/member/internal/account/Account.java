package dev.tourist.member.internal.account;

import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

public record Account(UUID id, String email, String passwordHash, String displayName, Kind kind, Instant createdAt) {

    public enum Kind {
        REGULAR,
        TRIAL;

        String value() {
            return name().toLowerCase(Locale.ROOT);
        }
    }
}
