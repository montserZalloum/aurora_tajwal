-- 0601 · approval chains and stations — the workflow's shape (PD-450…PD-454)
--
-- Phase-6 spec §1.1 (PRD §3.2.8, lines 853–868); DECISIONS.md PD-450…PD-457 override the
-- spec text where they differ, per the opening rulings this migration builds on.
--
-- SCHEMA ONLY. Nothing in api/src reads or writes these tables yet — no service, no
-- route. `PD-450`: phase 1 already shipped delegation CRUD and the external-rep
-- lifecycle, and phase 3 already shipped queue-kind escalation; this migration is the
-- workflow tables those phases deferred, plus the columns and the append-only ledger the
-- chain/station/approval-action shape needs.
--
-- Every table here carries `legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id()
-- REFERENCES legal_entity(id)` — CONVENTIONS §3, the reserved «الشركة» dimension every
-- scoped table defaults to.
--
-- Grants: ordinary tables here (approval_chain, approval_station, station_view_receipt,
-- client_approval, workflow_setting) rely on 0002's default privileges — SELECT, INSERT,
-- UPDATE, REFERENCES for the app role, no DELETE (INV-10) — the same pattern 0502's
-- header states explicitly. approval_action and approval_batch are evidence (AD-3) and
-- are append-only BY PRIVILEGE, the 0004/0301 pattern: REVOKE UPDATE, DELETE, TRUNCATE
-- from the app role, GRANT SELECT, INSERT only.

