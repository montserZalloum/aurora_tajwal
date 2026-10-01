-- 1126 · durable keyset cursor for bounded attendance approval reconciliation

CREATE TABLE approval_reconciliation_checkpoint (
  id                 TEXT PRIMARY KEY CHECK (id = 'attendance_sheet_instances'),
  last_sheet_date    DATE,
  last_department_id TEXT,
  last_instance_id   TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_reconciliation_checkpoint_all_or_none CHECK (
    (last_sheet_date IS NULL AND last_department_id IS NULL AND last_instance_id IS NULL)
    OR (last_sheet_date IS NOT NULL AND last_department_id IS NOT NULL AND last_instance_id IS NOT NULL)
  )
);

INSERT INTO approval_reconciliation_checkpoint (id)
VALUES ('attendance_sheet_instances');

COMMENT ON TABLE approval_reconciliation_checkpoint IS
  'PD-658: durable keyset position for the bounded live approval-sheet reconciliation sweep.';
