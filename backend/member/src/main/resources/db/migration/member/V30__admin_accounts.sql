CREATE TABLE member.admin_account (
    id uuid PRIMARY KEY,
    username text NOT NULL UNIQUE,
    display_name text NOT NULL,
    role text NOT NULL UNIQUE CHECK (role IN ('DEMO', 'OWNER'))
);

INSERT INTO member.admin_account (id, username, display_name, role) VALUES
    ('b8886419-a654-4217-95a8-4e2aaf4f494c', 'admin-demo', '민지', 'DEMO'),
    ('907727ee-2c79-46a3-9dcc-63e49eb3b796', 'admin-owner', '운영자', 'OWNER');
