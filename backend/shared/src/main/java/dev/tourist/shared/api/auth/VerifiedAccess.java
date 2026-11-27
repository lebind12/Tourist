package dev.tourist.shared.api.auth;

import java.time.Instant;
import java.util.UUID;

public record VerifiedAccess(UUID subject, String tokenId, Instant expiresAt) {
}
