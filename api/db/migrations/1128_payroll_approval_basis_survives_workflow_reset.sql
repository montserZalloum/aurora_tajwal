-- 1128 · payroll approval basis is historical run evidence, not a live workflow FK
--
-- P6's dev/QA reset deliberately clears approval_instance rows after the P5 walk has
-- produced frozen payment runs. The basis is append-only evidence of what was approved
-- at run start, so it must survive that reset independently of the live workflow row.
-- Run and sheet composite FKs continue to enforce tenant ownership; the captured instance
-- id and fingerprint remain immutable values in the basis row.

ALTER TABLE payroll_run_approval_basis
  DROP CONSTRAINT payroll_run_approval_basis_instance_sheet_fk;

ALTER TABLE approval_instance
  DROP CONSTRAINT approval_instance_basis_identity_unique;

COMMENT ON TABLE payroll_run_approval_basis IS
  'PD-656: immutable, tenant-scoped evidence of the completed approval instance id and content fingerprint for every priced daily sheet. The captured instance id is historical and survives deliberate workflow-table resets; freeze compares it with the current live instance.';