-- ------------------------------------------------------------------ approval_chain
--
-- PRD §3.2.8. §2.1: resolution picks the MOST SPECIFIC chain valid on the subject's
-- entry_date — department > work_package > site > client > legal_entity — and two
-- chains at the same specificity valid on the same date is a configuration error at
-- save time, which the EXCLUDE below is. Dated half-open `[from, to)`, PD-39, like every
-- dated table in this schema.
CREATE TABLE approval_chain (
  id                       TEXT PRIMARY KEY,
  legal_entity_id          TEXT NOT NULL DEFAULT default_legal_entity_id()
                             REFERENCES legal_entity(id),
  scope_kind               TEXT NOT NULL
                             CHECK (scope_kind IN
                               ('legal_entity', 'client', 'site', 'department', 'work_package')),
  scope_ref                TEXT NOT NULL,
  name_ar                  TEXT NOT NULL,
  client_approval_enabled  BOOLEAN NOT NULL,
  valid_from               DATE NOT NULL,
  valid_to                 DATE,
  created_by               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_chain_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- PD-39's half-open convention: two chains for the same (entity, scope) may not both be
-- live on one day.
ALTER TABLE approval_chain ADD CONSTRAINT approval_chain_no_overlap
  EXCLUDE USING gist (
    legal_entity_id WITH =,
    scope_kind WITH =,
    scope_ref WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX approval_chain_scope ON approval_chain (scope_kind, scope_ref, valid_from);

COMMENT ON TABLE approval_chain IS
  'Spec §1.1 (PRD §3.2.8, lines 853–868). scope_kind/scope_ref name what the chain '
  'governs; resolution (§2.1) picks the most specific chain valid on the subject''s '
  'entry_date. Dated, so reshaping a chain never rewrites the history of subjects '
  'already in flight — they finish on the chain they started on. station_sequence stays '
  'a jsonb column in the PRD text; this schema normalises it into approval_station rows '
  '(one source of truth, spec §8 deviations table).';
COMMENT ON COLUMN approval_chain.client_approval_enabled IS
  'Toggling this on a live chain forks a new dated chain (§2.1) — never an in-place '
  'flip, so subjects in flight keep the chain they started on.';

-- ---------------------------------------------------------------- approval_station
--
-- PRD §3.2.8 v1.1. holds_subject = false ONLY for client_rep (§2.4, the parallel client
-- gate — FR-WFL-4): the client station never holds the subject, it opens a parallel
-- client_approval item while the subject moves on to the next holding station.
CREATE TABLE approval_station (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id()
                          REFERENCES legal_entity(id),
  chain_id              TEXT NOT NULL REFERENCES approval_chain(id),
  sequence              INTEGER NOT NULL CHECK (sequence >= 1),
  role_id               TEXT NOT NULL REFERENCES role(id),
  is_external           BOOLEAN NOT NULL DEFAULT false,
  allows_dual           BOOLEAN NOT NULL DEFAULT false,
  rotating              BOOLEAN NOT NULL DEFAULT false,
  turnaround_sla_hours  INTEGER
                          CHECK (turnaround_sla_hours IS NULL OR turnaround_sla_hours > 0),
  escalates_to_role_id  TEXT REFERENCES role(id),
  station_kind          TEXT NOT NULL
                          CHECK (station_kind IN
                            ('supervisor', 'client_rep', 'hr', 'payroll_intake', 'custom')),
  holds_subject         BOOLEAN NOT NULL,
  -- ⊆ {payroll, invoice}: what downstream reads the station's approval for (§2.4).
  gates                 TEXT[] NOT NULL,
  UNIQUE (chain_id, sequence),
  -- §2.4/§1.1: holds_subject = false is the client_rep station's own property, and no
  -- other station kind may hold false — a supervisor or hr station that does not hold
  -- the subject is a configuration nobody asked for.
  CONSTRAINT approval_station_client_rep_no_hold
    CHECK ((station_kind = 'client_rep') = (holds_subject = false)),
  -- allows_dual (both approvers act) and rotating (either approver acts) are opposite
  -- completion rules for the same station; a station cannot be both.
  CONSTRAINT approval_station_dual_xor_rotating CHECK (NOT (allows_dual AND rotating)),
  CONSTRAINT approval_station_gates_known CHECK (gates <@ ARRAY['payroll', 'invoice']::text[])
);

CREATE INDEX approval_station_chain ON approval_station (chain_id, sequence);
CREATE INDEX approval_station_role ON approval_station (role_id);

COMMENT ON TABLE approval_station IS
  'Spec §1.1. station_kind tells the engine which station is "the client" (client_rep, '
  'FR-WFL-4) and which is terminal (payroll_intake). allows_dual: both configured '
  'approvers must act. rotating: any one member of the role''s pool, scoped by '
  'data_scope, may act. turnaround_sla_hours: calendar hours before escalation to '
  'escalates_to_role_id (§2.6).';
COMMENT ON COLUMN approval_station.gates IS
  'What downstream reads this station''s approval for. client_rep stations gate the '
  'invoice only; internal stations gate payroll (and the invoice). §2.4.';

-- ------------------------------------------------------------ station_view_receipt
--
-- Created before approval_batch: approval_batch.view_receipt_id references it.
CREATE TABLE station_view_receipt (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id()
                    REFERENCES legal_entity(id),
  station_id      TEXT NOT NULL REFERENCES approval_station(id),
  actor_id        TEXT NOT NULL REFERENCES user_account(id),
  scope_ref       JSONB NOT NULL,
  viewed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  subject_count   INTEGER NOT NULL,
  flagged_count   INTEGER NOT NULL
);

CREATE INDEX station_view_receipt_station_actor
  ON station_view_receipt (station_id, actor_id, viewed_at DESC);

COMMENT ON TABLE station_view_receipt IS
  'Spec §1.1 PLAN. Written when a station''s queue is rendered with its exceptions '
  'surfaced. Two uses: the batch_view_threshold rule (§2.5) and the edited-since-last-'
  'view flag, which PD-457 says this table feeds but does not itself compute — the '
  'view in 0607 carries only the actor-independent flags.';

-- ------------------------------------------------------------------- approval_batch
--
-- v1.1 BULK APPROVAL. One approval_batch row + one approval_action per subject: the
-- audit stays per-person-day (evidence, AD-3) while the UI and the storage cost are
-- one decision. Append-only, the same reasoning as approval_action below.
CREATE TABLE approval_batch (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id()
                            REFERENCES legal_entity(id),
  station_id              TEXT NOT NULL REFERENCES approval_station(id),
  actor_id                TEXT NOT NULL REFERENCES user_account(id),
  acting_for_user_id      TEXT REFERENCES user_account(id),
  at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  scope_ref               JSONB NOT NULL,
  subject_count           INTEGER NOT NULL CHECK (subject_count >= 0),
  excluded_flagged_count  INTEGER NOT NULL CHECK (excluded_flagged_count >= 0),
  filter                  JSONB NOT NULL,
  reason                  TEXT NOT NULL,
  view_receipt_id         TEXT REFERENCES station_view_receipt(id),
  duration_ms             INTEGER
);

COMMENT ON TABLE approval_batch IS
  'Spec §1.1 v1.1, PRD "Approval at scale" (§5.6). view_receipt_id is NOT NULL by '
  'service rule (§2.5), not by CHECK, when subject_count exceeds '
  'workflow_setting.batch_view_threshold — the service layer''s rule, not this '
  'migration''s. Append-only (AD-3): a batch decision is evidence.';

-- ------------------------------------------------------------------ approval_action
--
-- PRD §3.2.8. Append-only (AD-3): "an action is evidence, never updated." FR-WFL-3's
-- "the number untouched" property is provable after the fact because
-- subject_hours_snapshot freezes payable_seconds at the moment of the action.
CREATE TABLE approval_action (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id()
                            REFERENCES legal_entity(id),
  subject_kind            TEXT NOT NULL
                            CHECK (subject_kind IN
                              ('attendance_record', 'accounting_period', 'leave_request', 'advance')),
  subject_ref             TEXT NOT NULL,
  station_id              TEXT REFERENCES approval_station(id),
  actor_id                TEXT NOT NULL REFERENCES user_account(id),
  acting_for_user_id      TEXT REFERENCES user_account(id),
  delegation_id           TEXT REFERENCES delegation(id),
  decision                TEXT NOT NULL
                            CHECK (decision IN ('approve', 'reject', 'reopen', 'propose', 'withdraw')),
  reason_code_id          TEXT REFERENCES reason_code(id),
  note                    TEXT,
  at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- FK added below, once approval_batch exists (it does, above — same file, so this is
  -- a plain column + a trailing ALTER TABLE rather than a forward reference).
  batch_id                TEXT,
  from_station_id         TEXT REFERENCES approval_station(id),
  to_station_id           TEXT REFERENCES approval_station(id),
  subject_hours_snapshot  INTEGER,
  -- FR-WFL-3: rejection is reasoned, always.
  CONSTRAINT approval_action_reject_has_reason
    CHECK (decision <> 'reject' OR reason_code_id IS NOT NULL),
  -- "who acted FOR whom" travels as a pair: a delegated action names both or neither.
  CONSTRAINT approval_action_delegation_pair
    CHECK ((acting_for_user_id IS NULL) = (delegation_id IS NULL)),
  -- An attendance_record action always names its station; a payroll object
  -- (accounting_period, §2.3) and the S-1 requests (leave_request, advance — decided
  -- by phase 5's own routes, not by a station) never do.
  CONSTRAINT approval_action_station_required
    CHECK ((subject_kind = 'attendance_record') = (station_id IS NOT NULL))
);

ALTER TABLE approval_action ADD CONSTRAINT approval_action_batch_fk
  FOREIGN KEY (batch_id) REFERENCES approval_batch(id);

CREATE INDEX approval_action_subject ON approval_action (subject_kind, subject_ref, at DESC);
CREATE INDEX approval_action_batch ON approval_action (batch_id);

COMMENT ON TABLE approval_action IS
  'Spec §1.1 (PRD §3.2.8, lines 853–868), AD-3. Append-only: rows are never updated. '
  'subject_hours_snapshot stores payable_seconds at the moment of the action so "the '
  'number untouched" (FR-WFL-3) is provable after the fact.';
COMMENT ON COLUMN approval_action.station_id IS
  'NOT NULL exactly when subject_kind = attendance_record; NULL for accounting_period '
  '(§2.3 — a payroll object has no station, only proposed_by/approved_by) and for the '
  'S-1 request kinds. CHECKed, not merely documented.';

-- Append-only by privilege (AD-3), the 0004/0301 pattern: the parent grant AND the app
-- role's grant both need the REVOKE, and the GRANT that follows keeps INSERT/SELECT.
REVOKE UPDATE, DELETE, TRUNCATE ON approval_action FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON approval_batch  FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON approval_action FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_action TO %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON approval_batch FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON approval_batch TO %I', app);
END
$$;

-- -------------------------------------------------------------------- client_approval
--
-- §2.4, the parallel client-track item FR-WFL-4 requires. Billing (phase 7) reads
-- state; payroll never does — payroll_eligible (0602) is generated from
-- attendance_record.status alone, by construction, never from this table.
CREATE TABLE client_approval (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id()
                            REFERENCES legal_entity(id),
  attendance_record_id    TEXT NOT NULL UNIQUE REFERENCES attendance_record(id),
  station_id              TEXT NOT NULL REFERENCES approval_station(id),
  commercial_contract_id  TEXT REFERENCES commercial_contract(id),
  state                   TEXT NOT NULL
                            CHECK (state IN ('pending', 'approved', 'rejected', 'reopened', 'not_required')),
  required_approvals      INTEGER NOT NULL CHECK (required_approvals IN (1, 2)),
  opened_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  first_action_at         TIMESTAMPTZ,
  completed_at            TIMESTAMPTZ,
  reopened_count          INTEGER NOT NULL DEFAULT 0,
  last_reason_code_id     TEXT REFERENCES reason_code(id),
  escalated_at            TIMESTAMPTZ
);

CREATE INDEX client_approval_state ON client_approval (state, opened_at);

COMMENT ON TABLE client_approval IS
  'Spec §1.1, §2.4 (FR-WFL-4). The parallel client-track item: opened when the '
  'preceding internal station approves and client_approval_enabled, in the SAME '
  'transaction the subject moves on to the next holding station. required_approvals '
  '= 2 when the client station allows_dual, else 1.';
COMMENT ON COLUMN client_approval.commercial_contract_id IS
  'NULL when the site''s client has no live contract on entry_date — the billing '
  'linkage is best-effort and phase 7''s concern, not a reason to refuse the row.';

-- ------------------------------------------------------------------ workflow_setting
--
-- The payroll_setting (0500) idiom: the PK IS the entity, one row per legal entity.
-- Spec §2.5 step 5.
CREATE TABLE workflow_setting (
  legal_entity_id           TEXT PRIMARY KEY REFERENCES legal_entity(id),
  batch_view_threshold      INTEGER NOT NULL DEFAULT 200 CHECK (batch_view_threshold >= 0),
  view_receipt_ttl_minutes  INTEGER NOT NULL DEFAULT 30 CHECK (view_receipt_ttl_minutes > 0)
);

COMMENT ON TABLE workflow_setting IS
  'Spec §2.5 step 5. PK-is-the-entity idiom (payroll_setting, 0500). '
  'batch_view_threshold: a batch above this size requires the actor to have viewed the '
  'exceptions list (a station_view_receipt) within view_receipt_ttl_minutes.';

-- --------------------------------------------------------- delegation.station_id FK
--
-- 0105's own comment promised this: "A plain column until phase 6 creates
-- approval_station and adds the foreign key." No delegation row in api/db/seed or
-- api/test carries a non-null station_id (grep at the time of this migration: the
-- table is populated only at runtime, by delegation.service.ts, in tests that build
-- their own rows through the service — none of which is fixture data this migration
-- could violate), so the FK is added VALID, not NOT VALID.
ALTER TABLE delegation ADD CONSTRAINT delegation_station_fk
  FOREIGN KEY (station_id) REFERENCES approval_station(id);
