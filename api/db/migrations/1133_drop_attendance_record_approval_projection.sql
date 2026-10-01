-- 1133 · retire the temporary attendance_record approval projection (PD-656 / PD-657)
--
-- Approval state lives only on daily_sheet/approval_instance. The workflow-owned predicate
-- resolves each record's own department/date and checks the current content fingerprint.
-- Billing, payroll, rostering and portals now read that predicate or the instance directly.

CREATE OR REPLACE FUNCTION attendance_record_touch() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.device_seconds  IS DISTINCT FROM OLD.device_seconds
     OR NEW.entry_date     IS DISTINCT FROM OLD.entry_date
     OR NEW.employment_contract_id IS DISTINCT FROM OLD.employment_contract_id
     OR NEW.manual_in_at   IS DISTINCT FROM OLD.manual_in_at
     OR NEW.manual_out_at  IS DISTINCT FROM OLD.manual_out_at
     OR NEW.source_flag    IS DISTINCT FROM OLD.source_flag
  THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION attendance_record_touch() IS
  'PD-111: bumps version only when the attendance record''s own source facts change. Approval state and station position live on daily_sheet and approval_instance.';

DROP VIEW attendance_day_approval;

ALTER TABLE attendance_record
  DROP CONSTRAINT IF EXISTS attendance_record_station_matches_status,
  DROP CONSTRAINT IF EXISTS attendance_record_current_station_fk,
  DROP CONSTRAINT IF EXISTS attendance_record_status_check;

DROP INDEX IF EXISTS attendance_record_station_queue;

ALTER TABLE attendance_record
  DROP COLUMN IF EXISTS current_station_id,
  DROP COLUMN IF EXISTS current_station_since,
  DROP COLUMN IF EXISTS escalated_at,
  DROP COLUMN IF EXISTS status;

CREATE VIEW attendance_day_approval AS
SELECT ar.id AS attendance_record_id,
       ar.legal_entity_id,
       ar.department_id,
       ar.employment_contract_id,
       ar.person_id,
       person.name_ar AS person_name_ar,
       person.master_job_number AS job_no,
       ar.entry_date,
       ds.id AS daily_sheet_id,
       ds.status AS daily_sheet_status,
       chain.id AS effective_client_chain_id,
       instance.id AS approval_instance_id,
       instance.state AS instance_state,
       instance.current_station_id,
       instance.current_station_since,
       instance.approved_fingerprint,
       station_role.name_ar AS current_station_name_ar,
       CASE
         WHEN ar.department_id IS NULL THEN 'no_department'
         WHEN chain.id IS NULL THEN 'no_chain'
         WHEN ds.id IS NULL THEN 'no_sheet'
         WHEN instance.state = 'returned' THEN 'returned'
         WHEN instance.state = 'at_station' THEN 'in_chain'
         WHEN instance.state = 'completed' THEN 'completed'
         ELSE 'unsigned'
       END AS structural_reason,
       d.name_ar AS department_name_ar
  FROM attendance_record ar
  LEFT JOIN department d
    ON d.id = ar.department_id
   AND d.legal_entity_id = ar.legal_entity_id
  LEFT JOIN site s
    ON s.id = d.site_id
   AND s.legal_entity_id = ar.legal_entity_id
  JOIN person ON person.id = ar.person_id
  LEFT JOIN daily_sheet ds
    ON ds.legal_entity_id = ar.legal_entity_id
   AND ds.department_id = ar.department_id
   AND ds.sheet_date = ar.entry_date
  LEFT JOIN LATERAL (
    SELECT ac.id
      FROM approval_chain ac
     WHERE ac.legal_entity_id = ar.legal_entity_id
       AND ac.scope_kind = 'client'
       AND ac.scope_ref = s.client_id
       AND ac.valid_from <= ar.entry_date
       AND (ac.valid_to IS NULL OR ar.entry_date < ac.valid_to)
     ORDER BY ac.valid_from DESC, ac.id
     LIMIT 1
  ) chain ON true
  LEFT JOIN LATERAL (
    SELECT ai.id, ai.state, ai.current_station_id, ai.current_station_since,
           ai.approved_fingerprint
      FROM approval_instance ai
     WHERE ai.legal_entity_id = ar.legal_entity_id
       AND ai.daily_sheet_id = ds.id
       AND ai.state <> 'superseded'
     ORDER BY ai.cycle DESC
     LIMIT 1
  ) instance ON true
  LEFT JOIN approval_station station ON station.id = instance.current_station_id
  LEFT JOIN role station_role ON station_role.id = station.role_id;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT SELECT ON attendance_day_approval TO %I', app);
END
$$;

COMMENT ON VIEW attendance_day_approval IS
  'PD-656 / F-11: all attendance rows remain in the predicate, including records without a department. Row-to-sheet resolution uses each record''s own department/date; the TypeScript predicate compares current sheet_fingerprint to approved_fingerprint before setting approved=true.';
