-- 0520 · link an exceptional classification waiver to its payroll run (PD-CLASSCOV)
--
-- The override row remains the governed decision and the exception ledger remains its
-- immutable application record (0004/0009). This nullable FK only gives the run a direct
-- audit link; ordinary runs have no override. The subject_ref stays free-form JSONB in
-- 0004, so `payroll_run_classification` needs no CHECK expansion.

ALTER TABLE payroll_run
  ADD COLUMN classification_override_id TEXT REFERENCES "override"(id),
  ADD COLUMN classification_override_trace_id TEXT;

COMMENT ON COLUMN payroll_run.classification_override_id IS
  'PD-CLASSCOV: the applied exception that waived incomplete classification at start. NULL for '
  'ordinary runs. The linked resolution_trace subject_ref carries the waived gap counts.';

COMMENT ON COLUMN payroll_run.classification_override_trace_id IS
  'The resolution_trace ULID for the `override` step that names the waived gap counts. The '
  'trace table is monthly partitioned by (id, computed_at), so the run keeps its trace id '
  'without an id-only foreign key.';
