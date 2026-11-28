package dev.tourist.queue.internal;

import java.time.Instant;
import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("tourist.queue")
record QueueSettings(String ticketSecret, List<Event> events, Signing signing, String monitorEventId, String adminToken) {

    QueueSettings {
        events = events == null ? List.of() : List.copyOf(events);
    }

    record Event(String id, Instant opensAt, int capacity, int maxPerSecond) {

        Event {
            if (id == null || id.isBlank() || opensAt == null || capacity < 1 || maxPerSecond < 1) {
                throw new IllegalArgumentException("Invalid holiday queue event");
            }
        }
    }

    record Signing(String keyId, String privateKeyPath, String publicKeyPath, List<PublicKey> additionalPublicKeys) {
        Signing {
            additionalPublicKeys = additionalPublicKeys == null ? List.of() : List.copyOf(additionalPublicKeys);
        }
    }

    record PublicKey(String keyId, String publicKeyPath) {
    }
}
