package dev.tourist.lodging.internal.reservation;

import dev.tourist.lodging.api.LodgingPaymentOperations;
import java.time.Clock;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import static dev.tourist.lodging.internal.reservation.ReservationStore.instant;
import static dev.tourist.lodging.internal.reservation.ReservationStore.utc;

@Repository
class PaymentOperationsQuery implements LodgingPaymentOperations {
    private final JdbcClient jdbc;
    private final Clock clock;

    PaymentOperationsQuery(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Override
    @Transactional(readOnly = true)
    public Report report() {
        var counts = jdbc.sql("""
                SELECT count(*) FILTER (WHERE status='PAYMENT_PENDING') AS pending,
                       count(*) FILTER (WHERE status='CONFIRMING') AS checking,
                       count(*) FILTER (WHERE status='CONFIRMED') AS confirmed,
                       count(*) FILTER (WHERE status='EXPIRED') AS expired,
                       count(*) FILTER (WHERE status='CANCELLED') AS cancelled
                FROM lodging.reservation
                """).query((rs, i) -> new Counts(rs.getLong("pending"), rs.getLong("checking"), rs.getLong("confirmed"),
                        rs.getLong("expired"), rs.getLong("cancelled"))).single();
        var unknown = jdbc.sql("""
                SELECT id,amount,confirming_since FROM lodging.reservation
                WHERE status='CONFIRMING' AND confirming_since<=:manualSince
                ORDER BY confirming_since,id LIMIT 100
                """).param("manualSince", utc(clock.instant().minusSeconds(1800)))
                .query((rs, i) -> new Unknown("P-" + rs.getString("id"), rs.getString("id"), rs.getLong("amount"),
                        instant(rs, "confirming_since"), "토스 응답 확인 지연")).list();
        var runs = jdbc.sql("""
                SELECT checked_at,count(*) AS checked, count(*) FILTER (WHERE resolution='CONFIRMED') AS confirmed,
                       count(*) FILTER (WHERE resolution='EXPIRED') AS released,
                       count(*) FILTER (WHERE resolution='REMAINING') AS remaining
                FROM lodging.payment_reconciliation WHERE source='BATCH'
                GROUP BY checked_at ORDER BY checked_at DESC LIMIT 20
                """).query((rs, i) -> new Reconciliation(instant(rs, "checked_at"), rs.getLong("checked"),
                        rs.getLong("confirmed"), rs.getLong("released"), rs.getLong("remaining"))).list();
        var compensations = jdbc.sql("""
                SELECT checked_at,reservation_id,'HOLD_RELEASED' AS action,provider_result AS reason,0::bigint AS amount
                FROM lodging.payment_reconciliation WHERE resolution='EXPIRED'
                UNION ALL
                SELECT cancelled_at,id,'REFUNDED','고객의 숙소 예약 취소',refunded_amount
                FROM lodging.reservation WHERE refunded_amount>0
                ORDER BY checked_at DESC,reservation_id DESC LIMIT 100
                """).query((rs, i) -> new Compensation(instant(rs, "checked_at"), rs.getString("reservation_id"),
                        rs.getString("action"), rs.getString("reason"), rs.getLong("amount"))).list();
        return new Report(counts, unknown, runs, compensations);
    }
}
