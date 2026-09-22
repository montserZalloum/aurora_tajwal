-- 0704 · invoices, templates, credit notes and the document number sequence
--
-- Spec §1.2, §2.6, §2.7, DD-10, R-5, R-13 (orchestrator rulings v2, 22 Sep 2026), as
-- amended by review delta 1 (D4–D7, E3, E4, E7–E11, E19).
--
-- THE NUMBER IS ASSIGNED AT ISSUE, FROM A SEQUENCE TABLE (DD-10, §2.6). The counter
-- `document_number_sequence (legal_entity_id, doc_kind, year, next)` is a plain row the
-- issue code locks and increments INSIDE its own transaction; the number itself is written
-- onto the document. One table for invoices, credit notes and quotations because the
-- FORMAT is the same fact (INV-YYYY-NNNN / CN-YYYY-NNNN) and a second sequence table is a
-- second place a year's counter can go missing.
--
-- INV-19 IS A FAMILY OF TRIGGERS (R-5, D5, D7, E4, E10), every one raising ERRCODE P7001
-- with «(INV-19)» in the message so the API maps `InvoiceImmutable` without parsing text:
--   · `billing_line_immutable_when_issued` — BEFORE INSERT OR UPDATE OR DELETE. A line may
--     not be attached to an issued/credited/superseded invoice or an issued credit note,
--     and once attached it is frozen. The ONE exception (D6, PD-107): an UPDATE whose ONLY
--     difference is `person_id` passes — a person merge moves the reconciliation link, and
--     `person_id` never reaches an invoice (spec §1.2).
--   · `invoice_line_immutable_when_issued` — the same INSERT/UPDATE/DELETE rail for the
--     document rows; a DRAFT's line is voided in place (`voided_at`) and re-inserted.
--   · `invoice_immutable_when_issued` (D5) — an issued/credited/superseded invoice freezes
--     entirely except the two moves §2.6/§2.7 name: `status` issued → credited | superseded,
--     credited → superseded, and `superseded_by_invoice_id` NULL → a value alongside it.
--   · `credit_note_immutable_when_issued` / `credit_note_line_immutable_when_issued` (D5,
--     E10) — once a credit note is `issued` it is frozen (void is a pre-issue action; no
--     spec line licenses voiding an issued one — reported in the delta-1 handoff).
--
-- ONE ORIGINAL SET OF LINES survives an issue; corrections (§2.7) are NEW billing_lines
-- carrying `adjusts_billing_line_id`, landing on a credit note here or the next period's
-- invoice. `credit_note` carries the second-approver CHECK `approved_by <> prepared_by`
-- (spec §1.2, §6.6 B-6).
--
-- MONEY AT FULL PRECISION (E7). `invoice_line`/`credit_note_line` mirror billing_line:
-- `quantity_seconds` for hour lines and `quantity` for month/unit lines, `unit_rate
-- NUMERIC(40,20)` (a half-up NUMERIC(18,4) would round an aggregated rate — the exact
-- defect R-6 cites), and `amount NUMERIC(18,4)` (a sum of 4-dp line amounts is exact, so
-- no fourth truncation site).
--
-- FK ORDERING. `billing_line.invoice_id` / `credit_note_id` get their FKs at the foot of
-- this file, after both tables exist. Phase 1's `commercial_contract.invoice_template_id`
-- gains its FK here too — NOT VALID, because A-1 wrote free text into it before this table
-- existed (`commercial-contract.service.ts`).

