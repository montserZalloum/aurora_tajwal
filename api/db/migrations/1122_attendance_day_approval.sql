-- 1122 · the workflow-owned attendance approval predicate (PD-656 / F-11)
--
-- This view supplies the workflow state and the attendance row's own sheet. The final
-- fingerprint comparison stays in TypeScript in attendance-approval-predicate.ts so the
-- canonical SHA-256 encoding has one definition: sheet-fingerprint.ts. Consumers must use
-- that predicate service; `completed` here is a candidate state, not approval by itself.

CREATE OR REPLACE VIEW attendance_day_approval AS
SELECT ar.id AS attendance_record_id,
       ar.legal_entity_id,
       ar.department_id,
       ar.employment_contract_id,
       ar.person_id,
       person.name_ar AS person_name_ar,
       person.master_job_number AS job_no,
       ar.entry_date,
       ar.status AS attendance_status,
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
         WHEN chain.id IS NULL THEN 'no_chain'
         WHEN ds.id IS NULL THEN 'no_sheet'
         WHEN instance.state = 'returned' THEN 'returned'
         WHEN instance.state = 'at_station' THEN 'in_chain'
         WHEN instance.state = 'completed' THEN 'completed'
         ELSE 'unsigned'
       END AS structural_reason
  FROM attendance_record ar
  JOIN department d
    ON d.id = ar.department_id
   AND d.legal_entity_id = ar.legal_entity_id
  JOIN site s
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

COMMENT ON VIEW attendance_day_approval IS
  'PD-656 / F-11: workflow-owned row population and candidate state keyed by each attendance_record department/date. The TypeScript predicate compares current sheet_fingerprint to approved_fingerprint before setting approved=true.';

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT SELECT ON attendance_day_approval TO %I', app);
END
$$;
