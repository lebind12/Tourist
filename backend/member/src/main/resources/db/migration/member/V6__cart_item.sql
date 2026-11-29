CREATE TABLE member.cart_item (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES member.account(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('LODGING', 'TRANSPORT')),
    target_id bigint NOT NULL,
    choice text NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL CHECK (to_date >= from_date),
    quantity smallint NOT NULL CHECK (quantity BETWEEN 1 AND 8),
    added_price bigint NOT NULL CHECK (added_price >= 0),
    created_at timestamptz NOT NULL,
    active_reservation_id text,
    UNIQUE (account_id, kind, target_id, choice, from_date, to_date)
);
CREATE INDEX cart_active_reservation_idx ON member.cart_item(active_reservation_id)
    WHERE active_reservation_id IS NOT NULL;
