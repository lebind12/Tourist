package dev.tourist.queue.internal;

import org.springframework.http.HttpStatus;

enum QueueFailure {
    EVENT_NOT_FOUND(HttpStatus.NOT_FOUND),
    EVENT_NOT_OPEN(HttpStatus.CONFLICT),
    QUEUE_TICKET_NOT_FOUND(HttpStatus.NOT_FOUND),
    QUEUE_TICKET_EXPIRED(HttpStatus.GONE),
    QUEUE_CATALOG_UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE),
    NOT_YOUR_TURN(HttpStatus.CONFLICT);

    final HttpStatus status;

    QueueFailure(HttpStatus status) {
        this.status = status;
    }

    Rejection rejection() {
        return new Rejection(this);
    }

    static final class Rejection extends RuntimeException {
        final QueueFailure failure;

        Rejection(QueueFailure failure) {
            super(failure.name());
            this.failure = failure;
        }
    }
}
