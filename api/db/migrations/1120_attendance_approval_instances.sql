-- 1120 · daily-sheet approval routing (PD-650…PD-659)
--
-- Attendance approvals move from one workflow position per worker-day to one
-- dated, client-configured path per signed department/day sheet. Nothing is
-- back-filled: F-3 says this is a development-only model reset.

ALTER TABLE approval_chain DROP COLUMN client_approval_enabled;

ALTER TABLE approval_station
  ADD COLUMN required BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE approval_station
  DROP CONSTRAINT approval_station_client_rep_no_hold,
  DROP CONSTRAINT approval_station_station_kind_check;

ALTER TABLE approval_station
  ADD CONSTRAINT approval_station_station_kind_check
    CHECK (station_kind IN ('preparer', 'supervisor', 'client_rep', 'hr', 'payroll_intake', 'custom'));

COMMENT ON COLUMN approval_station.required IS
  'PD-652 (F-4): required stations cannot be skipped by attendance routing.';
COMMENT ON COLUMN approval_station.holds_subject IS
  'PD-650 / PD-653: every attendance station, including client_rep, holds the daily sheet.';

CREATE TABLE approval_instance (
  id                       TEXT PRIMARY KEY,
  legal_entity_id          TEXT NOT NULL DEFAULT default_legal_entity_id()
                             REFERENCES legal_entity(id),
  daily_sheet_id           TEXT NOT NULL REFERENCES daily_sheet(id),
  chain_id                 TEXT NOT NULL REFERENCES approval_chain(id),
  cycle                    INTEGER NOT NULL CHECK (cycle >= 1),
  state                    TEXT NOT NULL CHECK (state IN ('at_station', 'returned', 'completed', 'superseded')),
  current_station_id       TEXT REFERENCES approval_station(id),
  current_station_since    TIMESTAMPTZ,
  escalated_at             TIMESTAMPTZ,
  submitted_fingerprint    TEXT NOT NULL,
  approved_fingerprint     TEXT,
  started_by               TEXT NOT NULL REFERENCES user_account(id),
  started_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at             TIMESTAMPTZ,
  CONSTRAINT approval_instance_position_matches_state CHECK (
    (state IN ('at_station', 'returned')) = (current_station_id IS NOT NULL)
  ),
  CONSTRAINT approval_instance_completion_matches_state CHECK (
    (state <> 'completed' OR (completed_at IS NOT NULL AND approved_fingerprint IS NOT NULL))
    AND (state NOT IN ('at_station', 'returned') OR (completed_at IS NULL AND approved_fingerprint IS NULL))
  ),
  UNIQUE (daily_sheet_id, cycle),
  UNIQUE (id, legal_entity_id)
);

CREATE UNIQUE INDEX approval_instance_one_current_per_sheet
  ON approval_instance (daily_sheet_id)
  WHERE state <> 'superseded';
CREATE INDEX approval_instance_station_queue
  ON approval_instance (current_station_id, current_station_since)
  WHERE state IN ('at_station', 'returned');
CREATE INDEX approval_instance_entity_sheet
  ON approval_instance (legal_entity_id, daily_sheet_id, cycle DESC);

COMMENT ON TABLE approval_instance IS
  'PD-650/633/634: one pinned-chain attendance approval instance per daily sheet and cycle; the path is stored in approval_instance_step.';

ALTER TABLE approval_action
  DROP CONSTRAINT approval_action_subject_kind_check,
  DROP CONSTRAINT approval_action_station_required,
  ADD COLUMN instance_id TEXT REFERENCES approval_instance(id),
  ADD COLUMN group_id TEXT,
  ADD COLUMN carried BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE approval_action
  ADD CONSTRAINT approval_action_subject_kind_check
    CHECK (subject_kind IN ('attendance_record', 'daily_sheet', 'accounting_period', 'leave_request', 'advance')),
  ADD CONSTRAINT approval_action_station_required
    CHECK ((subject_kind IN ('attendance_record', 'daily_sheet')) = (station_id IS NOT NULL)),
  ADD CONSTRAINT approval_action_daily_sheet_instance
    CHECK ((subject_kind = 'daily_sheet') = (instance_id IS NOT NULL)),
  ADD CONSTRAINT approval_action_daily_sheet_group
    CHECK (subject_kind <> 'daily_sheet' OR group_id IS NOT NULL),
  ADD CONSTRAINT approval_action_carried_is_approval
    CHECK (NOT carried OR decision = 'approve'),
  ADD CONSTRAINT approval_action_instance_entity_fk
    FOREIGN KEY (instance_id, legal_entity_id) REFERENCES approval_instance(id, legal_entity_id);

ALTER TABLE approval_action DROP CONSTRAINT approval_action_decision_check;
ALTER TABLE approval_action ADD CONSTRAINT approval_action_decision_check
  CHECK (decision IN ('approve', 'reject', 'reopen', 'propose', 'withdraw', 'submit'));

