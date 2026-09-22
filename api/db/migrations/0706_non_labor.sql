-- 0706 · non_labor_item (the catalog) and non_labor_usage (what puts one on an invoice)
--
-- Spec §1.1, FR-BIL-2, third meeting §4.6, R-6 and R-13 (orchestrator rulings v2,
-- 22 Sep 2026).
--
-- THE CATALOG (non_labor_item). Materials, consumables, rented tools, crane, dump truck,
-- scaffolding, refractories. `kind_id` points at the phase-1 `non_labor_kind` LOOKUP, not
-- an enum, so a logistics module can add its own kind without a migration (spec §1.1 PLAN;
-- 0102's `non_labor_kind` table is the editor). `cost_rate` is optional and, when present,
-- feeds profitability's `non_labour_cost` (§2.12).
--
-- THE USAGE ROW (non_labor_usage). The PRD has the catalog and says the items «appear on
-- the invoice»; this is the row that puts them there: each usage produces exactly one
-- `billing_line(source_kind = 'non_labor')` and carries its `billing_line_id`.
--
-- R-6: `non_labor_usage` STORES NO AMOUNT. Spec §1.1's sketch listed `amount`, but the
-- line's amount is `billing_line.amount = trunc(quantity × unit_rate, 4)` through the ONE
-- billing amounts module (money/billing/amounts.ts). A second amount column is a second
-- truncation — exactly what INV-6 and PD-17 exist to forbid. The usage keeps `quantity`
-- and `unit_rate`; the LINE keeps the money.
--
-- FK ORDERING. `billing_line.non_labor_usage_id` (0703) and `invoice_line.non_labor_item_id`
-- (0704) were left unconstrained until this table existed; both FKs are added at the foot.

-- ------------------------------------------------------------- non_labor_item
CREATE TABLE non_labor_item (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  code                   TEXT NOT NULL,
  -- The A-6 lookup (0102's `non_labor_kind`), never an enum: asset · material ·
  -- rented_equipment · consumable · tool · scaffolding · refractory (third meeting §4.6).
  kind_id                TEXT NOT NULL REFERENCES non_labor_kind(id),
  description_ar         TEXT NOT NULL,
  description_en         TEXT,
  uom                    TEXT NOT NULL,
  unit_rate              NUMERIC(18,4) NOT NULL,
  -- Optional: when present, profitability's non_labour_cost reads it (§2.12).
  cost_rate              NUMERIC(18,4),
  valid_from             DATE NOT NULL,
  valid_to               DATE,
  retired_at             TIMESTAMPTZ,
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT non_labor_item_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to),
  CONSTRAINT non_labor_item_cost_rate_nonnegative CHECK (cost_rate IS NULL OR cost_rate >= 0)
);

-- E19d: the code is unique among LIVE items only. A retired item keeps its code (and every
-- historical reference), so a re-listed code does not collide with the row it replaced —
-- matching the comment's own claim that a price change is a retired row and a new one.
CREATE UNIQUE INDEX non_labor_item_code_live
  ON non_labor_item (commercial_contract_id, code)
  WHERE retired_at IS NULL;

COMMENT ON TABLE non_labor_item IS
  'Spec §1.1, FR-BIL-2. The catalog, per contract: kind (a lookup), description, uom, sale '
  'rate and an optional cost rate. A retired item keeps every historical reference '
  '(INV-10); a price change is a retired row and a new one.';
COMMENT ON COLUMN non_labor_item.kind_id IS
  'The phase-1 A-6 lookup `non_labor_kind` (0102), never an enum, so a logistics module can '
  'add its own kind (spec §1.1 PLAN, third meeting §4.6).';

-- ------------------------------------------------------------- non_labor_usage
CREATE TABLE non_labor_usage (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  non_labor_item_id      TEXT NOT NULL REFERENCES non_labor_item(id),
  work_package_id        TEXT NOT NULL REFERENCES work_package(id),
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  period                 CHAR(7) NOT NULL
                           CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  used_on                DATE NOT NULL,
  quantity               NUMERIC(18,4) NOT NULL,
  unit_rate              NUMERIC(18,4) NOT NULL,
  -- R-6: NO `amount` here. The line's amount is the product through the one billing
  -- amounts module; a column here would be a second truncation point (INV-6, PD-17).
  note                   TEXT,
  evidence_key           TEXT,
  recorded_by            TEXT NOT NULL REFERENCES user_account(id),
  recorded_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The billing_line this usage produced (`source_kind = 'non_labor'`), once the run has
  -- priced it. Nullable until then.
  billing_line_id        TEXT REFERENCES billing_line(id),
  -- E12: a usage recorded in error is VOIDED (DELETE is revoked, INV-10), never removed.
  voided_at              TIMESTAMPTZ,
  void_reason_code_id    TEXT REFERENCES reason_code(id),
  CONSTRAINT non_labor_usage_quantity_nonnegative CHECK (quantity >= 0),
  -- E19c: the usage's `period` IS the month of `used_on`; two spellings of one month is how
  -- a usage falls out of the period it was recorded in.
  CONSTRAINT non_labor_usage_period_matches_used_on CHECK (
    period = to_char(used_on, 'YYYY-MM')),
  -- E12: a void is one act — the time and its reason code travel together.
  CONSTRAINT non_labor_usage_void_consistent CHECK (
    (voided_at IS NULL) = (void_reason_code_id IS NULL))
);

CREATE INDEX non_labor_usage_package_period
  ON non_labor_usage (work_package_id, period);
CREATE INDEX non_labor_usage_item ON non_labor_usage (non_labor_item_id);

COMMENT ON TABLE non_labor_usage IS
  'Spec §1.1 PLAN, R-6. The row that puts a non-labor item on an invoice: each usage '
  'produces exactly one billing_line(source_kind = non_labor). It stores `quantity` and '
  '`unit_rate` and NO amount — the line''s amount is trunc(quantity × unit_rate, 4) through '
  'money/billing/amounts.ts, so there is exactly one truncation for this money (INV-6). A '
  'usage recorded in error is voided (`voided_at` + `void_reason_code_id`), never deleted '
  '(E12).';

-- ------------------------------------- the deferred FKs (see the header)
ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_non_labor_usage_fk
    FOREIGN KEY (non_labor_usage_id) REFERENCES non_labor_usage(id);

ALTER TABLE invoice_line
  ADD CONSTRAINT invoice_line_non_labor_item_fk
    FOREIGN KEY (non_labor_item_id) REFERENCES non_labor_item(id);

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT / INSERT / UPDATE and NO DELETE (INV-10). An item is retired by
-- `retired_at`; a usage records what was recorded.
REVOKE DELETE, TRUNCATE ON non_labor_item, non_labor_usage FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON non_labor_item FROM %I', app);
  EXECUTE format('REVOKE DELETE, TRUNCATE ON non_labor_usage FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON non_labor_item TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON non_labor_usage TO %I', app);
END
$$;
