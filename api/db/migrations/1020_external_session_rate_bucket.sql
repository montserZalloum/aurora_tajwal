-- BD-B06 / PD-2: the single-VPS API keeps authenticated portal request budgets
-- in Postgres, so concurrent requests and a process restart share one count.
CREATE TABLE IF NOT EXISTS external_session_rate_bucket (
  session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  window_started_at TIMESTAMPTZ NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0)
);
