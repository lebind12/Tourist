CREATE TABLE member.refresh_token (
    id uuid PRIMARY KEY,
    family_id uuid NOT NULL,
    family_started_at timestamptz NOT NULL,
    account_id uuid NOT NULL REFERENCES member.account (id),
    token_hash bytea NOT NULL UNIQUE,
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    revoked_at timestamptz
);

CREATE INDEX refresh_token_family_id ON member.refresh_token (family_id);
