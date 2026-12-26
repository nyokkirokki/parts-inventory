CREATE TABLE IF NOT EXISTS auth_limits (
  client_key TEXT PRIMARY KEY,
  failures TEXT NOT NULL,
  blocked_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_limits_updated ON auth_limits(updated_at);