-- --------------------------------------------------------------- invoice_template
-- Third meeting §3: «templates and parameters are configuration, not a screen»; phase 8
-- renders `layout`, this phase stores and validates it.
CREATE TABLE invoice_template (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  code                   TEXT NOT NULL,
  name_ar                TEXT NOT NULL,
  -- NULL = a shared template; set = this contract's own.
  commercial_contract_id TEXT REFERENCES commercial_contract(id),
  -- sections, column set, grouping (by title | by title×class), header fields, footer
  -- text, language, number format. Data, never code (spec §1.2 PLAN).
  layout                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_from             DATE NOT NULL,
  valid_to               DATE,
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT invoice_template_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to),
  -- A code names one template of a legal entity as of a start date; the (code, valid_from)
  -- pair is what tells versions apart (the price_list idiom, 0102).
  CONSTRAINT invoice_template_code_version UNIQUE (legal_entity_id, code, valid_from)
);

COMMENT ON TABLE invoice_template IS
  'Spec §1.2, third meeting §3. `layout` is data — sections, column set, grouping, header '
  'and footer, language, number format — and phase 8 renders it. Phase 1''s '
  '`commercial_contract.invoice_template_id` gains its FK to this table at the foot of '
  'this file.';
COMMENT ON COLUMN invoice_template.layout IS
  'JSONB validated by the contracts schema at the edge (spec §4). The template is '
  'configuration; a template edited after an invoice was issued never rewrites that '
  'invoice — the invoice keeps `issued_snapshot`.';

-- ------------------------------------------------------------------------ invoice
CREATE TABLE invoice (
  id                       TEXT PRIMARY KEY,
  legal_entity_id          TEXT NOT NULL DEFAULT default_legal_entity_id()
                             REFERENCES legal_entity(id),
  client_id                TEXT NOT NULL REFERENCES client(id),
  commercial_contract_id   TEXT NOT NULL REFERENCES commercial_contract(id),
  work_package_id          TEXT REFERENCES work_package(id),
  period                   CHAR(7) NOT NULL
                             CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  template_id              TEXT REFERENCES invoice_template(id),
  status                   TEXT NOT NULL DEFAULT 'draft'
                             CHECK (status IN ('draft', 'issued', 'credited', 'superseded',
                                               'cancelled')),
  -- INV-YYYY-NNNN per legal entity, assigned ONLY at issue (DD-10, §2.6).
  number                   TEXT,
  issued_at                TIMESTAMPTZ,
  issued_by                TEXT REFERENCES user_account(id),
  subtotal_labor           NUMERIC(18,4) NOT NULL DEFAULT 0,
  subtotal_non_labor       NUMERIC(18,4) NOT NULL DEFAULT 0,
  -- PLAN: next-period corrections carried on this invoice (§2.7).
  subtotal_adjustments     NUMERIC(18,4) NOT NULL DEFAULT 0,
  total                    NUMERIC(18,4) NOT NULL DEFAULT 0,
  -- DD-10: default 0.16 and JOD, both `unconfirmed` on the seeded contracts.
  tax_rate                 NUMERIC(6,4) NOT NULL DEFAULT 0.1600,
  tax                      NUMERIC(18,4) NOT NULL DEFAULT 0,
  currency                 TEXT NOT NULL DEFAULT 'JOD',
  -- PLAN: the document figure at the currency scale (JOD 3 dp, DD-10). This is INV-6's
  -- THIRD truncation site (PD-17, R-6).
  grand_total              NUMERIC(18,3) NOT NULL DEFAULT 0,
  superseded_by_invoice_id TEXT REFERENCES invoice(id),
  supersedes_invoice_id    TEXT REFERENCES invoice(id),
  -- PLAN: the rendered aggregation frozen at issue — what the client was shown.
  issued_snapshot          JSONB,
  -- PLAN: the phase-6 approval that released it, if any.
  client_approval_ref      TEXT,
  -- INV-9: the number of billing lines aggregated. A superset response states its row count.
  line_row_count           INTEGER NOT NULL DEFAULT 0 CHECK (line_row_count >= 0),
  created_by               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by             TEXT,
  cancelled_at             TIMESTAMPTZ,
  cancel_reason_code_id    TEXT REFERENCES reason_code(id),

  -- §2.6: a number and an issue time exist exactly when the invoice is issued (or later).
  CONSTRAINT invoice_number_at_issue CHECK (
    status = 'draft' OR status = 'cancelled'
    OR (number IS NOT NULL AND issued_at IS NOT NULL AND issued_by IS NOT NULL)),
  CONSTRAINT invoice_cancelled_is_complete CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL)),
  -- §2.7: supersession links both ways, and a superseded invoice names its replacement.
  CONSTRAINT invoice_superseded_names_replacement CHECK (
    status <> 'superseded' OR superseded_by_invoice_id IS NOT NULL)
);

