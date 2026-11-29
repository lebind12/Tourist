package dev.tourist.lodging.api;

import java.time.Instant;
import java.util.List;

public interface LodgingPaymentOperations {
    Report report();

    record Report(Counts counts, List<Unknown> unknown, List<Reconciliation> reconciliations,
                  List<Compensation> compensations) { }

    record Counts(long pending, long checking, long confirmed, long expired, long cancelled) { }

    record Unknown(String id, String reservationId, long amount, Instant checkingSince, String reason) { }

    record Reconciliation(Instant at, long checked, long confirmed, long cancelled, long remaining) { }

    record Compensation(Instant at, String reservationId, String action, String reason, long amount) { }
}
