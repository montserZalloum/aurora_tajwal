-- 0713 · billing_run — the input-snapshot boundary for billing (P7-T09, R-15, W2-1)
--
-- A run is the durable job boundary around the billing-line set.  The input hash is
-- deliberately part of the identity: starting the same scope and period against the
-- same inputs returns the existing run instead of appending another set of originals.

CREATE TABLE billing_run (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id()
                  REFERENCES legal_entity(id),
  scope_kind      TEXT NOT NULL CHECK (scope_kind IN
                  ('commercial_contract', 'work_package', 'site', 'department')),
  scope_ref       TEXT NOT NULL,
  period          CHAR(7) NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  input_snapshot  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running', 'complete', 'failed', 'void')),
  counts          JSONB NOT NULL DEFAULT '{}'::jsonb,
  job_id          TEXT,
  trace_id        TEXT,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ,
  created_by      TEXT NOT NULL
);

COMMENT ON TABLE billing_run IS
  'P7-T09, spec §2.1 and R-15. One durable billing job per scope × period × canonical '
  'input snapshot; draft/held originals belong to this run and are voided, never deleted, '
  'when a changed snapshot is priced again.';
COMMENT ON COLUMN billing_run.scope_kind IS
  'The one subject named by billingRunScopeSchema: commercial_contract, work_package, site '
  'or department. scope_ref carries that subject''s id.';
COMMENT ON COLUMN billing_run.scope_ref IS
  'Id of the subject identified by scope_kind. It is TEXT because the four scoped tables '
  'share the repository''s TEXT/ULID identity convention.';
COMMENT ON COLUMN billing_run.period IS
  'The month of work priced by the run, in YYYY-MM form; all dated reads use its half-open '
  '[first day, first day of the next month) window.';
COMMENT ON COLUMN billing_run.input_snapshot IS
  'SHA-256 hex of the canonical, sorted §2.1 input set. Attendance/classification hours, '
  'rules, dated prices, recognition, non-labor usage and applied title overrides are in it '
  'because each can change a line; unrelated rows are excluded so they do not create a new run.';
COMMENT ON COLUMN billing_run.status IS
  'running | complete | failed | void. A void run is excluded from the idempotency key '
  'after a later run voided its draft/held lines.';
COMMENT ON COLUMN billing_run.counts IS
  'The server-computed billingRunCountsSchema object: selected records, line counts by '
  'hour class, held lines and no-rate lines.';
COMMENT ON COLUMN billing_run.job_id IS
  'The pg-boss job identity exposed to callers and progress subscribers; the synchronous '
  'test path uses the run id as the stable job id.';
COMMENT ON COLUMN billing_run.trace_id IS
  'Optional run-level resolution trace id. Line-level traces remain on billing_line.trace_id.';
COMMENT ON COLUMN billing_run.started_at IS
  'Instant at which this billing job claimed its input snapshot.';
COMMENT ON COLUMN billing_run.finished_at IS
  'Instant at which the job reached complete, failed or void; NULL while running.';
COMMENT ON COLUMN billing_run.created_by IS
  'Actor id that requested the run. It is retained as audit evidence even when that account '
  'is later inactive.';

CREATE UNIQUE INDEX billing_run_one_live_snapshot
  ON billing_run (scope_kind, scope_ref, period, input_snapshot)
  WHERE status NOT IN ('void', 'failed');

ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_run_fk
    FOREIGN KEY (run_id) REFERENCES billing_run(id);

REVOKE DELETE, TRUNCATE ON billing_run FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON billing_run FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON billing_run TO %I', app);
END
$$;
