-- 0401 · person_day_classification — the statutory layer, one row per person per day
--
-- PRD v1.1 §3.2.5 and §5.4.4–5.4.5, phase-4 spec §1.2 and §2.7, FR-EMP-16,
-- FR-ATT-9. Pay and bill per contract; THIS layer is the compliance view a labour
-- inspector asks for: Jordanian labour law bounds the PERSON's hours (Art. 57/59),
-- and عتويل's 248 + 248 = 496 h month is sixteen hours a day for thirty-one days
-- with ZERO overtime under per-contract measurement.
--
-- ONE CURRENT ROW PER (legal_entity, person, date), guaranteed by a partial unique index,
-- plus zero or more SUPERSEDED rows kept as evidence (PD-347). It is what makes phase 5's
-- SS day count (COUNT(DISTINCT entry_date), BR-9b) a count and what INV-12's person-level
-- view reads — every read filters `superseded_at IS NULL`. Computed in the SAME pass as the
-- per-contract rows, after every contract of the person for the day is classified.

CREATE TABLE person_day_classification (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  entry_date         DATE NOT NULL,

  -- The SUM of the person's day_classification.actual_seconds for the day, across
  -- contracts, sites and statements — Σ of rows, never COUNT-summed (§2.7).
  total_actual_seconds       INTEGER NOT NULL CHECK (total_actual_seconds >= 0),
  -- Art. 57: MIN(total, statutory_day_seconds).
  statutory_basic_seconds    INTEGER NOT NULL CHECK (statutory_basic_seconds >= 0),
  -- Art. 59/a: MAX(total − statutory_day_seconds, 0); phase 8 reports it priced
  -- at ≥ 125 %.
  statutory_overtime_seconds INTEGER NOT NULL CHECK (statutory_overtime_seconds >= 0),
  contract_count             INTEGER NOT NULL CHECK (contract_count >= 1),
  -- Ids are TEXT throughout this schema, so the spec sketch's `uuid[]` lands as
  -- TEXT[] — the members are employment_contract ids.
  contributing_contract_ids  TEXT[] NOT NULL,

  trace_id           TEXT,

  -- PLAN additions (spec §1.2):
  -- PRD §5.4.5: on totals-only sites the concurrency check degrades EXPLICITLY,
  -- and the UI says which one ran — a stored fact, not prose.
  concurrency_check_kind   TEXT NOT NULL
                             CHECK (concurrency_check_kind IN ('time_overlap', 'day_sum_only')),
  -- The FR-ATT-9 verdicts on the PERSON's total, reconciled with phase 3's
  -- queue items (§2.7). `over_16h` is `>` not `>=`: exactly 16 h is legal
  -- (عتويل's days are 16 h and do not trip it).
  over_16h           BOOLEAN NOT NULL,
  over_24h           BOOLEAN NOT NULL,
  -- The bound used: 8 h × 3600 by default; a parameter (spec §3), stored so a
  -- recomputed month still says which bound it was judged against.
  statutory_day_seconds    INTEGER NOT NULL DEFAULT 28800
                             CHECK (statutory_day_seconds > 0),
  computed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- ------------------------------------------------- append-only supersession (PD-347)
  -- A same-day duplicate-person merge (FR-EMP-5) cannot delete two rows into one: INV-10
  -- gives the application role no DELETE and `inv-10.spec.ts` forbids the SECURITY DEFINER
  -- that could reach past it. So the mover supersedes the colliding pair and inserts the
  -- combined row instead. Exactly one row per (legal_entity, person, date) is CURRENT
  -- (`superseded_at IS NULL`), guaranteed by the partial unique index below; superseded
  -- rows stay as evidence and `superseded_by` names the replacement row. Every read filters
  -- `superseded_at IS NULL`, so the compliance view still shows one row per person-day.
  superseded_at      TIMESTAMPTZ,
  -- DEFERRED so the mover can stamp `superseded_by = <new row id>` BEFORE the replacement
  -- row is inserted (it must free the survivor's partial-unique key first); the FK is
  -- checked at COMMIT, by which time the replacement exists.
  superseded_by      TEXT REFERENCES person_day_classification(id)
                       DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT person_day_classification_superseded_pair CHECK (
    (superseded_at IS NULL) = (superseded_by IS NULL)),

  -- The same continuity discipline as 0400: the statutory split is a
  -- redistribution of the total, and the CHECK makes it impossible to persist
  -- otherwise.
  CONSTRAINT person_day_classification_statutory_continuity CHECK (
    statutory_basic_seconds + statutory_overtime_seconds = total_actual_seconds)
);

-- Exactly one CURRENT row per person-day. Superseded rows fall out of the index, so a
-- merge can stamp the old pair and insert the combined replacement without a DELETE.
CREATE UNIQUE INDEX person_day_classification_current
  ON person_day_classification (legal_entity_id, person_id, entry_date)
  WHERE superseded_at IS NULL;

CREATE INDEX person_day_classification_entity_period
  ON person_day_classification (legal_entity_id, entry_date)
  WHERE superseded_at IS NULL;

COMMENT ON TABLE person_day_classification IS
  'PRD §3.2.5, §5.4.4, FR-EMP-16. The per-person-per-day statutory layer: the '
  'figure a labour inspector asks for. Per-contract classification hides the '
  'person — النجار''s 496 h and عتويل''s two contracts are 0 contract-OT on every '
  'row and 8 h of statutory overtime per day here (D2). ONE CURRENT row per '
  '(legal entity, person, date) — `superseded_at IS NULL` — with superseded rows '
  'kept as evidence; computed in the same pass as the contract rows. A same-day '
  'duplicate-person merge supersedes the colliding pair and inserts the combined '
  'current row (PD-347).';
COMMENT ON COLUMN person_day_classification.superseded_at IS
  'PD-347. NULL = the current compliance row for this (entity, person, date). Set when '
  'a same-day duplicate-person merge replaced it with the combined row named by '
  '`superseded_by`; the row itself is evidence and is never edited. Every read filters '
  '`superseded_at IS NULL`.';
COMMENT ON COLUMN person_day_classification.superseded_by IS
  'PD-347. The row that replaced this one at the same (entity, person, date). NULL exactly '
  'when `superseded_at` is NULL (`person_day_classification_superseded_pair`).';
COMMENT ON COLUMN person_day_classification.concurrency_check_kind IS
  'PRD §5.4.5: time_overlap when every row of the day has in/out times, '
  'day_sum_only on totals-only sites. The UI states which check ran; the column '
  'is what lets it.';
COMMENT ON COLUMN person_day_classification.contributing_contract_ids IS
  'The employment_contract ids behind contract_count. TEXT[] because ids are TEXT '
  'in this schema; the PRD sketch wrote uuid[].';

-- Grants: inherited from 0002's default privileges — SELECT, INSERT, UPDATE,
-- REFERENCES; never DELETE (INV-10). The row is recomputed in place when the
-- person's day changes, so UPDATE stays.
