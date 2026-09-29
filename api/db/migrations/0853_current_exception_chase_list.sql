-- T18-W-205: keep the unexplained chase list on the currently applied override only.
CREATE OR REPLACE VIEW rm_fixed_exceptions_ledger AS
SELECT r.legal_entity_id, r.client_id, r.site_id, r.department_id, r.work_package_id,
       r.id, r.override_id, r.kind, r.at, r.actor_id, r.person_id, r.subject_ref,
       r.computed_value, r.applied_value, r.delta, r.reason_code_id, r.note,
       COALESCE(o.status = 'applied' AND r.kind = 'applied', false) AS chase_current
  FROM rm_exception_ledger r
  LEFT JOIN "override" o ON o.id = r.override_id AND o.legal_entity_id = r.legal_entity_id;

COMMENT ON VIEW rm_fixed_exceptions_ledger IS
  'Phase 8 fixed exception ledger projection; chase_current marks only an applied entry whose override remains applied.';
COMMENT ON COLUMN rm_fixed_exceptions_ledger.chase_current IS
  'T18-W-205: true only for an applied ledger entry whose override is still applied; reversals and voided entries stay in the full ledger but leave the chase list.';
