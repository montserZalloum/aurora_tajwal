-- 0004 · the audit spine: audit_event, reason_code, override, exception_ledger_entry
--
-- AD-3 (evidence) in schema form. Three ideas, kept as three tables because they
-- are three different things and the previous system conflated them:
--
--   audit_event            what happened, to what, by whom, with before and after.
--   override               the ACTION of deviating from a computed value. It has
--                          state, an approver, a mandatory reason, and a money
--                          effect computed and shown BEFORE approval (BR-16).
--   exception_ledger_entry the immutable RECORD of a deviation that took effect.
--
-- Third meeting §5.2 is explicit that the override and the ledger entry are not
-- the same row: an override can be proposed, rejected, approved, applied and
-- later voided, while a ledger entry never changes once written. The verification
-- analysis found roughly two hundred hand-adjusted cells with no trace; those
-- become rows in this table, and RP-3 in phase 8 is a report over it.
--
-- Every table here is append-only for the application role. The REVOKEs are the
-- enforcement; INV-10's test attempts an UPDATE and asserts insufficient_privilege.

-- ---------------------------------------------------------------- reason codes
CREATE TABLE reason_code (
  id                TEXT PRIMARY KEY,
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  domain            TEXT NOT NULL,
  code              TEXT NOT NULL,
  name_ar           TEXT NOT NULL,
  name_en           TEXT,
  requires_note     BOOLEAN NOT NULL DEFAULT false,
  requires_approval BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at        TIMESTAMPTZ,
  UNIQUE (domain, code)
);

COMMENT ON TABLE reason_code IS
  'The closed vocabulary of reasons. A free-text reason is not a reason: it cannot be counted, '
  'reported on, or compared across two hundred exceptions (INV-8).';

-- --------------------------------------------------------------- audit events
-- Partitioned monthly at creation. Retrofitting partitioning onto a table this
-- write-heavy is a downtime event; creating it partitioned costs nothing (PRD §7.4).
-- The partition key must be part of every unique constraint, so the key is (id, at).
CREATE TABLE audit_event (
  id              TEXT NOT NULL,
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id        TEXT,
  actor_role      TEXT,
  realm           TEXT CHECK (realm IN ('staff', 'external')),
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  action          TEXT NOT NULL CHECK (action IN (
                    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
                    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import')),
  before          JSONB,
  after           JSONB,
  reason          TEXT,
  reason_code_id  TEXT REFERENCES reason_code(id),
  ip              INET,
  station         TEXT,
  request_id      TEXT,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);

CREATE INDEX audit_event_entity ON audit_event (entity_type, entity_id, at DESC);
CREATE INDEX audit_event_actor  ON audit_event (actor_id, at DESC);
CREATE INDEX audit_event_action ON audit_event (action, at DESC);

COMMENT ON TABLE audit_event IS
  'Append-only. Reads of person-identifying entities are audited too (action = read), '
  'which is why this table is partitioned from day one rather than when it hurts.';

-- ------------------------------------------------------------------- override
CREATE TABLE "override" (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  subject_ref           JSONB NOT NULL,
  computed_value        JSONB NOT NULL,
  applied_value         JSONB NOT NULL,
  money_effect          NUMERIC(18,4),
  reason_code_id        TEXT NOT NULL REFERENCES reason_code(id),
  note                  TEXT,
  status                TEXT NOT NULL DEFAULT 'proposed'
                          CHECK (status IN ('proposed', 'approved', 'applied', 'rejected', 'void')),
  rule_id               TEXT,
  accounting_period_ref TEXT,
  proposed_by           TEXT NOT NULL,
  proposed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by           TEXT,
  approved_at           TIMESTAMPTZ,
  applied_at            TIMESTAMPTZ,
  rejected_by           TEXT,
  rejected_at           TIMESTAMPTZ,
  voided_by             TEXT,
  voided_at             TIMESTAMPTZ,
  void_reason_code_id   TEXT REFERENCES reason_code(id),

  -- The state machine, as constraints rather than as a service that remembers.
  -- 'applied' without 'approved' is the failure mode the whole entity exists to
  -- prevent, so it is unreachable rather than merely discouraged. Note that a
  -- voided override keeps its approver and its applied_at: voiding reverses the
  -- effect, it does not rewrite the history of the approval.
  CONSTRAINT override_approver_present_once_approved
    CHECK (status NOT IN ('approved', 'applied', 'void')
           OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CONSTRAINT override_no_approver_before_approval
    CHECK (status NOT IN ('proposed', 'rejected')
           OR (approved_by IS NULL AND approved_at IS NULL)),
  CONSTRAINT override_applied_has_time
    CHECK (status <> 'applied' OR applied_at IS NOT NULL),
  CONSTRAINT override_rejected_has_rejector
    CHECK ((status = 'rejected') = (rejected_by IS NOT NULL AND rejected_at IS NOT NULL)),
  CONSTRAINT override_void_has_voider
    CHECK ((status = 'void') = (voided_by IS NOT NULL AND voided_at IS NOT NULL))
);

CREATE INDEX override_status  ON "override" (status, proposed_at DESC);
CREATE INDEX override_subject ON "override" USING gin (subject_ref jsonb_path_ops);

COMMENT ON TABLE "override" IS
  'BR-16, the Kayed rule: every deviation is a reasoned, logged decision. This is the '
  'action, with state and an approver; exception_ledger_entry is the record it leaves.';
COMMENT ON COLUMN "override".money_effect IS
  'Computed and stored BEFORE approval, so the approver sees what the deviation costs.';

-- --------------------------------------------------------- exceptions ledger
CREATE TABLE exception_ledger_entry (
  id              TEXT PRIMARY KEY,
  override_id     TEXT NOT NULL REFERENCES "override"(id),
  kind            TEXT NOT NULL CHECK (kind IN ('applied', 'reversal')),
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id        TEXT NOT NULL,
  subject_ref     JSONB NOT NULL,
  computed_value  JSONB NOT NULL,
  applied_value   JSONB NOT NULL,
  delta           NUMERIC(18,4),
  reason_code_id  TEXT NOT NULL REFERENCES reason_code(id),
  note            TEXT,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id)
);

CREATE INDEX exception_ledger_entry_override ON exception_ledger_entry (override_id, at);
CREATE INDEX exception_ledger_entry_at       ON exception_ledger_entry (at DESC);

COMMENT ON TABLE exception_ledger_entry IS
  'Immutable evidence (third meeting §5.2). Written by a trigger when an override is '
  'applied, and again on void with the reversal. Never updated, never deleted.';

-- ------------------------------------------------- append-only, by privilege
-- These four tables record what happened. A row that can be edited afterwards is
-- not a record of what happened.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_event            FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON exception_ledger_entry FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON audit_event FROM %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON exception_ledger_entry FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON audit_event TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON exception_ledger_entry TO %I', app);
END
$$;
