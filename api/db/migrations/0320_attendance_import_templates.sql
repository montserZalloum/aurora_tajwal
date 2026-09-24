-- 0320 · attendance import templates, immutable versions and preview claims
--
-- PD-507: the three formats already understood by attendance keep their dedicated
-- readers and are represented as global system templates. Custom templates use the
-- generic tabular reader but deliberately retain source_kind = csv_upload so the
-- existing downstream resolver/device/site rules remain the single source of truth.
-- A batch records the exact immutable version used to parse it; legacy direct uploads
-- leave that FK NULL. Preview rows retain the uploaded object for 24 hours and are
-- claimed atomically by confirm, but this lane does not add an object-store cleanup job.

CREATE TABLE attendance_import_template (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT REFERENCES legal_entity(id),
  name            TEXT NOT NULL,
  is_system       BOOLEAN NOT NULL DEFAULT false,
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'archived')),
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_by     TEXT,
  archived_at     TIMESTAMPTZ,
  archive_reason  TEXT,
  CONSTRAINT attendance_import_template_scope CHECK (
    (is_system = true AND legal_entity_id IS NULL)
    OR (is_system = false AND legal_entity_id IS NOT NULL)
  ),
  CONSTRAINT attendance_import_template_archive_fields CHECK (
    (status = 'archived' AND archived_at IS NOT NULL)
    OR (status = 'active' AND archived_at IS NULL)
  )
);

CREATE UNIQUE INDEX attendance_import_template_active_name
  ON attendance_import_template (COALESCE(legal_entity_id, ''), name)
  WHERE status = 'active';

CREATE TABLE attendance_import_template_version (
  id              TEXT PRIMARY KEY,
  template_id     TEXT NOT NULL REFERENCES attendance_import_template(id),
  version_no      INTEGER NOT NULL CHECK (version_no >= 1),
  reader_mode     TEXT NOT NULL
                  CHECK (reader_mode IN ('biotime', 'biotime_csv', 'filo', 'generic')),
  source_kind     TEXT NOT NULL
                  CHECK (source_kind IN ('biotime_export', 'biotime_pull', 'filo_xls',
                                         'csv_upload', 'manual')),
  file_type       TEXT NOT NULL CHECK (file_type IN ('csv', 'xls', 'xlsx')),
  delimiter       TEXT CHECK (delimiter IS NULL OR delimiter IN (',', ';', E'\\t', '|')),
  has_header      BOOLEAN NOT NULL DEFAULT true,
  header_row      INTEGER NOT NULL DEFAULT 1 CHECK (header_row >= 1),
  sheet_name      TEXT,
  sheet_index     INTEGER CHECK (sheet_index IS NULL OR sheet_index >= 0),
  date_format     TEXT,
  time_format     TEXT,
  datetime_format TEXT,
  mappings        JSONB NOT NULL DEFAULT '[]'::jsonb,
  state_mapping   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (template_id, version_no),
  CONSTRAINT attendance_import_template_version_sheet CHECK (
    sheet_name IS NULL OR sheet_index IS NULL
  ),
  CONSTRAINT attendance_import_template_version_generic_source CHECK (
    reader_mode <> 'generic' OR source_kind = 'csv_upload'
  ),
  CONSTRAINT attendance_import_template_version_json_arrays CHECK (
    jsonb_typeof(mappings) = 'array' AND jsonb_typeof(state_mapping) = 'array'
  )
);

ALTER TABLE attendance_import_template
  ADD COLUMN current_version_id TEXT;

ALTER TABLE attendance_import_template
  ADD CONSTRAINT attendance_import_template_current_version_fk
  FOREIGN KEY (current_version_id)
  REFERENCES attendance_import_template_version(id);

CREATE INDEX attendance_import_template_version_template
  ON attendance_import_template_version (template_id, version_no DESC);

CREATE OR REPLACE FUNCTION attendance_import_template_version_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'attendance import template versions are immutable';
END;
$$;

CREATE TRIGGER attendance_import_template_version_immutable_trg
  BEFORE UPDATE OR DELETE ON attendance_import_template_version
  FOR EACH ROW EXECUTE FUNCTION attendance_import_template_version_immutable();

