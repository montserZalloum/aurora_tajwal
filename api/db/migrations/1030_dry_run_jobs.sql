-- BD-A07 / BD-B26: a durable request record for the pg-boss dry-run worker.
-- The report stays in dry_run_report and is written only after computation succeeds.
CREATE TABLE IF NOT EXISTS dry_run_job (
  id TEXT PRIMARY KEY,
  rule_set_id TEXT NOT NULL REFERENCES rule_set(id),
  period TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  version_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'complete', 'failed')),
  report_id TEXT REFERENCES dry_run_report(id),
  error JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dry_run_job_set_created ON dry_run_job (rule_set_id, created_at DESC);

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON dry_run_job FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON dry_run_job TO %I', app);
END
$$;
