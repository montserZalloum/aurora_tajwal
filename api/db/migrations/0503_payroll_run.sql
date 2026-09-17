-- 0503 · payroll_run and payroll_input_snapshot — the re-entrant run and its evidence
--
-- Phase-5 spec §1.1, FR-PAY-9 and runbook 1. Three saved versions per period
-- (audit → post_audit → payment), each frozen when the next starts; the diff between
-- two of them is the answer to «أخاف حدا يعدل وما أعرف» (spec §2.17).
--
-- RE-ENTRANT BY A NEW ROW, NOT BY AN UPDATE (spec §1.1 PLAN). A re-run after a
-- failure INSERTS a new payroll_run with `resumed_from_run_id` set and the same
-- sequence + 1; the failed row stays as evidence. `UNIQUE NULLS NOT DISTINCT
-- (accounting_period_id, pay_cycle_id, version_kind, sequence)` is what stops two
-- rows claiming the same slot, and NULLS NOT DISTINCT is load-bearing: a monthly run
-- has a NULL `pay_cycle_id` and two such rows are the same slot, not two different
-- ones (Postgres 16's syntax; 15+ supports it).
--
-- AD-2 / PAYROLL_INPUT_SNAPSHOT. The classification rollups, projections, leave,
-- advances, SS inputs and overrides the run read are serialised to the object store;
-- re-running May 2026 in 2027 reads THIS snapshot, so «the same inputs reproduce the
-- same numbers — or the difference is itself a reportable event» (spec §1.1 PLAN).
-- A snapshot that can be updated is not a snapshot, so UPDATE is revoked from the
-- application role below (INV-10's append-only rule, 0004's REVOKE form).
--
-- FK ORDERING. `payroll_run.input_snapshot_id` and `accounting_period.snapshot_run_id`
-- are created with their tables and BOTH foreign keys are added at the foot of this
-- file, after both tables exist — 0006's `rule_set ↔ dry_run_report` / 0402's
-- `day_classification ↔ midnight_ph_decision` pattern.
--
-- Grants: payroll_run keeps SELECT/INSERT/UPDATE (status and progress move in place);
-- payroll_input_snapshot gets SELECT/INSERT only, never UPDATE, never DELETE.

CREATE TABLE payroll_run (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- A run is for a monthly period OR a free-date cycle; at least one is required.
  accounting_period_id TEXT REFERENCES accounting_period(id),
  pay_cycle_id       TEXT REFERENCES pay_cycle(id),
  version_kind       TEXT NOT NULL CHECK (version_kind IN ('audit', 'post_audit', 'payment')),
  sequence           INTEGER NOT NULL CHECK (sequence >= 1),
  status             TEXT NOT NULL DEFAULT 'queued'
                       CHECK (status IN ('queued', 'running', 'halted', 'completed', 'failed', 'frozen')),
  -- Per person: negative_net | continuity | no_rule | ambiguous_rule |
  -- tax_brackets_empty | roster_exceeds_nominal | ss_reservation_pending (spec §1.1).
  halt_reasons       JSONB NOT NULL DEFAULT '[]'::jsonb,
  progress_done      INTEGER NOT NULL DEFAULT 0 CHECK (progress_done >= 0),
  progress_total     INTEGER NOT NULL DEFAULT 0 CHECK (progress_total >= 0),
  resumed_from_run_id TEXT REFERENCES payroll_run(id),
  -- pg-boss job id (§2.1).
  job_id             TEXT,
  -- The rule set active on the period's decision date (§3.4); written at start and
  -- never changes. The `(rule_set_id, rule_set_version)` pair is 0400's/0006's pair:
  -- there is no `rule_set_version` table to reference.
  rule_snapshot_id   TEXT NOT NULL REFERENCES rule_set(id),
  rule_set_version   INTEGER NOT NULL,
  -- FK added below, after payroll_input_snapshot.
  input_snapshot_id  TEXT,
  frozen             BOOLEAN NOT NULL DEFAULT false,
  computed_at        TIMESTAMPTZ,
  computed_by        TEXT NOT NULL REFERENCES user_account(id),
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ,

  CONSTRAINT payroll_run_has_subject CHECK (
    accounting_period_id IS NOT NULL OR pay_cycle_id IS NOT NULL),
  -- NULLS NOT DISTINCT: two monthly runs both carry a NULL pay_cycle_id and are
  -- competing for the SAME slot (accounting_period, NULL, version_kind, sequence).
  CONSTRAINT payroll_run_version_slot UNIQUE NULLS NOT DISTINCT
    (accounting_period_id, pay_cycle_id, version_kind, sequence),
  -- §2.17: the payment version is frozen at close, and `frozen` true only describes a
  -- run whose status is `frozen` — the two are one fact, not two that can drift.
  CONSTRAINT payroll_run_frozen_is_status CHECK (frozen = false OR status = 'frozen')
);

COMMENT ON TABLE payroll_run IS
  'Spec §1.1, FR-PAY-9, runbook 1. One row per saved version (audit, post_audit, '
  'payment) of a period or a cycle. Re-runs INSERT a new row carrying '
  '`resumed_from_run_id`; the failed row is retained as evidence. `rule_snapshot_id` is '
  'the set active on the period''s decision date and never changes; the input snapshot '
  'makes 2027''s recomputation of May 2026 read the SAME inputs (AD-2).';
COMMENT ON CONSTRAINT payroll_run_version_slot ON payroll_run IS
  'One run per (period, cycle, version_kind, sequence). NULLS NOT DISTINCT because a '
  'monthly run''s NULL pay_cycle_id is a value, not an absence: two NULL-cycle rows at '
  'the same sequence are duplicates and must collide (Postgres 16).';
COMMENT ON COLUMN payroll_run.halt_reasons IS
  'Per person halts: one of negative_net, continuity, no_rule, ambiguous_rule, '
  'tax_brackets_empty, roster_exceeds_nominal, ss_reservation_pending (spec §1.1). The '
  'run finishes even when it halts a subject — halts are per-subject, never per-run.';

CREATE TABLE payroll_input_snapshot (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  payroll_run_id     TEXT NOT NULL REFERENCES payroll_run(id),
  taken_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Hash of the serialised inputs: equal hash ⇒ no new snapshot, no new run evidence.
  content_hash       TEXT NOT NULL,
  -- The stored_object key the serialised snapshot was written to (object store, not
  -- the DB — spec §7 growth: the snapshot never becomes a table of its own rows).
  storage_key        TEXT NOT NULL,
  -- Per-table row counts, so the diff can say «the population changed» without
  -- re-reading the payload.
  row_counts         JSONB NOT NULL DEFAULT '{}'::jsonb
);

COMMENT ON TABLE payroll_input_snapshot IS
  'Spec §1.1 PLAN (AD-2). The classification rollups, projections, leave, advances, SS '
  'inputs and overrides a run read, serialised to the object store with a content hash '
  'and per-table row counts. Re-running May 2026 in 2027 reads THIS, so the same inputs '
  'reproduce the same numbers or the difference is a reportable event. Append-only: '
  'UPDATE is revoked below — a snapshot that changes is not a snapshot.';

-- ------------------------------------- the deferred foreign keys (see the header)
ALTER TABLE payroll_run
  ADD CONSTRAINT payroll_run_input_snapshot_fk
    FOREIGN KEY (input_snapshot_id) REFERENCES payroll_input_snapshot(id);

ALTER TABLE accounting_period
  ADD CONSTRAINT accounting_period_snapshot_run_fk
    FOREIGN KEY (snapshot_run_id) REFERENCES payroll_run(id);

-- ------------------------------------------------- append-only, by privilege
-- 0004's REVOKE form verbatim: no UPDATE to anyone, and the app role keeps only
-- SELECT + INSERT (INV-10). payroll_run is deliberately NOT here — status and
-- progress move in place, and it inherits UPDATE from 0002's default privileges.
REVOKE UPDATE, DELETE, TRUNCATE ON payroll_input_snapshot FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON payroll_input_snapshot FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON payroll_input_snapshot TO %I', app);
END
$$;
