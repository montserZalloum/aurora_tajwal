-- 0602 · attendance_record grows a chain position (PD-452)
--
-- Spec §1.1 (trailer), §2.2, §2.4. PD-452: status takes the four values §2.2 names —
-- captured · in_chain · approved · reopened — replacing 0301's six. 0301's
-- supervisor_signed/client_approved/hr_approved/payroll_intake/rejected were never
-- written by any phase (the signed states live on daily_sheet instead), so no backfill
-- is needed — asserted below, not assumed.

DO $$
DECLARE bad_count INTEGER;
BEGIN
  SELECT count(*) INTO bad_count FROM attendance_record WHERE status <> 'captured';
  IF bad_count > 0 THEN
    RAISE EXCEPTION
      'PD-452 assumes every existing attendance_record.status is ''captured'' — % row(s) '
      'are not. 0602 cannot swap the CHECK without a backfill plan for them.', bad_count;
  END IF;
END
$$;

ALTER TABLE attendance_record DROP CONSTRAINT attendance_record_status_check;

ALTER TABLE attendance_record ADD CONSTRAINT attendance_record_status_check
  CHECK (status IN ('captured', 'in_chain', 'approved', 'reopened'));

COMMENT ON COLUMN attendance_record.status IS
  'PD-452, spec §2.2: captured → in_chain → approved | reopened. A rejected record has '
  'no status of its own — it is in_chain at the previous station, or captured when the '
  'station was the first. current_station_id carries the position; this column carries '
  'the phase.';

-- current_station_id (0301) gains the FK 0301's own comment deferred to this phase.
ALTER TABLE attendance_record ADD CONSTRAINT attendance_record_current_station_fk
  FOREIGN KEY (current_station_id) REFERENCES approval_station(id);

ALTER TABLE attendance_record
  ADD COLUMN current_station_since TIMESTAMPTZ,
  ADD COLUMN escalated_at          TIMESTAMPTZ;

COMMENT ON COLUMN attendance_record.current_station_since IS
  'Spec §2.2: set when the subject enters a station. Drives the SLA escalation job '
  '(§2.6, turnaround_sla_hours) and the queue''s own ageing display.';
COMMENT ON COLUMN attendance_record.escalated_at IS
  'Spec §2.6: set once by the SLA job when turnaround_sla_hours is breached, so the '
  'job does not re-notify the same breach every 15 minutes.';

-- §2.4: "payroll_eligible … the client item''s state is not in that expression, by
-- construction." The expression below is the whole proof — M2 pins that it never
-- mentions client_approval.
ALTER TABLE attendance_record
  ADD COLUMN payroll_eligible BOOLEAN GENERATED ALWAYS AS (status = 'approved') STORED;

COMMENT ON COLUMN attendance_record.payroll_eligible IS
  'Spec §2.4 (FR-WFL-4), PD-453. True when every HOLDING station up to payroll_intake '
  'approved. Generated from status ALONE — never from client_approval.state — so '
  'payroll proceeds with client approval outstanding by construction, not by a service '
  'remembering not to join the wrong table. PD-453: phase 5''s run does not yet filter '
  'on this column; that wiring is a phase-5 follow-up.';

-- The position and the phase travel together: a station only while in_chain.
ALTER TABLE attendance_record ADD CONSTRAINT attendance_record_station_matches_status
  CHECK ((status = 'in_chain') = (current_station_id IS NOT NULL));

CREATE INDEX attendance_record_station_queue
  ON attendance_record (current_station_id, department_id, entry_date);

-- attendance_record_touch() (0301:308-336) bumps `version` on the columns that change
-- "what the record SAYS" — device_seconds, entry_date, employment_contract_id,
-- manual_in_at, manual_out_at, source_flag, status — deliberately excluding
-- payable_seconds (a derived recompute must not manufacture an offline sync_conflict).
--
-- current_station_id is added to that list: it is the record's POSITION, the same kind
-- of fact status already is, and a tablet that queued a command against an older
-- station has exactly the same "changed under me" problem §2.15 exists to catch.
--
-- current_station_since and escalated_at are deliberately NOT added: the former is
-- pure metadata that moves in lockstep with current_station_id (so it would only ever
-- double-count the same change), and the latter is written by the unattended SLA job
-- (§2.6) — bumping the version there would turn every escalation tick into a spurious
-- sync_conflict for a tablet that queued nothing new.
CREATE OR REPLACE FUNCTION attendance_record_touch() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.device_seconds  IS DISTINCT FROM OLD.device_seconds
     OR NEW.entry_date     IS DISTINCT FROM OLD.entry_date
     OR NEW.employment_contract_id IS DISTINCT FROM OLD.employment_contract_id
     OR NEW.manual_in_at   IS DISTINCT FROM OLD.manual_in_at
     OR NEW.manual_out_at  IS DISTINCT FROM OLD.manual_out_at
     OR NEW.source_flag    IS DISTINCT FROM OLD.source_flag
     OR NEW.status         IS DISTINCT FROM OLD.status
     OR NEW.current_station_id IS DISTINCT FROM OLD.current_station_id
  THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION attendance_record_touch() IS
  'PD-111, extended by 0602 (spec §2.2/§2.4): current_station_id — the chain POSITION —'
  ' now bumps version alongside status, for the same offline-conflict reason. '
  'current_station_since and escalated_at deliberately do not: see 0602''s comment.';