-- Numbers are unique per legal entity when present (a NULL number is a draft/cancelled).
CREATE UNIQUE INDEX invoice_number_unique
  ON invoice (legal_entity_id, number) WHERE number IS NOT NULL;
-- E8: two live drafts (or a draft beside its issued original) cannot exist for one scope.
-- `superseded`/`cancelled` are excluded so a supersede's replacement draft fits.
CREATE UNIQUE INDEX invoice_one_live_per_scope
  ON invoice (commercial_contract_id, work_package_id, period)
  NULLS NOT DISTINCT
  WHERE status IN ('draft', 'issued', 'credited');
CREATE INDEX invoice_contract_period ON invoice (commercial_contract_id, period);
CREATE INDEX invoice_client_period ON invoice (client_id, period, status);

COMMENT ON TABLE invoice IS
  'Spec §1.2, §2.6. The number is assigned from `document_number_sequence` inside the '
  'issue transaction; `grand_total` is the document figure at the currency scale (3 dp, '
  'DD-10) and is INV-6''s third truncation site (PD-17, R-6). `issued_snapshot` freezes '
  'exactly what the client was shown. An issued invoice is frozen by '
  '`invoice_immutable_when_issued` (INV-19, D5); a later change is a correction (§2.7).';
COMMENT ON COLUMN invoice.grand_total IS
  'DD-10 / R-6 / PD-17: total + tax at the currency''s document scale (3 dp for JOD). The '
  'third of billing''s three truncations, all of them in money/billing/amounts.ts.';
COMMENT ON COLUMN invoice.issued_snapshot IS
  '§2.6: the rendered aggregation frozen at issue. A template edited afterwards never '
  'rewrites what the client was shown.';

