-- 0302 · «إجراءات تحت التحقق» — the review queue, with a due date and an escalation
--
-- PRD §3.2.4, phase-3 spec §1.3 and §2.13. One table for every kind of thing a machine
-- found and a human must settle. Twenty kinds: the PRD's seventeen plus the three §7.2 and
-- §3.5 describe and the list lacked (`sync_conflict`, `ambiguous_badge`,
-- `stale_reference_disagreement`).
--
-- THE DUE DATE IS SCHEMA, NOT PROCESS. v1.0 had ageing and no due date, and «a queue with
-- ageing and no due date is a queue nobody clears» — §1.6's ≤3-working-day close has no
-- other mechanism behind it. `due_at`, `escalates_to_role_id` and `blocks_close` are
-- resolved from the `queue_sla` rule AT DETECTION and re-resolved on rule activation, so a
-- rule change moves the queue rather than only the documentation.
--
-- ONE OPEN ITEM PER SUBJECT. A detector that runs on every import would otherwise raise the
-- same unpaired punch nine times in a month and the person clearing it would see nine.
-- `UNIQUE (kind, subject_ref) WHERE status <> 'resolved'` is a partial unique index, so
-- resolved history accumulates and the open set stays one-per-thing.
--
-- FIFTEEN kinds' detectors are implemented in this phase — §2.13's prose says «eleven» over
-- a table of fifteen, a stale count from before §7.2's and §3.5's three kinds were added and
-- before `ambiguous_badge` was split out of `unknown_badge`. `midnight_ph_choice`,
-- `unauthorised_overtime` and `cross_statement_duplicate` are phase 4's; `negative_rest_gap`
-- and `advance_recovery` are phase 5's. They are in the CHECK now because the alternative
-- is a migration in every later phase to widen an enum, which CONVENTIONS §3 chose TEXT +
-- CHECK to avoid — and because the UI, the SLA defaults and the escalation job are built
-- once, here, for all of them.
--
-- PLAN deviations, recorded in DECISIONS.md: PD-112 (`resolution_kind` is validated per
-- `kind` in the service, not by a CHECK — the mapping is a table of twenty entries and
-- belongs where a 422 with both values in `details` can be produced), PD-113 (`subject_ref`
-- is JSONB with a generated TEXT digest, because the partial UNIQUE needs an equality that
-- JSONB gives only under jsonb_path_ops and a digest is what a person can read in an error).

CREATE TABLE review_queue_item (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id()
                          REFERENCES legal_entity(id),
  kind                  TEXT NOT NULL CHECK (kind IN (
                          -- this phase's THIRTEEN punch-and-record detectors (§2.13);
                          -- with the two sync kinds below that is fifteen, not the
                          -- «eleven» §2.13's prose says over its own longer table
                          'unpaired_punch', 'orphan_out', 'over_20h_span',
                          'over_16h_person_day', 'over_24h_person_day',
                          'attribution_ambiguous', 'unknown_badge', 'ambiguous_badge',
                          'foreign_candidate', 'department_string_mismatch',
                          'roster_mismatch', 'punch_state_breach',
                          'geographic_implausibility',
                          -- §7.2's two, detected by the sync surface in this phase
                          'sync_conflict', 'stale_reference_disagreement',
                          -- phase 4 fills these, using this table and this UI
                          'midnight_ph_choice', 'unauthorised_overtime',
                          'cross_statement_duplicate',
                          -- phase 5
                          'negative_rest_gap', 'advance_recovery')),
  severity              TEXT NOT NULL DEFAULT 'normal'
                          CHECK (severity IN ('info', 'normal', 'high', 'critical')),
  -- What the item is ABOUT: {punch_event_id}, {person_id, entry_date},
  -- {attendance_record_id}, {raw_badge, device_serial, period}, … one shape per kind.
  subject_ref           JSONB NOT NULL,
  -- The equality the partial UNIQUE below needs, and the string an error message can show.
  subject_key           TEXT GENERATED ALWAYS AS (md5(subject_ref::text)) STORED,
  -- The records side by side, verbatim, so the person deciding is not asked to go and look.
  evidence              JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Priced computations. Phase 4 fills these for midnight_ph_choice; the UI renders them
  -- side by side WHEN PRESENT and shows nothing rather than zeros when absent.
  candidates            JSONB,

  site_id               TEXT REFERENCES site(id),
  department_id         TEXT REFERENCES department(id),
  person_id             TEXT REFERENCES person(id),
  import_batch_id       TEXT REFERENCES import_batch(id),
  -- The accounting period the item is ABOUT, written by the detector. Phase 5's close asks
  -- «does anything block the close of 2026-08?», and without this column the only period
  -- information is inside `subject_ref` under a different key per kind — `period` for some,
  -- `entry_date` for others, and neither for an `unpaired_punch`, which carries a punch id
  -- and nothing else. The question would be unanswerable and the close would degrade to «is
  -- anything blocking at all?», which no month could ever pass.
  period                CHAR(7) CHECK (period IS NULL OR period ~ '^[0-9]{4}-[0-9]{2}$'),

  detected_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- What the ageing clock reads. Equal to detected_at on creation and moved by a deferral,
  -- so «open for 6 days» stays true across a deferral rather than resetting to zero.
  aged_since            TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at                TIMESTAMPTZ,
  escalates_to_role_id  TEXT REFERENCES role(id),
  escalated_at          TIMESTAMPTZ,
  -- Resolved from `queue_sla` at detection and re-resolved on rule activation. Phase 5's
  -- accounting close reads it; the default is false for everything except
  -- unauthorised_overtime and negative_rest_gap (spec §3).
  blocks_close          BOOLEAN NOT NULL DEFAULT false,
  queue_sla_rule_id     TEXT REFERENCES rule(id),

  status                TEXT NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'deferred', 'escalated', 'resolved')),
  assigned_to           TEXT,
  assigned_at           TIMESTAMPTZ,
  deferred_until        TIMESTAMPTZ,
  defer_reason_code_id  TEXT REFERENCES reason_code(id),

  resolution_kind       TEXT,
  resolution_ref        JSONB,
  resolution_note       TEXT,
  resolved_by           TEXT,
  resolved_at           TIMESTAMPTZ,
  reason_code_id        TEXT REFERENCES reason_code(id),

  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- A resolved item names how it was resolved and by whom. The three travel together or
  -- the queue's history says «somebody dealt with this» and nothing else.
  CONSTRAINT review_queue_item_resolved_is_complete CHECK (
    status <> 'resolved'
    OR (resolution_kind IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)),
  -- All THREE resolution columns, symmetric with `resolved_is_complete` above. Without
  -- `resolved_by` an OPEN item can carry a resolver, which reads as «somebody closed this»
  -- on every screen that shows who dealt with an item.
  CONSTRAINT review_queue_item_unresolved_is_clean CHECK (
    status = 'resolved'
    OR (resolution_kind IS NULL AND resolved_at IS NULL AND resolved_by IS NULL)),
  -- A deferral is a decision with a date and a reason, never a way to make an item quiet.
  CONSTRAINT review_queue_item_deferred_has_both CHECK (
    status <> 'deferred'
    OR (deferred_until IS NOT NULL AND defer_reason_code_id IS NOT NULL)),
  CONSTRAINT review_queue_item_escalated_has_time CHECK (
    status <> 'escalated' OR escalated_at IS NOT NULL),
  CONSTRAINT review_queue_item_assignment_complete CHECK (
    (assigned_to IS NULL) = (assigned_at IS NULL))
);

