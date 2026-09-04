-- 0305 · the signed daily sheet, and the offline outbox's server side
--
-- FR-ATT-7, PRD §7.2, phase-3 spec §1.3 and §2.15.
--
-- THE SHEET is what a supervisor signs at the end of a shift and what a client
-- representative signs after that (phase 6). It is a per-(department, day) object because
-- that is the piece of paper the site actually produces, and because T-9 prints one.
--
-- THE OUTBOX'S SERVER SIDE is two tables and one rule. The rule: **the server is
-- authoritative, and last-writer-wins is prohibited on money-bearing data.** A tablet that
-- captured Tuesday's hours against Monday's roster does not get to overwrite a correction
-- somebody made centrally on Wednesday. It gets a `sync_conflict` item holding both
-- versions and a receipt that says so.
--
--   sync_reference_slice   what a tablet was given, and WHEN. The `generated_at` is the
--                          age T-11 shows and the instant conflict detection compares
--                          against; `roster_version_hash` is how a re-validation on sync
--                          can tell «the roster moved» from «the roster was always this».
--   sync_outbox_receipt    one row per idempotency key, forever. The receipt — not a local
--                          guess and not an HTTP 200 — is what clears the tablet's outbox,
--                          because the failure mode being designed against is a tablet that
--                          believed a reply it never received.
--
-- REPLAY IS IDEMPOTENT PER KEY, and the key is the PRIMARY KEY. A command replayed after a
-- dropped connection returns its first receipt with `result = duplicate` and applies
-- nothing. This is the same discipline as `import_batch.checksum`: the second attempt is
-- refused by the database, not by a service that remembered to look.

-- ------------------------------------------------------------------- daily_sheet

CREATE TABLE daily_sheet (
  id                   TEXT PRIMARY KEY,
  legal_entity_id      TEXT NOT NULL DEFAULT default_legal_entity_id()
                         REFERENCES legal_entity(id),
  site_id              TEXT NOT NULL REFERENCES site(id),
  department_id        TEXT NOT NULL REFERENCES department(id),
  sheet_date           DATE NOT NULL,
  -- Per client template (T-9 prints per template). NULL = the default layout.
  template_id          TEXT,
  status               TEXT NOT NULL DEFAULT 'open'
                         CHECK (status IN ('open', 'supervisor_signed', 'client_signed',
                                           'locked')),
  supervisor_signed_by TEXT,
  supervisor_signed_at TIMESTAMPTZ,
  -- T-9 prints the signer's title under the name («مشرف موقع — تجوال») and the prototype
  -- lets a person type it. It had no column, so wiring the screen would have dropped a
  -- field the signed sheet already carries.
  supervisor_signed_title_ar TEXT,
  client_signed_title_ar     TEXT,
  -- Phase 6 fills these from the client portal. They exist here so T-9 can render the
  -- second signature block as PENDING rather than as absent — a printed sheet with one
  -- signature block reads as a sheet that needs one signature.
  client_signed_by     TEXT,
  client_signed_at     TIMESTAMPTZ,
  document_key         TEXT REFERENCES stored_object(key),
  note                 TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, sheet_date),
  CONSTRAINT daily_sheet_supervisor_signature_complete CHECK (
    (supervisor_signed_by IS NULL) = (supervisor_signed_at IS NULL)),
  CONSTRAINT daily_sheet_client_signature_complete CHECK (
    (client_signed_by IS NULL) = (client_signed_at IS NULL)),
  -- The status and the signatures cannot disagree. A sheet that says «signed» with nobody's
  -- name on it is exactly the artefact FR-ATT-7 exists to replace.
  CONSTRAINT daily_sheet_status_matches_signatures CHECK (
    (status = 'open' AND supervisor_signed_by IS NULL)
    OR (status IN ('supervisor_signed', 'client_signed', 'locked')
        AND supervisor_signed_by IS NOT NULL)),
  CONSTRAINT daily_sheet_client_signed_needs_supervisor CHECK (
    status <> 'client_signed' OR client_signed_by IS NOT NULL)
);

CREATE INDEX daily_sheet_department_month ON daily_sheet (department_id, sheet_date DESC);
CREATE INDEX daily_sheet_open ON daily_sheet (site_id, sheet_date) WHERE status = 'open';

COMMENT ON TABLE daily_sheet IS
  'FR-ATT-7 (T-2, T-9). One per (department, day) — the piece of paper the site produces. '
  'The supervisor signs here; the client representative signs in phase 6 through the portal. '
  'PDF rendering is phase 8 (Playwright); T-9 ships as a print-ready HTML view with BOTH '
  'signature blocks, the second rendered pending.';

