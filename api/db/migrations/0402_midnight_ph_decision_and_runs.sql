-- 0402 · midnight_ph_decision and classification_run — the mandatory choice, and
-- the runs that produce every classification
--
-- Phase-4 spec §1.3 (PLAN), PRD v1.1 §5.4.3 (BR-5a), §2.9 of the spec (triggers,
-- idempotency, halts).
--
-- THE CHOICE IS MANDATORY AT EVERY OCCURRENCE (PRD §5.4.3): a shift crossing local
-- midnight onto a public holiday is split by the resolved default so the day row
-- is valid and visible, and BOTH distributions are queued with their
-- weighted-hours delta. This table is the decision itself — recorded with a reason
-- so it can be reported and so reclassification knows which source to apply; the
-- audit_event is written by the repository base (phase 0).
--
-- APPEND-ONLY SUPERSESSION (PD-348). A wrong decision is superseded by a new queue item
-- and a new row; the old one stays as evidence, stamped through a COLUMN-LEVEL update on
-- the two lifecycle columns alone. The application role gets SELECT, INSERT and UPDATE on
-- `superseded_at`/`superseded_by` only — never UPDATE of a decided field, and never DELETE
-- (enforced by privilege, not by convention).
--
-- FK ORDERING, RESOLVED WITHOUT WEAKENING EITHER RELATION. `day_classification`
-- (0400) names its decision; the decision names its day row. Both columns are
-- created with their tables and BOTH foreign keys are added HERE, after both
-- tables exist — 0006's `rule_set ↔ dry_run_report` pattern. `day_classification_id`
-- is NOT NULL because a decision about no day is not evidence of anything. There is NO
-- blanket UNIQUE on it: §1.3 records one CURRENT decision per classification row, enforced
-- by the partial unique index below, so a later row supersedes the first while the first
-- remains as evidence.

CREATE TABLE midnight_ph_decision (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  day_classification_id TEXT NOT NULL REFERENCES day_classification(id),
  -- The midnight_ph_choice item this decision settled.
  review_item_id     TEXT NOT NULL REFERENCES review_queue_item(id),

  -- The §5.4.1 first-pass result the split was applied to
  -- ({actualSeconds, buckets}), and BOTH distributions, seconds per bucket —
  -- stored so the choice can be reported without recomputing either side.
  first_pass              JSONB NOT NULL,
  computed_overtime_first JSONB NOT NULL,
  computed_basic_first    JSONB NOT NULL,
  -- (ph_multiplier − ot_multiplier) × moved hours, per source (§2.4 of the
  -- behaviour spec): the classification-side price. Decimal-hours STRINGS, never
  -- floats.
  weighted_hours_delta    JSONB NOT NULL,
  -- JOD, attached by phase 5's ClassificationPricer. NULL until then — the T-7
  -- payload shows weighted hours and says so.
  priced_delta            JSONB,

  -- What the site/contract rule would have applied (DD-17 ships overtime_first)…
  default_source     TEXT NOT NULL
                       CHECK (default_source IN ('overtime_first', 'basic_first')),
  -- …and what was chosen. They MAY be equal: the case is surfaced even when the
  -- default applies (§5.4.3).
  chosen_source      TEXT NOT NULL
                       CHECK (chosen_source IN ('overtime_first', 'basic_first')),

  decided_by         TEXT NOT NULL,
  decided_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The reason is mandatory: the API refuses a decision without one (422).
  reason_code_id     TEXT NOT NULL REFERENCES reason_code(id),
  note               TEXT,

  -- ------------------------------------------------- append-only supersession (PD-348)
  -- A later decision INSERTs a NEW row (carrying a NEW review_item_id) and stamps this row
  -- superseded; the row itself stays immutable evidence. Exactly one row per
  -- day_classification is CURRENT (`superseded_at IS NULL`), guaranteed by the partial
  -- unique index below; `day_classification.midnight_decision_id` and the day read name the
  -- current row. The application role's UPDATE is column-level on these two columns ONLY
  -- (see the grants at the foot of this file), so a decided field can never be edited.
  superseded_at      TIMESTAMPTZ,
  superseded_by      TEXT,
  CONSTRAINT midnight_ph_decision_superseded_pair CHECK (
    (superseded_at IS NULL) = (superseded_by IS NULL)),
  -- A SUPERSESSION TARGET must be a decision about the SAME day classification AND the same
  -- legal entity: a decision for another day is not evidence about this one. `id` is already
  -- the primary key, so the unique target is a formality the composite FK requires.
  CONSTRAINT midnight_ph_decision_id_day_entity_key
    UNIQUE (id, day_classification_id, legal_entity_id),
  -- DEFERRED so the supersession stamp can name the new row before it is inserted; checked
  -- at COMMIT, when the replacement exists (PD-348).
  CONSTRAINT midnight_ph_decision_superseded_same_day
    FOREIGN KEY (superseded_by, day_classification_id, legal_entity_id)
    REFERENCES midnight_ph_decision (id, day_classification_id, legal_entity_id)
    DEFERRABLE INITIALLY DEFERRED
);