CREATE INDEX approval_action_instance ON approval_action (instance_id, at, station_id)
  WHERE instance_id IS NOT NULL;

COMMENT ON COLUMN approval_action.instance_id IS 'PD-650: daily-sheet approval instance for attendance routing.';
COMMENT ON COLUMN approval_action.group_id IS 'PD-655: path group satisfied by one physical approval.';
COMMENT ON COLUMN approval_action.carried IS 'PD-655: this station approval was carried through by the sender.';

CREATE TABLE approval_instance_step (
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  instance_id             TEXT NOT NULL REFERENCES approval_instance(id),
  ordinal                 INTEGER NOT NULL CHECK (ordinal >= 1),
  station_id              TEXT NOT NULL REFERENCES approval_station(id),
  group_id                TEXT NOT NULL,
  entered_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  entered_by_action_id    TEXT NOT NULL REFERENCES approval_action(id),
  popped_at               TIMESTAMPTZ,
  popped_by_action_id     TEXT REFERENCES approval_action(id),
  PRIMARY KEY (instance_id, ordinal),
  CONSTRAINT approval_instance_step_pop_pair CHECK ((popped_at IS NULL) = (popped_by_action_id IS NULL)),
  CONSTRAINT approval_instance_step_instance_entity_fk
    FOREIGN KEY (instance_id, legal_entity_id) REFERENCES approval_instance(id, legal_entity_id)
);

CREATE INDEX approval_instance_step_active
  ON approval_instance_step (instance_id, ordinal DESC)
  WHERE popped_at IS NULL;
CREATE INDEX approval_instance_step_group
  ON approval_instance_step (instance_id, group_id, ordinal);

CREATE TABLE approval_sheet_snapshot (
  instance_id       TEXT NOT NULL REFERENCES approval_instance(id),
  action_id         TEXT NOT NULL REFERENCES approval_action(id),
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id()
                      REFERENCES legal_entity(id),
  fingerprint       TEXT NOT NULL,
  rows              JSONB NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
  captured_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, action_id),
  UNIQUE (action_id),
  CONSTRAINT approval_sheet_snapshot_instance_entity_fk
    FOREIGN KEY (instance_id, legal_entity_id) REFERENCES approval_instance(id, legal_entity_id)
);

COMMENT ON TABLE approval_sheet_snapshot IS
  'PD-655/639: immutable sheet contents and stable fingerprint captured at every hand-over and completion.';

CREATE TABLE approval_instance_event (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL DEFAULT default_legal_entity_id()
                        REFERENCES legal_entity(id),
  instance_id         TEXT NOT NULL REFERENCES approval_instance(id),
  cycle               INTEGER NOT NULL CHECK (cycle >= 1),
  event_type          TEXT NOT NULL CHECK (event_type IN
                        ('changed_after_submit', 'change_reconciled', 'approval_invalidated')),
  actor_id            TEXT REFERENCES user_account(id),
  source              TEXT NOT NULL CHECK (source IN ('user', 'job')),
  reason_code_id      TEXT REFERENCES reason_code(id),
  details             JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_instance_event_instance_entity_fk
    FOREIGN KEY (instance_id, legal_entity_id) REFERENCES approval_instance(id, legal_entity_id)
);

CREATE INDEX approval_instance_event_history
  ON approval_instance_event (instance_id, created_at DESC);

-- Evidence and snapshots are append-only. Instance state is mutable; a path
-- step may only be popped once, without changing its identity or entry data.
REVOKE UPDATE, DELETE, TRUNCATE ON approval_sheet_snapshot, approval_instance_event FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON approval_instance_step FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON approval_action FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_action TO %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON approval_sheet_snapshot FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_sheet_snapshot TO %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON approval_instance_event FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_instance_event TO %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON approval_instance_step FROM %I', app);
  EXECUTE format('REVOKE UPDATE ON approval_instance_step FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_instance_step TO %I', app);
  EXECUTE format('GRANT UPDATE (popped_at, popped_by_action_id) ON approval_instance_step TO %I', app);
END
$$;

CREATE OR REPLACE FUNCTION approval_instance_step_pop_once() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
BEGIN
  IF OLD.popped_at IS NOT NULL
     OR NEW.instance_id IS DISTINCT FROM OLD.instance_id
     OR NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
     OR NEW.ordinal IS DISTINCT FROM OLD.ordinal
     OR NEW.station_id IS DISTINCT FROM OLD.station_id
     OR NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.entered_at IS DISTINCT FROM OLD.entered_at
     OR NEW.entered_by_action_id IS DISTINCT FROM OLD.entered_by_action_id
     OR NEW.popped_at IS NULL
     OR NEW.popped_by_action_id IS NULL
  THEN
    RAISE EXCEPTION 'approval_instance_step may only be popped once'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER approval_instance_step_pop_once
  BEFORE UPDATE ON approval_instance_step
  FOR EACH ROW EXECUTE FUNCTION approval_instance_step_pop_once();
