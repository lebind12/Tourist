ALTER TABLE member.cart_item ADD COLUMN transport_key text
    CHECK (transport_key IS NULL OR kind = 'TRANSPORT' AND transport_key ~ '^[a-f0-9]{32}$');

CREATE UNIQUE INDEX cart_transport_identity_idx
    ON member.cart_item(account_id, transport_key, choice) WHERE transport_key IS NOT NULL;