-- §7.2's staleness window had no storage anywhere — not on `legal_entity`, not on `site`,
-- not as a rule kind — while the spec calls it «configurable (default 7)» and T-11 ships it
-- as a hard-coded constant. It is a company-wide policy like the overtime gate date beside
-- it, so it lives in the same place.
ALTER TABLE legal_entity
  ADD COLUMN sync_staleness_window_days INTEGER NOT NULL DEFAULT 7
    CHECK (sync_staleness_window_days > 0);

COMMENT ON COLUMN legal_entity.sync_staleness_window_days IS
  '§7.2. Past this age a reference slice is STALE: capture still works — degrade, never '
  'refuse — suggested fill greys out with its age and is not pre-applied, and the record '
  'carries stale_reference = true with source_flag يدوي. The value has to be readable by the '
  'tablet, which is why the slice response returns it rather than the app holding a constant.';

-- --------------------------------------------------------- sync_device_client
--
-- `device_client_id` named nothing. It was an unvalidated string on the receipt and on
-- `GET /sync/status?device_client_id=`, so two tablets that both wrote `"ipad"` shared one
-- receipt history and the status endpoint returned a merge nobody could untangle. `device`
-- is the biometric TERMINAL on a wall and is not this: a sync client is a supervisor's
-- tablet, and the tablet-provisioning guide is a phase-3 deliverable that needs something
-- to provision.

CREATE TABLE sync_device_client (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  site_id         TEXT REFERENCES site(id),
  department_id   TEXT REFERENCES department(id),
  label           TEXT NOT NULL,
  enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at      TIMESTAMPTZ,
  last_seen_at    TIMESTAMPTZ,
  notes           TEXT,
  CONSTRAINT sync_device_client_retired_after_enrolled CHECK (
    retired_at IS NULL OR retired_at >= enrolled_at)
);

CREATE INDEX sync_device_client_scope
  ON sync_device_client (site_id, department_id) WHERE retired_at IS NULL;

COMMENT ON TABLE sync_device_client IS
  'A tablet that captures offline (§7.2, T-10/T-11). Distinct from `device`, which is the '
  'biometric terminal: this one holds an outbox and a disposable reference slice, and its id '
  'is what a receipt and a slice are addressed to. Retired, never deleted (INV-10) — a '
  'retired tablet''s receipts stay attributable.';

-- --------------------------------------------------------- sync_reference_slice

CREATE TABLE sync_reference_slice (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL DEFAULT default_legal_entity_id()
                        REFERENCES legal_entity(id),
  site_id             TEXT NOT NULL REFERENCES site(id),
  department_id       TEXT REFERENCES department(id),
  generated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The slice's own body, in the object store: it is a payload, not a query result, and a
  -- tablet must be able to be given exactly the bytes it was given before.
  payload_key         TEXT REFERENCES stored_object(key),
  -- What the roster looked like when the slice was cut. On sync, a command captured against
  -- a slice whose hash no longer matches is re-validated against the authoritative roster
  -- and any disagreement queues (stale_reference_disagreement) — this is what makes
  -- «re-validated» a comparison rather than a hope.
  roster_version_hash TEXT NOT NULL,
  employee_count      INTEGER NOT NULL DEFAULT 0 CHECK (employee_count >= 0),
  -- The day the slice covers. A slice is cut for a date range, and «the roster slice for
  -- today» is meaningless three days later without it.
  covers_from         DATE NOT NULL,
  covers_to           DATE NOT NULL,
  issued_to           TEXT REFERENCES sync_device_client(id),
  CONSTRAINT sync_reference_slice_covers CHECK (covers_from <= covers_to)
);

CREATE INDEX sync_reference_slice_scope
  ON sync_reference_slice (site_id, department_id, generated_at DESC);
-- «the freshest slice this tablet was given» is T-11's first question and had no index.
CREATE INDEX sync_reference_slice_issued
  ON sync_reference_slice (issued_to, generated_at DESC) WHERE issued_to IS NOT NULL;

COMMENT ON TABLE sync_reference_slice IS
  '§7.2. What a tablet was given and when. `generated_at` is the age T-11 shows and the '
  'instant conflict detection compares against; the response carries it so the device does '
  'not have to guess its own freshness. The slice is CACHE on the device — disposable, in a '
  'separate IndexedDB database from the outbox, because iPadOS evicts storage and the outbox '
  'is the one thing that must survive that.';

-- --------------------------------------------------------- sync_outbox_receipt

