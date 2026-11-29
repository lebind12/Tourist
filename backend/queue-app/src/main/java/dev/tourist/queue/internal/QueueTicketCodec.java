package dev.tourist.queue.internal;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.stereotype.Component;

@Component
final class QueueTicketCodec {

    private static final String HMAC = "HmacSHA256";
    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private final SecretKeySpec key;

    QueueTicketCodec(QueueSettings settings) {
        if (settings.ticketSecret() == null) {
            throw new IllegalArgumentException("TOURIST_QUEUE_TICKET_SECRET is required");
        }
        byte[] secret = Base64.getDecoder().decode(settings.ticketSecret());
        if (secret.length < 32) {
            throw new IllegalArgumentException("The queue ticket secret must contain at least 32 bytes");
        }
        key = new SecretKeySpec(secret, HMAC);
        sign("");
    }

    String encode(String eventId, Ticket ticket) {
        String payload = ENCODER.encodeToString(eventId.getBytes(StandardCharsets.UTF_8))
                + "." + ticket.sequence() + "." + ticket.issuedAt().toEpochMilli() + "." + ticket.initialPosition()
                + "." + ticket.identity();
        return payload + "." + ENCODER.encodeToString(sign(payload));
    }

    Ticket decode(String eventId, String encoded) {
        String[] parts = encoded.split("\\.", -1);
        if ((parts.length != 5 && parts.length != 6)
                || !parts[0].equals(ENCODER.encodeToString(eventId.getBytes(StandardCharsets.UTF_8)))) {
            throw QueueFailure.QUEUE_TICKET_NOT_FOUND.rejection();
        }
        try {
            String signature = ENCODER.encodeToString(sign(encoded.substring(0, encoded.lastIndexOf('.'))));
            if (!MessageDigest.isEqual(signature.getBytes(StandardCharsets.US_ASCII),
                    parts[parts.length - 1].getBytes(StandardCharsets.UTF_8))) {
                throw QueueFailure.QUEUE_TICKET_NOT_FOUND.rejection();
            }
            return new Ticket(Long.parseLong(parts[1]), Instant.ofEpochMilli(Long.parseLong(parts[2])),
                    Long.parseLong(parts[3]), parts.length == 6 ? parts[4] : fingerprint(encoded));
        } catch (IllegalArgumentException invalid) {
            throw QueueFailure.QUEUE_TICKET_NOT_FOUND.rejection();
        }
    }

    static String fingerprint(String encoded) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(encoded.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }
    }

    private byte[] sign(String payload) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(key);
            return mac.doFinal(payload.getBytes(StandardCharsets.US_ASCII));
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("Queue ticket signing failed", error);
        }
    }

    record Ticket(long sequence, Instant issuedAt, long initialPosition, String identity) {
    }
}
