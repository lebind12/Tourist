package dev.tourist.lodging.internal.reservation;

final class PaymentRejected extends RuntimeException {
    final String code;
    final String reservationId;

    PaymentRejected(String code) { this(code, null); }

    PaymentRejected(String code, String reservationId) {
        super(code);
        this.code = code;
        this.reservationId = reservationId;
    }
}