-- -------------------------------------------------------------------- invoice_line
-- FR-BIL-1: aggregated BY TITLE, no names. A person never appears on an invoice line.
CREATE TABLE invoice_line (
  id                TEXT PRIMARY KEY,
  legal_entity_id   TEXT NOT NULL DEFAULT default_legal_entity_id()
                      REFERENCES legal_entity(id),
  invoice_id        TEXT NOT NULL REFERENCES invoice(id),
  sort_order        INTEGER NOT NULL,
  billing_title_id  TEXT REFERENCES job_title(id),
  grade_id          TEXT REFERENCES grade(id),
  hour_class        TEXT CHECK (hour_class IS NULL OR hour_class IN
                      ('regular', 'overtime', 'overtime_holiday',
                       'rest_pay', 'holiday_unworked', 'non_labor')),
  -- FK added in 0706 once `non_labor_item` exists (the deferred-FK pattern).
  non_labor_item_id TEXT,
  -- PLAN: reserved for a logistics module.
  service_ref       TEXT,
  description_ar    TEXT NOT NULL,
  -- E7: mirror billing_line. Hour lines carry integer seconds; month/unit lines carry a
  -- decimal quantity. `unit_rate` is NUMERIC(40,20) so an aggregated rate is never rounded
  -- half-up on insert; `amount` is NUMERIC(18,4) — the sum of 4-dp line amounts is exact.
  quantity_seconds  INTEGER CHECK (quantity_seconds IS NULL OR quantity_seconds >= 0),
  quantity          NUMERIC(18,4),
  uom               TEXT NOT NULL CHECK (uom IN ('hour', 'month', 'unit')),
  unit_rate         NUMERIC(40,20) NOT NULL,
  amount            NUMERIC(18,4) NOT NULL,
  period_of_work    CHAR(7) NOT NULL
                      CHECK (period_of_work ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- INV-9: how many billing lines this row sums.
  source_line_count INTEGER NOT NULL DEFAULT 0 CHECK (source_line_count >= 0),
  -- R-5: a draft's regeneration VOIDS an invoice_line (DELETE is revoked, 0002) rather
  -- than removing it; a trigger at the foot refuses any touch once the invoice is issued.
  voided_at         TIMESTAMPTZ,
  CONSTRAINT invoice_line_quantity_shape CHECK (
    (uom = 'hour' AND quantity_seconds IS NOT NULL AND quantity IS NULL)
    OR (uom <> 'hour' AND quantity_seconds IS NULL AND quantity IS NOT NULL))
);

-- E3: the order is unique among LIVE rows only, so a regeneration that voids an old row
-- and inserts a new one at the same sort_order does not collide.
CREATE UNIQUE INDEX invoice_line_order
  ON invoice_line (invoice_id, sort_order) WHERE voided_at IS NULL;

COMMENT ON TABLE invoice_line IS
  'Spec §1.2, FR-BIL-1, E7. Aggregated by title × grade × hour class and non-labor item, '
  'never by person. `source_line_count` is INV-9''s row count. `unit_rate` is NUMERIC(40,20) '
  'and `amount` NUMERIC(18,4) — an aggregated rate is never rounded on insert, and a sum of '
  '4-dp line amounts is exact. A row aggregates lines of ONE unit_rate: a mid-month rate '
  'change yields TWO rows for the same title×class. `voided_at` (R-5) lets a draft''s '
  'regeneration void a line in place; an issued invoice''s lines are frozen by '
  '`invoice_line_immutable_when_issued` (INV-19).';
COMMENT ON INDEX invoice_line_order IS
  'E3: UNIQUE (invoice_id, sort_order) WHERE voided_at IS NULL — a voided row is out of the '
  'index, so regeneration re-uses its sort_order without a collision.';

-- --------------------------------------------------------------------- credit_note
CREATE TABLE credit_note (
  id            TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id()
                    REFERENCES legal_entity(id),
  invoice_id    TEXT NOT NULL REFERENCES invoice(id),
  number        TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'pending_second_approval', 'approved',
                                    'issued', 'void')),
  reason_code_id TEXT NOT NULL REFERENCES reason_code(id),
  note          TEXT,
  prepared_by   TEXT NOT NULL REFERENCES user_account(id),
  prepared_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by   TEXT REFERENCES user_account(id),
  approved_at   TIMESTAMPTZ,
  issued_at     TIMESTAMPTZ,
  issued_by     TEXT REFERENCES user_account(id),
  total         NUMERIC(18,4) NOT NULL DEFAULT 0,
  tax           NUMERIC(18,4) NOT NULL DEFAULT 0,
  currency      TEXT NOT NULL DEFAULT 'JOD',
  grand_total   NUMERIC(18,3) NOT NULL DEFAULT 0,

  -- spec §1.2 / §6.6 B-6: the second approver is a DIFFERENT person from the preparer.
  CONSTRAINT credit_note_second_approver CHECK (
    approved_by IS NULL OR approved_by <> prepared_by),
  -- An approval is one act with a time; the two travel together.
  CONSTRAINT credit_note_approval_complete CHECK (
    (approved_by IS NULL) = (approved_at IS NULL)),
  -- E9: an approved or issued credit note names its approver.
  CONSTRAINT credit_note_approved_has_approver CHECK (
    status NOT IN ('approved', 'issued') OR approved_by IS NOT NULL),
  -- E9: an issued credit note has its number (assigned at issue, DD-10).
  CONSTRAINT credit_note_issued_has_number CHECK (
    status <> 'issued' OR number IS NOT NULL),
  CONSTRAINT credit_note_issued_complete CHECK (
    (status = 'issued') = (issued_at IS NOT NULL AND issued_by IS NOT NULL))
);