-- Exactly one CURRENT decision per day_classification. Superseded rows fall out of the
-- index, so a second decision can supersede the first without a DELETE — which is what
-- §1.3's supersede-by-a-new-row rule always meant and the old blanket UNIQUE forbade.
CREATE UNIQUE INDEX midnight_ph_decision_current
  ON midnight_ph_decision (day_classification_id) WHERE superseded_at IS NULL;

CREATE INDEX midnight_ph_decision_review_item
  ON midnight_ph_decision (review_item_id);

COMMENT ON TABLE midnight_ph_decision IS
  'Spec §1.3 (PLAN), PRD §5.4.3: «a choice is mandatory at every occurrence … '
  'recorded with a reason and enters the audit log.» Exactly ONE current row per '
  'day_classification (`superseded_at IS NULL`), append-only: a wrong decision is '
  'superseded by a new queue item and a new row, and the old row stays as evidence. Both '
  'distributions and their weighted-hours delta are stored with the decision so the '
  'report never recomputes them.';
COMMENT ON COLUMN midnight_ph_decision.superseded_at IS
  'PD-348. NULL = the CURRENT decision for this day_classification. Set (with '
  '`superseded_by`) when a later decision superseded it; the row is otherwise immutable '
  'and only these two columns are UPDATE-able by the application role.';
COMMENT ON COLUMN midnight_ph_decision.superseded_by IS
  'PD-348. The decision that replaced this one. NULL exactly when `superseded_at` is NULL '
  '(`midnight_ph_decision_superseded_pair`).';
COMMENT ON COLUMN midnight_ph_decision.priced_delta IS
  'JOD, attached by the ClassificationPricer phase 5 registers (spec §8''s '
  'dependency-law deviation: this module prices in multiplier-weighted hours, never '
  'in money). NULL is the correct value until then.';

-- ------------------------------------------------------------- the runs
-- §2.9: every trigger opens a run — attendance write (single record,
-- synchronous), roster / holiday / authorisation / decision changes, rule-set
-- activation (whole population, so the next payroll finds nothing stale) and
-- phase 5's payroll run, which calls the runner inside its own transaction.

