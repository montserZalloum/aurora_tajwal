-- 0835 · Persist requested formats so the post-row-commit drain can finish exports (Phase 8 spec §2.3; R-13, W2-3).
ALTER TABLE report_run
  ADD COLUMN requested_exports TEXT[] NOT NULL DEFAULT '{}'::text[]
  CHECK (requested_exports <@ ARRAY['xlsx', 'pdf']::text[]);

COMMENT ON COLUMN report_run.requested_exports IS 'Formats requested at enqueue and consumed by the post-row-commit export phase (Phase 8 spec §2.3; R-13, W2-3).';

ALTER TABLE report_run
  ADD COLUMN kpis JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN report_run.kpis IS 'Fixed-runner KPI strings captured with the report result (Phase 8 spec §1.2; A-11, A-20).';
