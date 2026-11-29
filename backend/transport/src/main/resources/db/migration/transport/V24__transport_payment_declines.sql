CREATE TABLE transport.payment_decline (
    reservation_id text NOT NULL REFERENCES transport.reservation(id) ON DELETE CASCADE,
    payment_key text NOT NULL,
    result_code text NOT NULL CHECK (result_code IN ('PAYMENT_DECLINED', 'HOLD_EXPIRED')),
    PRIMARY KEY (reservation_id, payment_key)
);