CREATE TABLE classification_run (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- 'record' is the synchronous single-record reclassification; 'legal_entity'
  -- is a rule_activation whole-population run. The API exposes the other four.
  scope_kind         TEXT NOT NULL
                       CHECK (scope_kind IN ('department', 'site', 'person',
                                             'contract', 'record', 'legal_entity')),
  -- Typed by scope_kind rather than by nullable foreign keys — the same call
  -- 0303 made for overtime_authorization's scope_ref.
  scope_ref          TEXT NOT NULL,
  period             TEXT NOT NULL
                       CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  trigger_kind       TEXT NOT NULL
                       CHECK (trigger_kind IN ('manual', 'attendance_change',
                                               'roster_change', 'authorisation_change',
                                               'holiday_change', 'midnight_decision',
                                               'payroll_run', 'rule_activation')),
  triggered_by       TEXT,
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'running'
                       CHECK (status IN ('running', 'complete', 'failed')),
  rule_set_id        TEXT NOT NULL REFERENCES rule_set(id),

  record_count       INTEGER NOT NULL DEFAULT 0 CHECK (record_count >= 0),
  changed_count      INTEGER NOT NULL DEFAULT 0 CHECK (changed_count >= 0),
  unchanged_count    INTEGER NOT NULL DEFAULT 0 CHECK (unchanged_count >= 0),
  -- AmbiguousRuleResolution / NoRuleResolves halt the SUBJECT, never the run
  -- (§2.9); the run finishes and names both rule ids per halted subject here.
  halted_count       INTEGER NOT NULL DEFAULT 0 CHECK (halted_count >= 0),
  halts              JSONB NOT NULL DEFAULT '[]'::jsonb,
  queue_items_opened INTEGER NOT NULL DEFAULT 0 CHECK (queue_items_opened >= 0),
  queue_items_closed INTEGER NOT NULL DEFAULT 0 CHECK (queue_items_closed >= 0),

  -- finished_at is set EXACTLY when the run stops being 'running' — both directions.
  -- The one-directional form (`status = 'running' OR finished_at IS NOT NULL`) let a
  -- running run carry a finish time, which is a run that finished before it finished:
  -- the report's `finished_at - started_at` duration would then describe a window that
  -- no longer matches the status it is read beside.
  CONSTRAINT classification_run_finished_when_not_running CHECK (
    (status = 'running' AND finished_at IS NULL)
    OR (status <> 'running' AND finished_at IS NOT NULL))
);

CREATE INDEX classification_run_scope_period
  ON classification_run (scope_kind, scope_ref, period);
CREATE INDEX classification_run_entity_started
  ON classification_run (legal_entity_id, started_at DESC);

COMMENT ON TABLE classification_run IS
  'Spec §1.3 (PLAN), §2.9. One row per classification run, opened by every trigger. '
  'Halts are per-subject and recorded in `halts` with both rule ids; a payroll run '
  'treats any halt as its own (phase 5). Equal input hash ⇒ counted unchanged, no '
  'write, no new trace.';
COMMENT ON COLUMN classification_run.halts IS
  'Per halted subject: {subject, code, rules: [both rule ids]}. '
  'AmbiguousRuleResolution / NoRuleResolves (§2.9) — the API returns them in the '
  'phase-0 envelope as 409 with details.rules and details.subject.';

-- ------------------------------------- the deferred foreign keys (see the header)
ALTER TABLE day_classification
  ADD CONSTRAINT day_classification_midnight_decision_fk
    FOREIGN KEY (midnight_decision_id) REFERENCES midnight_ph_decision(id),
  ADD CONSTRAINT day_classification_computed_by_run_fk
    FOREIGN KEY (computed_by_run_id) REFERENCES classification_run(id);

-- ------------------------------------------------- append-only, by privilege
-- midnight_ph_decision: the 0006/0303 pattern. A decision is superseded by a NEW row,
-- never edited; the application role keeps SELECT and INSERT, plus a COLUMN-LEVEL UPDATE
-- on the two lifecycle columns alone so the supersession stamp is the only write an old
-- decision ever takes (PD-348, the 0301/PD-107 column-grant idiom).
REVOKE UPDATE, DELETE, TRUNCATE ON midnight_ph_decision FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON midnight_ph_decision FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON midnight_ph_decision TO %I', app);
  EXECUTE format(
    'GRANT UPDATE (superseded_at, superseded_by) ON midnight_ph_decision TO %I', app);
END
$$;

-- day_classification, person_day_classification and classification_run inherit
-- 0002's default privileges: SELECT, INSERT, UPDATE, REFERENCES — never DELETE
-- (INV-10). Day rows update in place on reclassification; runs move
-- running → complete/failed, so UPDATE stays on both.
