-- 1191 · attendance approval chains per department, site or client (PD-720)
--
-- A daily sheet follows the most specific chain valid on its date: department, then site,
-- then client. A more specific chain replaces the inherited one completely. Every SQL path
-- that needs "the chain for a department-day" calls attendance_effective_chain_id(); the
-- ladder is written here once and nowhere else.

-- Every chain is an attendance chain now. A legal_entity or work_package chain would be
-- matched by no caller, so refuse to narrow the CHECK over one rather than drop it silently.
DO $$
DECLARE stray BIGINT;
BEGIN
  SELECT count(*) INTO stray
    FROM approval_chain
   WHERE scope_kind NOT IN ('client', 'site', 'department');
  IF stray > 0 THEN
    RAISE EXCEPTION 'approval_chain has % row(s) outside client/site/department scope; resolve them before 1191 (PD-720)', stray;
  END IF;
END
$$;

ALTER TABLE approval_chain DROP CONSTRAINT approval_chain_scope_kind_check;
ALTER TABLE approval_chain ADD CONSTRAINT approval_chain_scope_kind_check
  CHECK (scope_kind IN ('client', 'site', 'department'));

-- Removing a chain is archiving it (PD-720 §3; no hard delete anywhere, INV-10). An archived
-- version stops resolving and frees its dates, so the overlap rule below ignores it.
ALTER TABLE approval_chain
  ADD COLUMN archived_at TIMESTAMPTZ NULL,
  ADD COLUMN archived_by TEXT NULL,
  ADD CONSTRAINT approval_chain_archive_stamp_check CHECK ((archived_at IS NULL) = (archived_by IS NULL));

ALTER TABLE approval_chain DROP CONSTRAINT approval_chain_no_overlap;
ALTER TABLE approval_chain ADD CONSTRAINT approval_chain_no_overlap
  EXCLUDE USING gist (
    legal_entity_id WITH =,
    scope_kind WITH =,
    scope_ref WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  ) WHERE (archived_at IS NULL);

-- The chain valid on p_date for one department: its own department chain, else its site's,
-- else its client's. Each level is a dated, half-open [valid_from, valid_to) match over the
-- live (not archived) chains. Two live versions of one scope never overlap
-- (approval_chain_no_overlap), so ORDER BY only breaks ties deterministically. Returns NULL
-- when no level has a chain.
CREATE OR REPLACE FUNCTION attendance_effective_chain_id(p_legal_entity_id TEXT, p_department_id TEXT, p_date DATE)
RETURNS TEXT
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT ac.id
    FROM public.approval_chain ac
    LEFT JOIN public.department d
      ON d.id = p_department_id
     AND d.legal_entity_id = p_legal_entity_id
    LEFT JOIN public.site s
      ON s.id = d.site_id
     AND s.legal_entity_id = p_legal_entity_id
   WHERE ac.legal_entity_id = p_legal_entity_id
     AND ac.archived_at IS NULL
     AND ac.valid_from <= p_date
     AND (ac.valid_to IS NULL OR p_date < ac.valid_to)
     AND (
       (ac.scope_kind = 'department' AND ac.scope_ref = p_department_id)
       OR (ac.scope_kind = 'site' AND ac.scope_ref = d.site_id)
       OR (ac.scope_kind = 'client' AND ac.scope_ref = s.client_id)
     )
   ORDER BY CASE ac.scope_kind WHEN 'department' THEN 1 WHEN 'site' THEN 2 ELSE 3 END,
            ac.valid_from DESC,
            ac.id
   LIMIT 1
$$;

COMMENT ON FUNCTION attendance_effective_chain_id(TEXT, TEXT, DATE) IS
  'PD-720: the attendance approval chain a department''s daily sheet follows on a date: department, else site, else client. A more specific chain replaces the inherited one completely. NULL when no level has a chain valid on that date.';

DO $$
DECLARE app TEXT := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION attendance_effective_chain_id(TEXT, TEXT, DATE) TO %I', app);
END
$$;

-- Recreated, not replaced: the chain column is renamed from effective_client_chain_id to
-- effective_chain_id, and CREATE OR REPLACE VIEW cannot rename a column. Every other column
-- is the 1133 definition unchanged. The site join is gone because the function reads it.
DROP VIEW attendance_day_approval;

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
       chain.id AS effective_chain_id,
       instance.id AS approval_instance_id,
       instance.state AS instance_state,
       instance.current_station_id,
       instance.current_station_since,
       instance.approved_fingerprint,
       station_role.name_ar AS current_station_name_ar,
       -- A live instance keeps its pinned chain (PD-720 §2): today's configuration decides
       -- `no_chain` only for a day with no instance.
       CASE
         WHEN ar.department_id IS NULL THEN 'no_department'
         WHEN instance.id IS NULL AND chain.id IS NULL THEN 'no_chain'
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
  JOIN person ON person.id = ar.person_id
  LEFT JOIN daily_sheet ds
    ON ds.legal_entity_id = ar.legal_entity_id
   AND ds.department_id = ar.department_id
   AND ds.sheet_date = ar.entry_date
  LEFT JOIN LATERAL (
    SELECT attendance_effective_chain_id(ar.legal_entity_id, ar.department_id, ar.entry_date) AS id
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
  'PD-656 / F-11: all attendance rows remain in the predicate, including records without a department. Row-to-sheet resolution uses each record''s own department/date; effective_chain_id is the PD-720 chain for that day. The TypeScript predicate compares current sheet_fingerprint to approved_fingerprint before setting approved=true.';
