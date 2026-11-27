package dev.tourist.shared.api.auth;

import java.time.Duration;
import java.util.Objects;

public record VerifierSettings(String issuer, String audience, Duration clockSkew) {

    public VerifierSettings(String audience) {
        this(AccessTokenClaims.ISSUER, audience);
        if (!AccessTokenClaims.AUDIENCES.contains(audience)) {
            throw new IllegalArgumentException("Unsupported Tourist audience");
        }
    }

    public VerifierSettings(String issuer, String audience) {
        this(issuer, audience, Duration.ofSeconds(30));
    }

    public VerifierSettings {
        if (Objects.requireNonNull(issuer).isBlank() || Objects.requireNonNull(audience).isBlank()) {
            throw new IllegalArgumentException("Issuer and audience must be configured");
        }
        if (Objects.requireNonNull(clockSkew).isNegative()) {
            throw new IllegalArgumentException("Clock skew cannot be negative");
        }
    }
}