-- §2.13: one open item per subject. Partial, so resolved history is unbounded and the open
-- set is one-per-thing — a detector re-running over the same import cannot multiply it.
CREATE UNIQUE INDEX review_queue_item_one_open_per_subject
  ON review_queue_item (kind, subject_key)
  WHERE status <> 'resolved';

CREATE INDEX review_queue_item_open_by_kind
  ON review_queue_item (kind, status, aged_since)
  WHERE status <> 'resolved';
CREATE INDEX review_queue_item_overdue
  ON review_queue_item (due_at)
  WHERE status IN ('open', 'deferred') AND due_at IS NOT NULL;
CREATE INDEX review_queue_item_scope
  ON review_queue_item (site_id, department_id, status);
CREATE INDEX review_queue_item_assigned
  ON review_queue_item (assigned_to, status)
  WHERE assigned_to IS NOT NULL;
CREATE INDEX review_queue_item_blocks_close
  ON review_queue_item (legal_entity_id, period, blocks_close)
  WHERE blocks_close AND status <> 'resolved';
CREATE INDEX review_queue_item_person ON review_queue_item (person_id, detected_at DESC)
  WHERE person_id IS NOT NULL;

COMMENT ON TABLE review_queue_item IS
  'PRD §3.2.4 and third meeting §3. The table keeps its PRD name; the UI calls it «إجراءات '
  'تحت التحقق». Twenty kinds — the PRD''s seventeen plus sync_conflict, ambiguous_badge and '
  'stale_reference_disagreement, which §7.2 and §3.5 describe and the list lacked. Eleven '
  'detectors land in phase 3; phases 4 and 5 fill the rest into the same table and the same '
  'screen.';
COMMENT ON COLUMN review_queue_item.subject_ref IS
  'What the item is ABOUT, one JSON shape per kind. With subject_key it is what makes «one '
  'open item per subject» a database fact: an importer that re-runs cannot raise the same '
  'unpaired punch a second time while the first is still open.';
COMMENT ON COLUMN review_queue_item.aged_since IS
  'The ageing clock. Equal to detected_at on creation and MOVED by a deferral, so an item '
  'deferred twice still reads its true age. detected_at never moves.';
COMMENT ON COLUMN review_queue_item.candidates IS
  'Priced alternatives, rendered side by side when present (phase 4''s midnight_ph_choice). '
  'NULL means «no computation exists», which the UI must draw as absence — a zero here '
  'would read as «the alternative is worth nothing».';
COMMENT ON COLUMN review_queue_item.blocks_close IS
  'Resolved from the `queue_sla` rule at detection and re-resolved when a rule set '
  'activates. Phase 5''s accounting close reads it. Default false: only '
  'unauthorised_overtime and negative_rest_gap block a close (spec §3, PRD §4.3) — the '
  'prototype''s other `true`s are dropped.';

CREATE FUNCTION review_queue_item_touch() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER review_queue_item_touch
  BEFORE UPDATE ON review_queue_item
  FOR EACH ROW EXECUTE FUNCTION review_queue_item_touch();
