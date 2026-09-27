-- 0836 · Keep export failures separate from run outcome and bound stale retries (W2-10, W2-11).
ALTER TABLE report_run
  ADD COLUMN export_errors JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(export_errors) = 'object');

COMMENT ON COLUMN report_run.export_errors IS 'Stable per-format exporter error codes; export failure never changes run status or error (W2-10).';

ALTER TABLE report_run
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0
    CHECK (attempts >= 0);

COMMENT ON COLUMN report_run.attempts IS 'Number of worker claims; stale runs are abandoned after three attempts (W2-11).';