CREATE UNIQUE INDEX credit_note_number_unique
  ON credit_note (legal_entity_id, number) WHERE number IS NOT NULL;
CREATE INDEX credit_note_invoice ON credit_note (invoice_id, status);

COMMENT ON TABLE credit_note IS
  'Spec §1.2, §6.6 B-6, DD-10. The second-approver CHECK (`approved_by <> prepared_by`) '
  'is the segregation of duties as a schema fact. `number` (CN-YYYY-NNNN) is assigned at '
  'issue from `document_number_sequence`. A credit note is where a correction on an issued '
  'invoice lands when `correction_policy = credit_note` (§2.7). Once issued it is frozen '
  '(D5): void is a pre-issue action.';

-- ---------------------------------------------------------------- credit_note_line
CREATE TABLE credit_note_line (
  id               TEXT PRIMARY KEY,
  legal_entity_id  TEXT NOT NULL DEFAULT default_legal_entity_id()
                     REFERENCES legal_entity(id),
  credit_note_id   TEXT NOT NULL REFERENCES credit_note(id),
  -- §1.2: the ADJUSTING billing_line (its `adjusts_billing_line_id` is set).
  billing_line_id  TEXT NOT NULL REFERENCES billing_line(id),
  billing_title_id TEXT REFERENCES job_title(id),
  hour_class       TEXT CHECK (hour_class IS NULL OR hour_class IN
                      ('regular', 'overtime', 'overtime_holiday',
                       'rest_pay', 'holiday_unworked', 'non_labor')),
  -- E7: mirror billing_line's shape.
  quantity_seconds INTEGER CHECK (quantity_seconds IS NULL OR quantity_seconds >= 0),
  quantity         NUMERIC(18,4),
  uom              TEXT NOT NULL CHECK (uom IN ('hour', 'month', 'unit')),
  unit_rate        NUMERIC(40,20),
  amount           NUMERIC(18,4),
  period_of_work   CHAR(7)
                     CHECK (period_of_work IS NULL OR period_of_work ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- E11: a draft credit note drops a line by voiding it (DELETE is revoked, 0002).
  voided_at        TIMESTAMPTZ,
  CONSTRAINT credit_note_line_quantity_shape CHECK (
    (uom = 'hour' AND quantity_seconds IS NOT NULL AND quantity IS NULL)
    OR (uom <> 'hour' AND quantity_seconds IS NULL AND quantity IS NOT NULL))
);

COMMENT ON TABLE credit_note_line IS
  'Spec §1.2, E7, E11. Each row names the ADJUSTING billing_line it carries onto the '
  'credit note (§2.7): a correction is a new line, and this is the document that shows it. '
  'Money mirrors billing_line (unit_rate NUMERIC(40,20), amount NUMERIC(18,4)). `voided_at` '
  'lets a draft drop a line without DELETE (INV-10).';

-- ---------------------------------------------------- document_number_sequence
CREATE TABLE document_number_sequence (
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id()
                    REFERENCES legal_entity(id),
  doc_kind        TEXT NOT NULL CHECK (doc_kind IN ('invoice', 'credit_note', 'quotation')),
  year            INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  next            INTEGER NOT NULL DEFAULT 1 CHECK (next >= 1),
  PRIMARY KEY (legal_entity_id, doc_kind, year)
);

COMMENT ON TABLE document_number_sequence IS
  'DD-10, §2.6. The counter only; the NUMBER is assigned by the issue code inside its own '
  'transaction, which locks the row (`SELECT … FOR UPDATE`), reads `next`, increments it, '
  'and writes the rendered number onto the document. INV-YYYY-NNNN / CN-YYYY-NNNN.';

-- ------------------------------------- the deferred FKs to billing_line (see header)
ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_invoice_fk
    FOREIGN KEY (invoice_id) REFERENCES invoice(id),
  ADD CONSTRAINT billing_line_credit_note_fk
    FOREIGN KEY (credit_note_id) REFERENCES credit_note(id);

-- ---------------------- phase 1's commercial_contract.invoice_template_id gains its FK
-- A-1 writes FREE TEXT into this column today (`commercial-contract.service.ts`), so the
-- key is added NOT VALID and the existing values are COUNTED, never deleted or rewritten.
-- On a database whose existing values all match a template the constraint is validated in
-- the same breath; on one where they do not it stays NOT VALID and the NOTICE states how
-- many rows are involved, so the operator sees the gap rather than a failed migration.
DO $$
DECLARE orphan_count integer;
BEGIN
  SELECT count(*) INTO orphan_count
    FROM commercial_contract cc
   WHERE cc.invoice_template_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM invoice_template t WHERE t.id = cc.invoice_template_id);
  RAISE NOTICE
    'commercial_contract.invoice_template_id: % existing value(s) match no invoice_template '
    '(free text written by A-1 before this table existed); they are kept as-is and the FK '
    'stays NOT VALID', orphan_count;
