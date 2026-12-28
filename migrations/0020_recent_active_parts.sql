-- Equality on archived_at lets the default recent list stop after five rows.
CREATE INDEX IF NOT EXISTS idx_parts_recent_active
ON parts(archived_at, updated_at DESC, id DESC);
