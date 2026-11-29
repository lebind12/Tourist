ALTER TABLE support.socket_ticket
    ADD COLUMN IF NOT EXISTS public_view boolean NOT NULL DEFAULT true;