END
$$;

ALTER TABLE commercial_contract
  ADD CONSTRAINT commercial_contract_invoice_template_fk
  FOREIGN KEY (invoice_template_id) REFERENCES invoice_template(id) NOT VALID;

DO $$
DECLARE orphan_count integer;
BEGIN
  SELECT count(*) INTO orphan_count
    FROM commercial_contract cc
   WHERE cc.invoice_template_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM invoice_template t WHERE t.id = cc.invoice_template_id);
  IF orphan_count = 0 THEN
    ALTER TABLE commercial_contract
      VALIDATE CONSTRAINT commercial_contract_invoice_template_fk;
  END IF;
END
$$;

-- ------------------------------------------------------------- INV-19, the rails
-- Every function below raises ERRCODE P7001 with «(INV-19)» in the message (E19a), so the
-- API maps `InvoiceImmutable` without parsing text.

-- billing_line: a line may not be attached to an issued document, and once attached it is
-- frozen. The one exception is a person_id-only UPDATE (D6, PD-107).
CREATE FUNCTION billing_line_immutable_when_issued() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE doc_issued boolean;
BEGIN
  -- D6: a person merge moves ONLY person_id; `person_id` never reaches an invoice (spec
  -- §1.2), so this UPDATE passes even on an issued line.
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'person_id') = (to_jsonb(OLD) - 'person_id') THEN
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    IF OLD.invoice_id IS NOT NULL THEN
      SELECT (i.status IN ('issued', 'credited', 'superseded')) INTO doc_issued
        FROM invoice i WHERE i.id = OLD.invoice_id;
      IF COALESCE(doc_issued, false) THEN
        RAISE EXCEPTION 'billing line % belongs to issued invoice % and is immutable (INV-19)',
          OLD.id, OLD.invoice_id
          USING ERRCODE = 'P7001';
      END IF;
    END IF;
    IF OLD.credit_note_id IS NOT NULL THEN
      SELECT (cn.status = 'issued') INTO doc_issued
        FROM credit_note cn WHERE cn.id = OLD.credit_note_id;
      IF COALESCE(doc_issued, false) THEN
        RAISE EXCEPTION 'billing line % belongs to issued credit note % and is immutable (INV-19)',
          OLD.id, OLD.credit_note_id
          USING ERRCODE = 'P7001';
      END IF;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF NEW.invoice_id IS NOT NULL THEN
      SELECT (i.status IN ('issued', 'credited', 'superseded')) INTO doc_issued
        FROM invoice i WHERE i.id = NEW.invoice_id;
      IF COALESCE(doc_issued, false) THEN
        RAISE EXCEPTION 'billing line % cannot be attached to issued invoice % (INV-19)',
          NEW.id, NEW.invoice_id
          USING ERRCODE = 'P7001';
      END IF;
    END IF;
    IF NEW.credit_note_id IS NOT NULL THEN
      SELECT (cn.status = 'issued') INTO doc_issued
        FROM credit_note cn WHERE cn.id = NEW.credit_note_id;
      IF COALESCE(doc_issued, false) THEN
        RAISE EXCEPTION 'billing line % cannot be attached to issued credit note % (INV-19)',
          NEW.id, NEW.credit_note_id
          USING ERRCODE = 'P7001';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION billing_line_immutable_when_issued() IS
  'INV-19, R-5, D6, D7, E4. A line may not be attached to an issued invoice/credit note, '
  'and once attached it is frozen against UPDATE and DELETE. The single exception is a '
  'person_id-only UPDATE (a merge, PD-107). SQLSTATE P7001 is the assertable contract.';

