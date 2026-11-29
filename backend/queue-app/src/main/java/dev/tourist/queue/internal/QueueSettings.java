package dev.tourist.queue.internal;

import java.time.Instant;
import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("tourist.queue")
record QueueSettings(String ticketSecret, List<Event> events, Signing signing, String monitorEventId, String adminToken,
                     String transportBaseUrl, boolean catalogEnabled, Faults faults) {

    QueueSettings {
        events = events == null ? List.of() : List.copyOf(events);
        faults = faults == null ? new Faults(0, 0) : faults;
    }

    enum Status { UPCOMING, OPEN, CLOSED }

    record Event(String id, Instant opensAt, int capacity, int maxPerSecond, Status status) {

        Event {
            if (id == null || id.isBlank() || opensAt == null || capacity < 1 || maxPerSecond < 1) {
                throw new IllegalArgumentException("Invalid holiday queue event");
            }
        }

        boolean isOpen(Instant now) {
            return status != Status.CLOSED && !now.isBefore(opensAt);
        }
    }

    record Signing(String keyId, String privateKeyPath, String publicKeyPath, List<PublicKey> additionalPublicKeys) {
        Signing {
            additionalPublicKeys = additionalPublicKeys == null ? List.of() : List.copyOf(additionalPublicKeys);
        }
    }

    record PublicKey(String keyId, String publicKeyPath) {
    }

    record Faults(int fixedPollAfterMs, int blockingPollMs) {
        Faults {
            if (fixedPollAfterMs < 0 || blockingPollMs < 0) {
                throw new IllegalArgumentException("Queue fault switches require nonnegative millisecond values");
            }
        }
    }
}