CREATE TABLE sync_outbox_receipt (
  idempotency_key        TEXT PRIMARY KEY,
  device_client_id       TEXT NOT NULL REFERENCES sync_device_client(id),
  command_kind           TEXT NOT NULL
                           CHECK (command_kind IN ('manual_entry', 'adjustment',
                                                   'sheet_sign')),
  received_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at             TIMESTAMPTZ,
  result                 TEXT NOT NULL
                           CHECK (result IN ('applied', 'duplicate', 'conflict_queued',
                                             'rejected')),
  conflict_queue_item_id TEXT REFERENCES review_queue_item(id),
  attendance_record_id   TEXT REFERENCES attendance_record(id),
  daily_sheet_id         TEXT REFERENCES daily_sheet(id),
  -- The device's own clock at capture, and the slice it was captured against. Both travel
  -- with the receipt because «when did this happen» and «what did the man know» are the two
  -- questions asked of an offline capture, and neither can be reconstructed later.
  captured_at            TIMESTAMPTZ NOT NULL,
  reference_slice_id     TEXT REFERENCES sync_reference_slice(id),
  rejection_reason       TEXT,
  CONSTRAINT sync_outbox_receipt_applied_has_time CHECK (
    result <> 'applied' OR applied_at IS NOT NULL),
  CONSTRAINT sync_outbox_receipt_conflict_has_item CHECK (
    result <> 'conflict_queued' OR conflict_queue_item_id IS NOT NULL),
  CONSTRAINT sync_outbox_receipt_rejected_has_reason CHECK (
    result <> 'rejected' OR rejection_reason IS NOT NULL),
  -- A conflict applied nothing. If both a conflict item and a record were written, the
  -- «never last-writer-wins» rule was broken in the same transaction that recorded it.
  CONSTRAINT sync_outbox_receipt_conflict_applied_nothing CHECK (
    result <> 'conflict_queued' OR (applied_at IS NULL AND attendance_record_id IS NULL)),
  -- A receipt's target has to match the command that produced it. A `sheet_sign` receipt
  -- carrying an `attendance_record_id`, or a `manual_entry` carrying a `daily_sheet_id`, is
  -- a service bug that would otherwise write cleanly and be found by whoever read the
  -- receipts a month later.
  CONSTRAINT sync_outbox_receipt_target_matches_kind CHECK (
    (command_kind = 'sheet_sign' AND attendance_record_id IS NULL)
    OR (command_kind <> 'sheet_sign' AND daily_sheet_id IS NULL))
);

CREATE INDEX sync_outbox_receipt_device
  ON sync_outbox_receipt (device_client_id, received_at DESC);
CREATE INDEX sync_outbox_receipt_conflicts
  ON sync_outbox_receipt (device_client_id)
  WHERE result = 'conflict_queued';

COMMENT ON TABLE sync_outbox_receipt IS
  '§2.15. One row per idempotency key, forever. Replaying a command returns its FIRST '
  'receipt with result = duplicate and applies nothing — idempotency enforced by the primary '
  'key rather than by a service that remembered to look, which is the same discipline as '
  'import_batch.checksum. The receipt is what clears the tablet''s outbox: an HTTP 200 the '
  'device never received is exactly the case this design exists for.';
COMMENT ON COLUMN sync_outbox_receipt.result IS
  'applied · duplicate · conflict_queued · rejected. `conflict_queued` means the command was '
  'NOT applied and a sync_conflict item holds both versions — the CHECK above is what makes '
  '«never last-writer-wins on money-bearing data» impossible to violate quietly.';

-- The record of what a device sent is history: it is written once and never edited beyond
-- being completed, and never deleted (INV-10).
REVOKE DELETE, TRUNCATE ON sync_outbox_receipt, sync_reference_slice FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON sync_outbox_receipt, sync_reference_slice, '
                 'daily_sheet FROM %I', app);
END
$$;

CREATE FUNCTION daily_sheet_touch() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER daily_sheet_touch
  BEFORE UPDATE ON daily_sheet
  FOR EACH ROW EXECUTE FUNCTION daily_sheet_touch();

-- ------------------------------------------------ the pair's forward reference
--
-- `punch_pair.review_item_id` was declared in 0300 without its foreign key because
-- `review_queue_item` is created in 0302. Closing it here rather than leaving a loose TEXT
-- column: an unpaired punch's queue item and the pair a supervisor eventually makes from it
-- are the two halves of one repair, and a dangling id is how the repair history goes quiet.
ALTER TABLE punch_pair
  ADD CONSTRAINT punch_pair_review_item_fk
  FOREIGN KEY (review_item_id) REFERENCES review_queue_item(id);

ALTER TABLE attendance_record
  ADD CONSTRAINT attendance_record_reference_slice_fk
  FOREIGN KEY (reference_slice_id) REFERENCES sync_reference_slice(id);
