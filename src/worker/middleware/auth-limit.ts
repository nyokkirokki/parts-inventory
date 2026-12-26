const WINDOW_MS = 60_000;
const LIMIT = 10;
const LOCK_MS = 600_000;

// Only trust the Cloudflare-provided client address. Local requests without
// this header share a bucket. Never store credentials or plaintext addresses.
export async function isBlocked(db: D1Database, address: string, failed: boolean): Promise<boolean> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address));
  const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  if (!failed) {
    return !!(await db.prepare("SELECT 1 FROM auth_limits WHERE client_key=? AND blocked_until>?")
      .bind(key, now).first());
  }

  // A single atomic UPSERT serializes simultaneous failures across isolates.
  // Both assignments see the previous row. Keep only the sliding window.
  const row = await db.prepare(`
    INSERT INTO auth_limits (client_key, failures, blocked_until, updated_at)
    VALUES (?, json_array(?), 0, ?)
    ON CONFLICT(client_key) DO UPDATE SET
      failures = json_insert((SELECT json_group_array(value) FROM json_each(auth_limits.failures)
                              WHERE value > ?), '$[#]', excluded.updated_at),
      blocked_until = CASE WHEN
        (SELECT count(*) FROM json_each(auth_limits.failures) WHERE value > ?) >= ?
        THEN excluded.updated_at + ? ELSE 0 END,
      updated_at = excluded.updated_at
    WHERE auth_limits.blocked_until <= excluded.updated_at
    RETURNING blocked_until
  `).bind(key, now, now, now - WINDOW_MS, now - WINDOW_MS, LIMIT - 1, LOCK_MS)
    .first<{ blocked_until: number }>();
  // A blocked retry does not update the row or prolong the wait.
  return !row || row.blocked_until > now;
}

export async function purgeAuthLimits(db: D1Database) {
  await db.prepare("DELETE FROM auth_limits WHERE updated_at <= ?").bind(Date.now() - LOCK_MS).run();
}
