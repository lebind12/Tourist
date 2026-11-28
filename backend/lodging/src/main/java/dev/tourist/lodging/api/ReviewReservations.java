package dev.tourist.lodging.api;

import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;

@FunctionalInterface
public interface ReviewReservations {
    Optional<Stay> findForReview(String reservationId);

    record Stay(UUID accountId, long lodgingId, LocalDate checkOut, boolean confirmed) {
    }
}