CREATE TRIGGER billing_line_immutable_when_issued
  BEFORE INSERT OR UPDATE OR DELETE ON billing_line
  FOR EACH ROW EXECUTE FUNCTION billing_line_immutable_when_issued();

-- invoice_line: the same rail. A DRAFT's line may be voided/regenerated; an issued one is
-- frozen.
CREATE FUNCTION invoice_line_immutable_when_issued() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE inv_issued boolean;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.invoice_id IS NOT NULL THEN
    SELECT (i.status IN ('issued', 'credited', 'superseded')) INTO inv_issued
      FROM invoice i WHERE i.id = OLD.invoice_id;
    IF COALESCE(inv_issued, false) THEN
      RAISE EXCEPTION 'invoice line % belongs to issued invoice % and is immutable (INV-19)',
        OLD.id, OLD.invoice_id
        USING ERRCODE = 'P7001';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.invoice_id IS NOT NULL THEN
    SELECT (i.status IN ('issued', 'credited', 'superseded')) INTO inv_issued
      FROM invoice i WHERE i.id = NEW.invoice_id;
    IF COALESCE(inv_issued, false) THEN
      RAISE EXCEPTION 'invoice line % cannot be attached to issued invoice % (INV-19)',
        NEW.id, NEW.invoice_id
        USING ERRCODE = 'P7001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION invoice_line_immutable_when_issued() IS
  'INV-19, R-5, E4. An invoice_line may not be attached to an issued invoice, and once '
  'attached it is frozen (UPDATE/DELETE both raise). A draft''s line is voided in place '
  '(`voided_at`) and re-inserted on regeneration.';

CREATE TRIGGER invoice_line_immutable_when_issued
  BEFORE INSERT OR UPDATE OR DELETE ON invoice_line
  FOR EACH ROW EXECUTE FUNCTION invoice_line_immutable_when_issued();

-- invoice: the ROW itself freezes once issued (D5). Only the two moves §2.6/§2.7 name are
-- allowed; DELETE always raises.
CREATE FUNCTION invoice_immutable_when_issued() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status NOT IN ('issued', 'credited', 'superseded') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice % is % and is immutable (INV-19)', OLD.id, OLD.status
      USING ERRCODE = 'P7001';
  END IF;

  -- Everything except status and superseded_by_invoice_id must be byte-identical.
  IF (to_jsonb(NEW) - 'status' - 'superseded_by_invoice_id')
       IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'superseded_by_invoice_id') THEN
    RAISE EXCEPTION
      'invoice % is % and is immutable (INV-19): only status and superseded_by_invoice_id may move',
      OLD.id, OLD.status
      USING ERRCODE = 'P7001';
  END IF;

  IF NEW.status = OLD.status THEN
    IF NEW.superseded_by_invoice_id IS DISTINCT FROM OLD.superseded_by_invoice_id THEN
      RAISE EXCEPTION 'invoice % is % and is immutable (INV-19)', OLD.id, OLD.status
        USING ERRCODE = 'P7001';
    END IF;
    RETURN NEW;
  END IF;

  IF (OLD.status = 'issued' AND NEW.status IN ('credited', 'superseded'))
     OR (OLD.status = 'credited' AND NEW.status = 'superseded') THEN
    IF NEW.status = 'superseded' AND NEW.superseded_by_invoice_id IS NULL THEN
      RAISE EXCEPTION
        'invoice % moving to superseded must name its replacement (INV-19)', OLD.id
        USING ERRCODE = 'P7001';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'invoice % cannot move from % to % (INV-19)', OLD.id, OLD.status, NEW.status
    USING ERRCODE = 'P7001';
