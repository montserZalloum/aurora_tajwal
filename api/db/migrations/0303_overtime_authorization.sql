-- 0303 · overtime authorisation, and the document that makes it exist
--
-- PRD v1.1 FR-ATT-6 [C], §5.3.8, third meeting §1.2, phase-3 spec §1.2 and §2.14.
--
-- ABSENT FROM v1.0 ENTIRELY. Without this table every overtime hour in the system is
-- ungated, and the corpus says what that costs at the observed rate: 2,586 hours at
-- Cementra and 385.5 at JPMC across two months, none of them carrying an authorisation.
--
-- «الوقت الإضافي يُعتمد فقط بمستند مساند» — overtime is approved ONLY with an attached
-- supporting document. So `document_key` is NOT NULL BY SCHEMA (PRD-INV-21). An
-- authorisation without its document cannot be inserted, cannot be created by a service
-- that forgot, and cannot arrive through a migration or a seed. The object is stored FIRST
-- and the row SECOND, inside one transaction, so a failed store leaves no row and a
-- rolled-back row leaves an orphan object rather than an unsupported approval.
--
-- SEGREGATION. `requested_by <> authorised_by` is a CHECK, not a service rule (§7.3): the
-- one control that stops a supervisor approving their own overtime cannot live in the same
-- place as the code that would be bypassing it.
--
-- THE GATE HAS A DATE. PD-13 / third meeting §5.1: the requirement applies from go-live, and
-- historical months are exempt — otherwise the parallel run would refuse 2,971 hours the
-- customer actually paid. `legal_entity.ot_authorization_gate_from` is that date, NULL means
-- the gate is off everywhere, and `resolvePolicy` returns `not_required` with the trace
-- reason `pre_gate_date` below it. That is an exemption that SAYS SO, which is the
-- difference between a parallel run that reconciles and a control that was quietly skipped.

ALTER TABLE legal_entity
  ADD COLUMN ot_authorization_gate_from DATE;

COMMENT ON COLUMN legal_entity.ot_authorization_gate_from IS
  'PD-13, third meeting §5.1. The date from which FR-ATT-6''s authorisation gate applies. '
  'NULL = off everywhere (pre-go-live), and an entry_date before it resolves to '
  'not_required with trace reason `pre_gate_date`. Set at go-live, and the change is '
  'audited: it is the moment 2,971 corpus hours stop being exempt.';

CREATE TABLE overtime_authorization (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  scope_kind         TEXT NOT NULL
                       CHECK (scope_kind IN ('person_day', 'person_period',
                                             'contract_period', 'department_period',
                                             'work_package')),
  -- The id the scope names: a person, a contract, a department, a work package. Typed by
  -- scope_kind rather than by five nullable foreign keys, because five columns of which
  -- exactly one may be set is a constraint nobody writes and everybody assumes.
  scope_ref          TEXT NOT NULL,
  -- Third meeting §1.2: the department the authorisation is RECOGNISED for. A
  -- person-scoped authorisation still names one, because recognition is configured per
  -- department (`ot_authorization` rule) and an authorisation that names no department
  -- cannot be checked against it.
  department_id      TEXT NOT NULL REFERENCES department(id),
  from_date          DATE NOT NULL,
  to_date            DATE NOT NULL,
  hours_ceiling      NUMERIC(10, 2) CHECK (hours_ceiling IS NULL OR hours_ceiling > 0),
  -- Ceiling accounting, written by phase 4's classify. Seconds, like every duration here.
  consumed_seconds   INTEGER NOT NULL DEFAULT 0 CHECK (consumed_seconds >= 0),

  -- PRD-INV-21. The «مستند مساند». NOT NULL is the invariant; the foreign key is what makes
  -- «the object exists» checkable rather than a string somebody typed.
  document_key       TEXT NOT NULL REFERENCES stored_object(key),

  reason_code_id     TEXT NOT NULL REFERENCES reason_code(id),
  requested_by       TEXT NOT NULL,
  authorised_by      TEXT NOT NULL,
  authorised_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  note               TEXT,

  status             TEXT NOT NULL DEFAULT 'authorised'
                       CHECK (status IN ('authorised', 'revoked', 'expired')),
  revoked_by         TEXT,
  revoked_at         TIMESTAMPTZ,
  revoke_reason_code_id TEXT REFERENCES reason_code(id),
  revoke_note           TEXT,

  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT overtime_authorization_period CHECK (from_date <= to_date),
  -- §7.3 segregation of duties. The one control that stops a man approving his own hours.
  CONSTRAINT overtime_authorization_segregation CHECK (requested_by <> authorised_by),
  CONSTRAINT overtime_authorization_revoked_is_complete CHECK (
    status <> 'revoked'
    OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL
        AND revoke_reason_code_id IS NOT NULL)),
  -- All THREE revocation columns travel together. Without the third, an `authorised` row can
  -- carry a revoke reason with no revoker and no time — a row that reads as «somebody meant
  -- to revoke this» and is live.
  CONSTRAINT overtime_authorization_live_is_clean CHECK (
    status = 'revoked'
    OR (revoked_by IS NULL AND revoked_at IS NULL AND revoke_reason_code_id IS NULL)),
  -- A department-scoped authorisation stores its department twice — once as the scope's
  -- referent and once as the department it is recognised in. The sibling of
  -- `person_day_is_one_day`: two columns for one fact, and nothing making them agree is how
  -- coverage silently reads the wrong one.
  CONSTRAINT overtime_authorization_department_scope_agrees CHECK (
    scope_kind <> 'department_period' OR scope_ref = department_id),
  -- A person_day authorisation covers ONE day. Anything else is a period authorisation
  -- wearing the wrong kind, and the coverage function would silently cover a week.
  CONSTRAINT overtime_authorization_person_day_is_one_day CHECK (
    scope_kind <> 'person_day' OR from_date = to_date),
  CONSTRAINT overtime_authorization_ceiling_not_exceeded CHECK (
    hours_ceiling IS NULL OR consumed_seconds <= (hours_ceiling * 3600)::int)
);