ALTER TABLE import_batch
  ADD COLUMN template_version_id TEXT
  REFERENCES attendance_import_template_version(id);

CREATE INDEX import_batch_template_version
  ON import_batch (template_version_id, imported_at DESC);

CREATE TABLE attendance_import_preview (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL REFERENCES legal_entity(id),
  template_id         TEXT NOT NULL REFERENCES attendance_import_template(id),
  template_version_id TEXT NOT NULL REFERENCES attendance_import_template_version(id),
  source_file_key     TEXT NOT NULL REFERENCES stored_object(key),
  source_file_name    TEXT NOT NULL,
  checksum            TEXT NOT NULL,
  device_id           TEXT,
  site_id             TEXT REFERENCES site(id),
  status              TEXT NOT NULL DEFAULT 'ready'
                      CHECK (status IN ('ready', 'confirmed', 'expired')),
  expires_at          TIMESTAMPTZ NOT NULL,
  created_by          TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_batch_id  TEXT REFERENCES import_batch(id),
  duplicate_of_batch_id TEXT REFERENCES import_batch(id),
  columns             JSONB NOT NULL DEFAULT '[]'::jsonb,
  preview_rows        JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary             JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT attendance_import_preview_expiry CHECK (expires_at > created_at)
);

CREATE INDEX attendance_import_preview_scope_status
  ON attendance_import_preview (legal_entity_id, status, created_at DESC);
CREATE INDEX attendance_import_preview_expiry
  ON attendance_import_preview (status, expires_at);

COMMENT ON TABLE attendance_import_template IS
  'Versioned attendance import definitions. System rows are global and immutable to operators; custom rows are legal-entity scoped.';
COMMENT ON TABLE attendance_import_template_version IS
  'Immutable parser configuration. Import batches pin this row so reparsing remains reproducible after a template edit.';
COMMENT ON TABLE attendance_import_preview IS
  'Whole-file validation preview. It may retain an object and preview metadata, but never writes attendance/punch pipeline rows.';
COMMENT ON COLUMN attendance_import_preview.expires_at IS
  'Confirm is allowed only before this instant. No cleanup worker is introduced by PD-507; object retention is an operational gap.';

-- Fixed identifiers make the system catalogue stable across databases and deployments.
INSERT INTO attendance_import_template (id, name, is_system, legal_entity_id)
VALUES
  ('att-system-biotime', 'BioTime export', true, NULL),
  ('att-system-filo', 'FILO export', true, NULL),
  ('att-system-biotime-csv', 'BioTime CSV', true, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO attendance_import_template_version (
  id, template_id, version_no, reader_mode, source_kind, file_type,
  delimiter, has_header, header_row, sheet_name, mappings, state_mapping
)
VALUES
  (
    'att-system-biotime-v1', 'att-system-biotime', 1, 'biotime', 'biotime_export', 'xlsx',
    NULL, false, 1, 'Transaction', '[]'::jsonb,
    '[{"source_value":"Check In","target_state":"check_in"},
      {"source_value":"Check Out","target_state":"check_out"}]'::jsonb
  ),
  (
    'att-system-filo-v1', 'att-system-filo', 1, 'filo', 'filo_xls', 'xls',
    NULL, true, 1, 'First In Last Out', '[]'::jsonb,
    '[{"source_value":"Check In","target_state":"check_in"},
      {"source_value":"Check Out","target_state":"check_out"}]'::jsonb
  ),
  (
    'att-system-biotime-csv-v1', 'att-system-biotime-csv', 1, 'biotime_csv', 'csv_upload', 'csv',
    ',', false, 1, NULL, '[]'::jsonb,
    '[{"source_value":"Check In","target_state":"check_in"},
      {"source_value":"Check Out","target_state":"check_out"}]'::jsonb
  )
ON CONFLICT (id) DO NOTHING;

UPDATE attendance_import_template
SET current_version_id = CASE id
  WHEN 'att-system-biotime' THEN 'att-system-biotime-v1'
  WHEN 'att-system-filo' THEN 'att-system-filo-v1'
  WHEN 'att-system-biotime-csv' THEN 'att-system-biotime-csv-v1'
END,
    updated_at = now()
WHERE id IN ('att-system-biotime', 'att-system-filo', 'att-system-biotime-csv');