END
$$;

COMMENT ON FUNCTION invoice_immutable_when_issued() IS
  'INV-19, D5. An issued/credited/superseded invoice freezes except: status issued → '
  'credited | superseded, credited → superseded, and superseded_by_invoice_id NULL → a '
  'value alongside status → superseded. Anything else, and every DELETE, raises P7001.';

CREATE TRIGGER invoice_immutable_when_issued
  BEFORE UPDATE OR DELETE ON invoice
  FOR EACH ROW EXECUTE FUNCTION invoice_immutable_when_issued();

-- credit_note: frozen entirely once issued (D5). Void is a pre-issue action.
CREATE FUNCTION credit_note_immutable_when_issued() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'issued' THEN
    RAISE EXCEPTION 'credit note % is issued and is immutable (INV-19)', OLD.id
      USING ERRCODE = 'P7001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION credit_note_immutable_when_issued() IS
  'INV-19, D5, E10. Once a credit note is issued it is frozen against UPDATE and DELETE. '
  'No spec line licenses voiding an issued credit note, so void is pre-issue only.';

CREATE TRIGGER credit_note_immutable_when_issued
  BEFORE UPDATE OR DELETE ON credit_note
  FOR EACH ROW EXECUTE FUNCTION credit_note_immutable_when_issued();

-- credit_note_line: frozen for an issued credit note (E10).
CREATE FUNCTION credit_note_line_immutable_when_issued() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE cn_issued boolean;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.credit_note_id IS NOT NULL THEN
    SELECT (cn.status = 'issued') INTO cn_issued
      FROM credit_note cn WHERE cn.id = OLD.credit_note_id;
    IF COALESCE(cn_issued, false) THEN
      RAISE EXCEPTION 'credit note line % belongs to an issued credit note and is immutable (INV-19)',
        OLD.id
        USING ERRCODE = 'P7001';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.credit_note_id IS NOT NULL THEN
    SELECT (cn.status = 'issued') INTO cn_issued
      FROM credit_note cn WHERE cn.id = NEW.credit_note_id;
    IF COALESCE(cn_issued, false) THEN
      RAISE EXCEPTION 'credit note line % cannot be attached to an issued credit note (INV-19)',
        NEW.id
        USING ERRCODE = 'P7001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION credit_note_line_immutable_when_issued() IS
  'INV-19, E10. A credit_note_line may not be attached to an issued credit note, and once '
  'attached it is frozen.';

CREATE TRIGGER credit_note_line_immutable_when_issued
  BEFORE INSERT OR UPDATE OR DELETE ON credit_note_line
  FOR EACH ROW EXECUTE FUNCTION credit_note_line_immutable_when_issued();

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT / INSERT / UPDATE and NO DELETE on the document and template tables
-- (INV-10). `document_number_sequence` keeps UPDATE because the issue transaction advances
-- the counter; a DELETE would be the way to reissue a consumed number, so it is withheld.
REVOKE DELETE, TRUNCATE ON invoice, invoice_line, credit_note, credit_note_line,
  invoice_template, document_number_sequence FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON invoice FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON invoice_line FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON credit_note FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON credit_note_line FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON invoice_template FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON document_number_sequence FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON invoice TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON invoice_line TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON credit_note TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON credit_note_line TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON invoice_template TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON document_number_sequence TO %I', app);
END
$$;
