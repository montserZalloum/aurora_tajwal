-- 0751 · bulk manual attendance timesheet imports (MA-5)
--
-- A timesheet contains attendance days, not device punches. The upload and row tables keep
-- the original cells, preview decisions and per-row confirm outcomes; attendance itself is
-- written only through the shared manual grid service.

CREATE TABLE timesheet_import (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL REFERENCES legal_entity(id),
  file_checksum         TEXT NOT NULL,
  file_name             TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'preview'
                        CHECK (status IN ('preview', 'confirming', 'confirmed', 'expired')),
  default_reason_code_id TEXT NOT NULL REFERENCES reason_code(id),
  default_note          TEXT,
  mapping               JSONB NOT NULL DEFAULT '{}'::jsonb
                        CHECK (jsonb_typeof(mapping) = 'object'),
  created_by            TEXT NOT NULL REFERENCES user_account(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by          TEXT REFERENCES user_account(id),
  confirmed_at          TIMESTAMPTZ,
  expires_at            TIMESTAMPTZ NOT NULL,
  counts                JSONB NOT NULL DEFAULT '{}'::jsonb
                        CHECK (jsonb_typeof(counts) = 'object'),
  UNIQUE (id, legal_entity_id),
  CONSTRAINT timesheet_import_confirmation_fields CHECK (
    (status <> 'confirmed' AND confirmed_at IS NULL)
    OR (status = 'confirmed' AND confirmed_at IS NOT NULL)
  ),
  CONSTRAINT timesheet_import_expiry CHECK (expires_at > created_at)
);

CREATE TABLE timesheet_import_row (
  import_id             TEXT NOT NULL,
  legal_entity_id       TEXT NOT NULL REFERENCES legal_entity(id),
  row_no                INTEGER NOT NULL CHECK (row_no > 0),
  raw                   JSONB NOT NULL CHECK (jsonb_typeof(raw) = 'object'),
  person_id             TEXT REFERENCES person(id),
  contract_id           TEXT REFERENCES employment_contract(id),
  entry_date            DATE,
  in_at                 TIME,
  out_at                TIME,
  seconds               INTEGER CHECK (seconds IS NULL OR seconds >= 0),
  verdict               TEXT CHECK (verdict IS NULL OR verdict IN ('create', 'update', 'unchanged', 'reject')),
  error_codes           TEXT[] NOT NULL DEFAULT '{}',
  existing_record_id    TEXT REFERENCES attendance_record(id),
  existing_record_source TEXT,
  result_outcome        TEXT CHECK (result_outcome IS NULL OR result_outcome IN (
                          'created', 'updated', 'unchanged', 'rejected', 'failed')),
  result_code           TEXT,
  result_record_id      TEXT REFERENCES attendance_record(id),
  applied_at            TIMESTAMPTZ,
  PRIMARY KEY (import_id, row_no),
  CONSTRAINT timesheet_import_row_parent_fk
    FOREIGN KEY (import_id, legal_entity_id)
    REFERENCES timesheet_import(id, legal_entity_id),
  CONSTRAINT timesheet_import_row_error_codes CHECK (
    error_codes <@ ARRAY[
      'unknown_employee', 'ambiguous_employee', 'no_effective_contract', 'multiple_contracts',
      'out_of_scope', 'period_closed', 'invalid_date', 'invalid_time', 'invalid_hours',
      'overlap', 'person_day_over_24h', 'duplicate_row', 'reason_invalid',
      'device_attendance_exists', 'adjust_permission'
    ]::TEXT[]
  ),
  CONSTRAINT timesheet_import_row_result_code CHECK (
    result_code IS NULL OR result_code IN (
      'unknown_employee', 'ambiguous_employee', 'no_effective_contract', 'multiple_contracts',
      'out_of_scope', 'period_closed', 'invalid_date', 'invalid_time', 'invalid_hours',
      'overlap', 'person_day_over_24h', 'duplicate_row', 'reason_invalid',
      'device_attendance_exists', 'adjust_permission'
    )
  ),
  CONSTRAINT timesheet_import_row_outcome_applied CHECK (
    applied_at IS NULL OR result_outcome IS NOT NULL
  )
);

CREATE INDEX timesheet_import_scope_status
  ON timesheet_import (legal_entity_id, status, created_at DESC);
CREATE INDEX timesheet_import_expiry
  ON timesheet_import (status, expires_at);
CREATE INDEX timesheet_import_row_order
  ON timesheet_import_row (import_id, row_no);
CREATE INDEX timesheet_import_row_person_date
  ON timesheet_import_row (legal_entity_id, person_id, entry_date)
  WHERE person_id IS NOT NULL AND entry_date IS NOT NULL;

COMMENT ON TABLE timesheet_import IS
  'Explicit, expiring preview and confirmation claim for a bulk manual attendance file. The file never writes attendance before confirm.';
COMMENT ON TABLE timesheet_import_row IS
  'Original row cells, scoped identity resolution, MA-5 preview verdict and durable per-row confirmation outcome.';
COMMENT ON COLUMN timesheet_import_row.person_id IS
  'The resolved person is moved with identity merges; raw employee_number remains in raw for traceability.';
COMMENT ON COLUMN timesheet_import.expires_at IS
  'A preview can be confirmed for 24 hours after upload, following attendance_import_preview.';

REVOKE DELETE, TRUNCATE ON timesheet_import, timesheet_import_row FROM PUBLIC;
DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON timesheet_import, timesheet_import_row FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON timesheet_import, timesheet_import_row TO %I', app);
END
$$;
