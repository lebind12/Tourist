CREATE TABLE lodging.review (
    id uuid PRIMARY KEY,
    lodging_id bigint NOT NULL REFERENCES lodging.lodging(id),
    account_id uuid,
    reservation_id text UNIQUE,
    author text NOT NULL,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    generated boolean NOT NULL,
    created_at timestamptz NOT NULL,
    UNIQUE (lodging_id, account_id),
    CHECK ((generated AND account_id IS NULL AND reservation_id IS NULL)
        OR (NOT generated AND account_id IS NOT NULL AND reservation_id IS NOT NULL))
);

CREATE INDEX review_lodging_latest_idx ON lodging.review (lodging_id, created_at DESC, id DESC);
