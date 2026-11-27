CREATE TABLE member.account (
    id uuid PRIMARY KEY,
    email text,
    password_hash text,
    display_name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('regular', 'trial')),
    created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX account_lower_email_unique
    ON member.account (lower(email))
    WHERE email IS NOT NULL;
