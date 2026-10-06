-- 1186 · PD-702: record attendance rows a system classification run deliberately skipped
-- because the client has completed the final approval. The stored day_classification and
-- payable values remain the signed evidence payroll consumes.
ALTER TABLE classification_run
  ADD COLUMN client_final_skipped INTEGER NOT NULL DEFAULT 0;

ALTER TABLE classification_run
  ADD CONSTRAINT classification_run_client_final_skipped_nonnegative
    CHECK (client_final_skipped >= 0);

COMMENT ON COLUMN classification_run.client_final_skipped IS
  'Attendance records skipped because their completed approval chain ends at client_rep; approved attendance and classification remain immutable.';
