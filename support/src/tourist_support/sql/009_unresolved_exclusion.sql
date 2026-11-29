ALTER TABLE support.pending_lookup_target
    ADD COLUMN IF NOT EXISTS unresolved_exclusion boolean NOT NULL DEFAULT false;
