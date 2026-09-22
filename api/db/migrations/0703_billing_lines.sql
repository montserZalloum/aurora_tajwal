-- 0703 · billing_line — one line per priced fact, and a re-run cannot append
--
-- Spec §1.1 and §2.1, R-2, R-5, R-6 (orchestrator rulings v2, 22 Sep 2026), as amended by
-- review delta 1 (D1–D3, E1, E5, E19).
--
-- STATUS (R-5, D3). {draft, held, invoiced, void}. `credited` and `superseded` are NOT line
-- statuses — the INVOICE carries them, and an invoiced line stays byte-identical forever
-- (the gate's «the originals are byte-identical»). A held line is a line whose price is
-- known but which may not be aggregated: `hold_reason` names why and `billable` is false.
-- A held line MAY be VOIDED while KEEPING its `hold_reason` — R-2 voids a held OT line the
-- moment the authorisation arrives, and erasing why it was held would erase the evidence.
--
-- ONE ORIGINAL PER KIND (R-5, E5, spec §2.1, README §9). Four PARTIAL unique indexes, each
-- `WHERE adjusts_billing_line_id IS NULL AND status <> 'void'`, so a re-run cannot append
-- ANY kind of original while a correction (`adjusts_billing_line_id` set) and a void are
-- exempt. The attendance index keys on `(hold_reason IS NOT DISTINCT FROM
-- 'unauthorised_overtime')` (E5, superseding R-5's `IS NOT NULL`): only the INV-21-held
-- half is a second row per record-class, so a `no_rate` held half (which has no priced
-- sibling) cannot collide with a priced half, while one priced and one INV-21-held line per
-- record and class still cannot both be appended twice.
--
-- THE SUBJECT OF A LINE IS PER KIND (D1, E6). `attendance_record.department_id` and
-- `work_package_id` are NULLABLE (0301:39-40); a non_labor line has no title and no
-- department; a lump_sum line has no department. So `work_package_id`, `department_id` and
-- `billing_title_id` are NULLABLE here and `billing_line_subject_by_kind` restates, per
-- kind, exactly what a real row must carry — gate K1's «an attendance-sourced line without
-- employment_contract_id is rejected by the schema» is that CHECK's first arm.
--
-- MONEY MIRRORS payslip_line (R-6, PD-354/355): `exact_amount` keeps full precision and
-- `amount = trunc(exact_amount, 4)` is a CHECK. `unit_rate` is NUMERIC(40,20).
-- `quantity_seconds` is the integer-seconds column (CONVENTIONS §3, INV-5) and `quantity`
-- the decimal one; exactly one is set, selected by `uom`.
--
-- A `no_rate` LINE CARRIES NO MONEY (D2, PRD §5.8 «silent-zero must be impossible»): its
-- `unit_rate`, `exact_amount` and `amount` are all NULL, never `0.0000`, and `rate_source`
-- is `'none'`. The three NULLs travel together (CHECKs below).
--
-- SIGNED CORRECTIONS (E1, spec §2.7): a correction's Δq is SIGNED, so `quantity_seconds`,
-- `quantity`, `exact_amount` and `amount` may be negative on an `adjustment` row — and only
-- there. A reduced-hours correction and supersede's full credit note are storable; a
-- negative original is not.
--
-- FK ORDERING. `invoice_id` and `credit_note_id` are plain columns here; their FKs are
-- added in 0704 once `invoice` and `credit_note` exist (the 0400/0402 deferred-FK
-- pattern). `non_labor_usage_id` likewise gets its FK in 0706.

CREATE TABLE billing_line (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),

  -- attendance | rest_pay | holiday_unworked | lump_sum | non_labor | adjustment.
  -- `adjustment` is a correction row: it carries `adjusts_billing_line_id` (R-5, §2.7).
  source_kind               TEXT NOT NULL CHECK (source_kind IN
                              ('attendance', 'rest_pay', 'holiday_unworked',
                               'lump_sum', 'non_labor', 'adjustment')),

  -- The subject links, nullable per kind — see `billing_line_subject_by_kind`.
  attendance_record_id      TEXT REFERENCES attendance_record(id),
  billing_classification_id TEXT REFERENCES billing_classification(id),
  person_id                 TEXT REFERENCES person(id),
  employment_contract_id    TEXT REFERENCES employment_contract(id),
  entry_date                DATE,

  -- §5.7.1a: the year_month the WORK belongs to, not the month the paperwork moved in.
  period_of_work            CHAR(7) NOT NULL
                              CHECK (period_of_work ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- D1: NULLABLE. A non_labor or lump_sum line has no department; `subject_by_kind` says
  -- which kinds must carry one.
  work_package_id           TEXT REFERENCES work_package(id),
  commercial_contract_id    TEXT NOT NULL REFERENCES commercial_contract(id),
  department_id             TEXT REFERENCES department(id),
  billing_title_id          TEXT REFERENCES job_title(id),
  grade_id                  TEXT REFERENCES grade(id),

  hour_class                TEXT NOT NULL CHECK (hour_class IN
                              ('regular', 'overtime', 'overtime_holiday',
                               'rest_pay', 'holiday_unworked', 'non_labor')),
  -- Spec §1.1's PLAN: the resolved source CODE for every line, never a client-named branch
  -- (spec §8 line 468). `none` is for a line whose hours did not come from a classification
  -- (rest_pay, lump_sum, non_labor, adjustment).
  classification_source     TEXT NOT NULL DEFAULT 'none' CHECK (classification_source IN
                              ('roster_comparison', 'checkout_threshold', 'calendar', 'none')),

  -- R-6: two quantity columns. Hour-class lines carry integer SECONDS; month/unit lines
  -- carry a NUMERIC(18,4) quantity. The shape CHECK keeps both true at once.
  -- E1: an adjustment may be negative (a signed Δq); everything else is non-negative.
  quantity_seconds          INTEGER CHECK (
                              quantity_seconds IS NULL OR quantity_seconds >= 0
                              OR source_kind = 'adjustment'),
  quantity                  NUMERIC(18,4) CHECK (
                              quantity IS NULL OR quantity >= 0 OR source_kind = 'adjustment'),
  uom                       TEXT NOT NULL CHECK (uom IN ('hour', 'month', 'unit')),

  -- R-6: NUMERIC(40,20), full precision — e.g. 600 ÷ 248 does not terminate at 4 dp.
  -- D2: NULL on a `no_rate` line.
  unit_rate                 NUMERIC(40,20),
  -- Spec §2.2: which step of the precedence chain produced the rate. `none` is the
  -- held-no-rate line (`hold_reason = 'no_rate'`), never a zero (PRD §5.8).
  rate_source               TEXT CHECK (rate_source IS NULL OR rate_source IN
                              ('person', 'contract_rate', 'department', 'price_list',
                               'non_labor_item', 'none')),
  price_list_item_id        TEXT REFERENCES price_list_item(id),
  -- R-5: the usage row that puts a non-labor item on the invoice; FK added in 0706.
  non_labor_usage_id        TEXT,

  -- R-6: PD-354/355 mirrored. `exact_amount` is the full-precision product; `amount` is
  -- its truncation toward zero at scale 4 (INV-6's billing site, PD-17). D2: both NULL on a
  -- `no_rate` line; E1: both negative on an adjustment only.
  exact_amount              NUMERIC(40,20),
  amount                    NUMERIC(18,4),
  -- R-2/R-3: a priced-but-unbillable line (a held OT half, a not-billed holiday, a
  -- non-billable record) is `billable = false` and stays VISIBLE (§2.5, FR-BIL-4).
  billable                  BOOLEAN NOT NULL DEFAULT true,
  -- FR-BIL-4: where a non-billable record's cost lands (home or benefiting department).
  cost_charged_to_department_id TEXT REFERENCES department(id),
  -- K5: a per-record title override with its evidence — an `override` in the phase-0
  -- sense, never a silent swap (spec §2.2).
  billing_title_override_reason TEXT,
  -- R-2 unauthorised_overtime, spec no_rate/midnight_choice_pending, R-4 no_punch_times,
  -- R-3 roster_unassigned. A held line names its reason; a live one does not.
  hold_reason               TEXT CHECK (hold_reason IS NULL OR hold_reason IN
                              ('unauthorised_overtime', 'no_rate', 'midnight_choice_pending',
                               'no_punch_times', 'roster_unassigned')),

  invoice_id                TEXT,
  -- §2.7: a correction is a NEW row adjusting an original, never an edit of it.
  adjusts_billing_line_id   TEXT REFERENCES billing_line(id),
  credit_note_id            TEXT,

  -- R-5: credited / superseded are NOT line statuses (the invoice carries them).
  status                    TEXT NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'held', 'invoiced', 'void')),
  trace_id                  TEXT,
  run_id                    TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- R-6: exactly one quantity column is set, selected by `uom`.
  CONSTRAINT billing_line_quantity_shape CHECK (
    (uom = 'hour' AND quantity_seconds IS NOT NULL AND quantity IS NULL)
    OR (uom <> 'hour' AND quantity_seconds IS NULL AND quantity IS NOT NULL)),
  -- D1/E6: the subject each kind must carry. An attendance line without its contract (or
  -- its classification, person or title) is not a row a run can have produced.
  CONSTRAINT billing_line_subject_by_kind CHECK (
    (source_kind = 'attendance'
       AND attendance_record_id IS NOT NULL
       AND billing_classification_id IS NOT NULL
       AND employment_contract_id IS NOT NULL
       AND person_id IS NOT NULL
       AND entry_date IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'hour'
       AND hour_class <> 'non_labor')
    OR (source_kind IN ('rest_pay', 'holiday_unworked')
       AND employment_contract_id IS NOT NULL
       AND person_id IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'hour'
       AND hour_class <> 'non_labor')
    OR (source_kind = 'lump_sum'
       AND price_list_item_id IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'month'
       AND hour_class <> 'non_labor')
    OR (source_kind = 'non_labor'
       AND non_labor_usage_id IS NOT NULL
       AND billing_title_id IS NULL
       AND hour_class = 'non_labor')
    OR (source_kind = 'adjustment'
       AND adjusts_billing_line_id IS NOT NULL)),
  -- R-6 / INV-6: the 4-dp amount IS the truncation of the full-precision exact. trunc(),
  -- never round(). NULL-tolerant: a `no_rate` line has both NULL (the CHECK is NULL then).
  CONSTRAINT billing_line_amount_is_truncated_exact CHECK (
    amount = trunc(exact_amount, 4)),
  -- D3: a held line names a reason; a line that is not held carries none — EXCEPT a VOIDED
  -- line, which keeps the reason it was held for (R-2 voids held lines on authorisation).
  CONSTRAINT billing_line_hold_reason_present CHECK (
    status <> 'held' OR hold_reason IS NOT NULL),
  CONSTRAINT billing_line_hold_only_when_held_or_void CHECK (
    hold_reason IS NULL OR status IN ('held', 'void')),
  -- A correction carries what it adjusts; an original does not.
  CONSTRAINT billing_line_adjustment_consistent CHECK (
    (source_kind = 'adjustment') = (adjusts_billing_line_id IS NOT NULL)),
  -- D2: a `no_rate` line carries NO money — never 0.0000 (PRD §5.8). The three NULLs and
  -- the `none` rate source travel together, NULL-safely.
  CONSTRAINT billing_line_no_rate_has_no_money CHECK (
    (hold_reason IS NOT DISTINCT FROM 'no_rate') = (unit_rate IS NULL)
    AND (unit_rate IS NULL) = (exact_amount IS NULL)
    AND (exact_amount IS NULL) = (amount IS NULL)
    AND (rate_source = 'none') = (hold_reason IS NOT DISTINCT FROM 'no_rate')),
  -- E1: a NEGATIVE amount is a correction's Δ; an original is never negative.
  CONSTRAINT billing_line_original_not_negative CHECK (
    (exact_amount IS NULL OR exact_amount >= 0 OR source_kind = 'adjustment')
    AND (amount IS NULL OR amount >= 0 OR source_kind = 'adjustment')),
  -- E19c: an invoiced line names the document it was aggregated onto.
  CONSTRAINT billing_line_invoiced_has_document CHECK (
    status <> 'invoiced' OR invoice_id IS NOT NULL OR credit_note_id IS NOT NULL),
  -- E19c: a held line is never billable (the two are one fact).
  CONSTRAINT billing_line_held_not_billable CHECK (
    status <> 'held' OR billable = false)
);

-- R-5, the four one-original indexes. `attendance_record_id IS NOT NULL` keeps non-
-- attendance rows out of the attendance index entirely.
CREATE UNIQUE INDEX billing_line_one_price
  ON billing_line (attendance_record_id, hour_class,
                   (hold_reason IS NOT DISTINCT FROM 'unauthorised_overtime'))
  WHERE attendance_record_id IS NOT NULL
    AND adjusts_billing_line_id IS NULL AND status <> 'void';

CREATE UNIQUE INDEX billing_line_one_rest_or_holiday
  ON billing_line (employment_contract_id, source_kind, period_of_work)
  WHERE source_kind IN ('rest_pay', 'holiday_unworked')
    AND adjusts_billing_line_id IS NULL AND status <> 'void';

CREATE UNIQUE INDEX billing_line_one_lump_sum
  ON billing_line (commercial_contract_id, price_list_item_id, period_of_work)
  WHERE source_kind = 'lump_sum'
    AND adjusts_billing_line_id IS NULL AND status <> 'void';

CREATE UNIQUE INDEX billing_line_one_non_labor
  ON billing_line (non_labor_usage_id)
  WHERE source_kind = 'non_labor'
    AND adjusts_billing_line_id IS NULL AND status <> 'void';

CREATE INDEX billing_line_contract_period
  ON billing_line (commercial_contract_id, period_of_work);
CREATE INDEX billing_line_invoice ON billing_line (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX billing_line_person_period ON billing_line (person_id, period_of_work)
  WHERE person_id IS NOT NULL;

COMMENT ON TABLE billing_line IS
  'Spec §1.1 / §2.1, R-2, R-5, R-6, D1–D3, E1, E5. One line per priced fact; status ∈ '
  '{draft, held, invoiced, void}. Four partial unique indexes make a re-run unable to '
  'append an original of any kind; corrections carry `adjusts_billing_line_id` and are '
  'exempt. `billing_line_subject_by_kind` states what each kind must carry (D1). `amount = '
  'trunc(exact_amount, 4)` is INV-6''s billing site. A `no_rate` line carries no money '
  '(D2). An invoiced line never changes — 0704''s trigger enforces it (INV-19).';
COMMENT ON COLUMN billing_line.status IS
  'draft | held | invoiced | void. R-5: credited / superseded are the INVOICE''s statuses, '
  'never a line''s. `held` pairs with a `hold_reason` and `billable = false`; a VOIDED line '
  'keeps the `hold_reason` it was held for (D3, R-2).';
COMMENT ON COLUMN billing_line.hold_reason IS
  'R-2 (unauthorised_overtime), spec §1.1 (no_rate, midnight_choice_pending), R-4 '
  '(no_punch_times — a totals-only checkout_threshold day holds its OT rather than pricing '
  'it as zero), R-3 (roster_unassigned — a rest-day line on an unassigned roster is held, '
  'never silently premium). A `no_rate` line carries no amount (D2).';
COMMENT ON COLUMN billing_line.quantity_seconds IS
  'R-6, PD-354: integer SECONDS for hour-class lines (CONVENTIONS §3, INV-5). E1: a signed '
  'Δ on an `adjustment`; non-negative on every original.';
COMMENT ON COLUMN billing_line.exact_amount IS
  'PD-355, R-6: the full-precision product before the line''s truncation. D2: NULL on a '
  '`no_rate` line. E1: negative on an adjustment only.';
COMMENT ON COLUMN billing_line.classification_source IS
  'Spec §1.1 PLAN, spec §8: the resolved source CODE for every line (roster_comparison | '
  'checkout_threshold | calendar | none). The PRD''s client-named branch is reversed — no '
  'code path names a client (third meeting §2.2, PD-11).';
COMMENT ON COLUMN billing_line.adjusts_billing_line_id IS
  '§2.7 / INV-19: a correction is a NEW row pointing at the original it adjusts. The '
  'original is never edited (0704''s trigger). Corrections are exempt from the four '
  'one-original indexes.';

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT / INSERT / UPDATE and NO DELETE (INV-10). A line moves `status`, `billable`,
-- `invoice_id` and `person_id` in place while it is a draft (and a person merge moves
-- `person_id` even on an issued line — D6); an issued line is otherwise frozen by 0704's
-- trigger, not by a missing grant.
REVOKE DELETE, TRUNCATE ON billing_line FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON billing_line FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON billing_line TO %I', app);
END
$$;
