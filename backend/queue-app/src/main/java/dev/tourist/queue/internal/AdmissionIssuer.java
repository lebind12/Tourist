package dev.tourist.queue.internal;

import java.time.Instant;

import org.springframework.stereotype.Component;

@Component
final class AdmissionIssuer {

    private final QueueTicketCodec codec;

    AdmissionIssuer(QueueTicketCodec codec) {
        this.codec = codec;
    }

    String issue(String eventId, QueueTicketCodec.Ticket ticket, Instant expiresAt) {
        return codec.encode("admission:" + eventId, new QueueTicketCodec.Ticket(ticket.sequence(), expiresAt, 0));
    }
}
