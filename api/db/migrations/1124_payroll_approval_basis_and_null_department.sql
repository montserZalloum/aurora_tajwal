-- 1124 · freeze against the approval basis used when a payment run started (PD-656)
--
-- A payment run may freeze only if the approvals for the sheets it priced are still the
-- same approvals captured at start. This immutable tenant-scoped basis closes the
-- edit→re-approve gap: current approval alone cannot make an older run payable.

-- Composite keys let the basis enforce that its run, sheet and approval instance belong to
-- the same legal entity. The ids are already primary keys; these pairs add tenant integrity.
ALTER TABLE payroll_run
  ADD CONSTRAINT payroll_run_id_entity_unique UNIQUE (id, legal_entity_id);

ALTER TABLE daily_sheet
  ADD CONSTRAINT daily_sheet_id_entity_unique UNIQUE (id, legal_entity_id);

ALTER TABLE approval_instance
  ADD CONSTRAINT approval_instance_basis_identity_unique
    UNIQUE (id, legal_entity_id, daily_sheet_id);

CREATE TABLE payroll_run_approval_basis (
  legal_entity_id       TEXT NOT NULL REFERENCES legal_entity(id),
  payroll_run_id        TEXT NOT NULL,
  daily_sheet_id        TEXT NOT NULL,
  approval_instance_id  TEXT NOT NULL,
  approved_fingerprint  TEXT NOT NULL CHECK (length(approved_fingerprint) > 0),
  captured_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (payroll_run_id, daily_sheet_id),
  CONSTRAINT payroll_run_approval_basis_run_entity_fk
    FOREIGN KEY (payroll_run_id, legal_entity_id)
    REFERENCES payroll_run(id, legal_entity_id),
  CONSTRAINT payroll_run_approval_basis_sheet_entity_fk
    FOREIGN KEY (daily_sheet_id, legal_entity_id)
    REFERENCES daily_sheet(id, legal_entity_id),
  CONSTRAINT payroll_run_approval_basis_instance_sheet_fk
    FOREIGN KEY (approval_instance_id, legal_entity_id, daily_sheet_id)
    REFERENCES approval_instance(id, legal_entity_id, daily_sheet_id)
);

CREATE INDEX payroll_run_approval_basis_scope
  ON payroll_run_approval_basis (legal_entity_id, payroll_run_id);

COMMENT ON TABLE payroll_run_approval_basis IS
  'PD-656: immutable per-run evidence of the completed approval instance and content fingerprint for every priced daily sheet. Freeze refuses if current approval evidence differs.';

REVOKE UPDATE, DELETE, TRUNCATE ON payroll_run_approval_basis FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON payroll_run_approval_basis FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON payroll_run_approval_basis TO %I', app);
END
$$;

-- Keep every attendance row in the workflow predicate, including rows whose own department
-- is NULL. Such a row has no daily sheet and is reported as no_department by the TS reader.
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

COMMENT ON VIEW attendance_day_approval IS
  'PD-656 / F-11: all attendance rows remain in the predicate, including records without a department. Row-to-sheet resolution uses each record''s own department/date; the TypeScript predicate compares current sheet_fingerprint to approved_fingerprint before setting approved=true.';