CREATE INDEX overtime_authorization_scope
  ON overtime_authorization (scope_kind, scope_ref, from_date, to_date)
  WHERE status = 'authorised';
CREATE INDEX overtime_authorization_department
  ON overtime_authorization (department_id, from_date, to_date)
  WHERE status = 'authorised';
CREATE INDEX overtime_authorization_document ON overtime_authorization (document_key);

COMMENT ON TABLE overtime_authorization IS
  'FR-ATT-6 [C], v1.1. «Out-of-roster attendance is not auto-counted; overtime is approved '
  'ONLY with an attached supporting document.» document_key NOT NULL is PRD-INV-21 as a '
  'schema fact: an unsupported authorisation is not a row this database can hold. The '
  'corpus exposure at the observed rate is 2,586 h (Cementra) + 385.5 h (JPMC) in two '
  'months, all of it ungated before this table existed.';
COMMENT ON COLUMN overtime_authorization.document_key IS
  'PRD-INV-21. The object is written to the store FIRST and this row SECOND, in one '
  'transaction: a failed store leaves no row, and a rolled-back row leaves an unreferenced '
  'object, which is the recoverable half of the two. `inv-21.spec.ts` attempts the INSERT '
  'without it and asserts the database refuses.';
COMMENT ON COLUMN overtime_authorization.consumed_seconds IS
  'Ceiling accounting, written by phase 4''s classify as it prices hours against this '
  'authorisation. The CHECK is what makes a ceiling a ceiling rather than a note.';
COMMENT ON COLUMN overtime_authorization.department_id IS
  'Third meeting §1.2: recognition is configured PER DEPARTMENT through the '
  '`ot_authorization` rule kind (required · required_above_threshold · not_required), so '
  'every authorisation names the department it is recognised in — including a person-scoped '
  'one.';

-- Revocation is a status change; an authorisation is never deleted (INV-10). And nothing
-- but revocation and ceiling accounting may move: the document, the scope, the period and
-- the two actors are what an auditor reads a year later.
REVOKE DELETE, TRUNCATE ON overtime_authorization FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON overtime_authorization FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON overtime_authorization TO %I', app);
  -- `revoke_note` is here and `note` is not: the creation note is written once with the row,
  -- and an authorisation's own terms are what an auditor reads a year later.
  EXECUTE format('GRANT UPDATE (status, revoked_by, revoked_at, revoke_reason_code_id, '
                 'revoke_note, consumed_seconds) ON overtime_authorization TO %I', app);
END
$$;
