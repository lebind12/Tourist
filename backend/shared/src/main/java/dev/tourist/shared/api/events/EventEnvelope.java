package dev.tourist.shared.api.events;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

import tools.jackson.databind.JsonNode;

public record EventEnvelope(UUID eventId, String type, String aggregateId, UUID accountId, Instant occurredAt,
                            int schemaVersion, JsonNode payload) {
    public EventEnvelope {
        Objects.requireNonNull(eventId);
        Objects.requireNonNull(accountId);
        Objects.requireNonNull(occurredAt);
        if (type == null || type.isBlank() || aggregateId == null || aggregateId.isBlank()
                || schemaVersion < 1 || payload == null || !payload.isObject()) {
            throw new IllegalArgumentException("Invalid event envelope");
        }
    }
}
