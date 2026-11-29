package dev.tourist.lodging.api;

import java.util.Optional;
import java.util.UUID;

@FunctionalInterface
public interface ReviewAuthors {
    Optional<String> displayName(UUID accountId);
}
