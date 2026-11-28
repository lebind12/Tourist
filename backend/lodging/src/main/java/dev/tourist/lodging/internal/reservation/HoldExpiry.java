package dev.tourist.lodging.internal.reservation;

import java.time.Clock;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
class HoldExpiry {
    private final ReservationStore store;
    private final ReservationService reservations;
    private final Clock clock;

    HoldExpiry(ReservationStore store, ReservationService reservations, Clock clock) {
        this.store = store;
        this.reservations = reservations;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${tourist.lodging.hold-sweep-ms:10000}")
    void expireDue() {
        for (String id : store.due(clock.instant())) reservations.expire(id);
    }
}
