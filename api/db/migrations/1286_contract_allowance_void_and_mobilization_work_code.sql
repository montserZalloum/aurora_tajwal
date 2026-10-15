-- 1286 · preserve a contract allowance void and a mobilization row's device work code.
--
-- A mis-keyed allowance cannot be ended on its first day because contract_allowance uses
-- half-open, positive-length windows. Voiding is a separate audited state transition; the
-- dated window remains intact as evidence and payroll excludes rows with voided_at set.
ALTER TABLE contract_allowance
  ADD COLUMN voided_at TIMESTAMPTZ,
  ADD COLUMN voided_by TEXT REFERENCES user_account(id),
  ADD COLUMN void_reason TEXT,
  ADD CONSTRAINT contract_allowance_void_is_complete CHECK (
    (voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
    OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
        AND void_reason IS NOT NULL AND length(btrim(void_reason)) >= 3)
  );

-- A voided mis-keyed row no longer reserves an allowance window; preserve both historical
-- exclusion rules and their names for live rows only.
ALTER TABLE contract_allowance
  DROP CONSTRAINT contract_allowance_no_overlap,
  DROP CONSTRAINT contract_allowance_scope_no_overlap,
  ADD CONSTRAINT contract_allowance_no_overlap EXCLUDE USING gist (
    employment_contract_id WITH =,
    allowance_type_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  ) WHERE (voided_at IS NULL),
  ADD CONSTRAINT contract_allowance_scope_no_overlap EXCLUDE USING gist (
    employment_contract_id WITH =,
    scope WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  ) WHERE (voided_at IS NULL);

COMMENT ON COLUMN contract_allowance.voided_at IS
  'G-82: reasoned void marker. The allowance window and its audit history are retained; '
  'payroll excludes a voided row rather than shortening it to an invalid zero-length range.';

ALTER TABLE mobilization_row
  ADD COLUMN device_work_code TEXT CHECK (device_work_code IS NULL OR length(device_work_code) <= 60);

COMMENT ON COLUMN mobilization_row.device_work_code IS
  'FR-EMP-15 attribution step 1: optional device code carried from the E-8 row to its '
  'employment contract when the previewed mobilization batch is committed.';
