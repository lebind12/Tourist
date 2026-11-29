ALTER TABLE member.reservation_view ADD COLUMN source_revision bigint CHECK (source_revision > 0);
