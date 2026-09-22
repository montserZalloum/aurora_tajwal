-- 0701 · the commercial parameters phase 7's billing reads, on commercial_contract
--
-- R-10 (orchestrator rulings v2, 22 Sep 2026): «the commercial parameters spec §3 assumes
-- are ADDED, with a writer. No home exists today (`legal_entity` 0003 has only `tax_id`;
-- `payroll_setting` 0500 has none).» Phase 1 put NO contract-scope billing columns on
-- `commercial_contract`; phase 7's price resolution (§2.2), invoice assembly (§2.6) and
-- profitability (§2.12) all read them, so they land here rather than in a later table.
--
-- The WRITER is A-1 (`kernel/org/commercial-contract.service.ts`), the commercial side —
-- «the same ownership the 21 Sep call gave `billing_rate`» (R-10). Wave 0 adds the columns
-- and the contracts fields; A-1's editable card is T16, not this migration. Spec §3's
-- table names these as «contract-scope parameters (not kinds; columns on
-- commercial_contract from phase 1, surfaced on A-1)»; phase 1 did not add them, so this
-- is the migration that makes §3's row true.
--
-- `unconfirmed` is the house idiom (0200:540, `special_period_adjustment.unconfirmed`;
-- DD-10, DD-8): a shipped default nobody has confirmed is FLAGGED, never silently
-- treated as agreed. `billing_terms_unconfirmed` is the contract-level flag the seed sets
-- until the customer's commercial side confirms tax, currency and the invoice basis.
--
-- Grants: inherited from 0002's default privileges (SELECT, INSERT, UPDATE, never DELETE,
-- INV-10) — a commercial contract is edited in place until a successor row replaces it.

ALTER TABLE commercial_contract
  -- FR-BIL-3 through the BILLING lens (R-10): «the client pays the weekly rest wherever a
  -- `rest_entitlement` exists for the worker». FR-BIL-3 is about the WORKER's pay type;
  -- `rest_entitlement` hangs off each payslip (0505), so this column does not restate it —
  -- it says whether the CLIENT is billed for it.
  ADD COLUMN bills_rest_pay BOOLEAN NOT NULL DEFAULT false,
  -- {"overtime":"1.2500","overtime_holiday":"1.5000",…} — decimal STRINGS, scale 4, never
  -- JS numbers (INV-5). A class with NO key here means §2.2's precedence step 2 does not
  -- apply to it; it is NEVER an implied 1.0 (R-10), because a silent multiplier is the
  -- «silent zero» defect wearing a price.
  ADD COLUMN billing_class_multipliers JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- §2.12: what the employer-share display in payroll means to profitability.
  ADD COLUMN cost_basis TEXT NOT NULL DEFAULT 'gross_plus_employer_ss',
  -- DD-10: tax 16 %, currency JOD, both `unconfirmed` until the customer confirms.
  -- NUMERIC(6,4) like every rate; scale 4 is the schema's money scale (CONVENTIONS §3).
  ADD COLUMN tax_rate NUMERIC(6,4) NOT NULL DEFAULT 0.1600,
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'JOD',
  -- §2.6: whether the invoice total is COMPUTED by the run or read from a signed sheet.
  -- The prototype's customers produce signed daily sheets; «computed» is the system's
  -- default until the client says otherwise (R-10).
  ADD COLUMN billing_invoice_basis TEXT NOT NULL DEFAULT 'computed',
  -- The house `unconfirmed` idiom: true until the customer's commercial side confirms
  -- the four parameters above. A report can count contracts still carrying it.
  ADD COLUMN billing_terms_unconfirmed BOOLEAN NOT NULL DEFAULT true;

-- Named so a reader and a future migration can find them by intent, not by Postgres's
-- auto-generated `commercial_contract_cost_basis_check`.
ALTER TABLE commercial_contract
  ADD CONSTRAINT commercial_contract_cost_basis_valid
    CHECK (cost_basis IN ('gross', 'gross_plus_employer_ss')),
  ADD CONSTRAINT commercial_contract_billing_invoice_basis_valid
    CHECK (billing_invoice_basis IN ('computed', 'signed_sheet')),
  -- E19c: a rate, not a multiplier — 0 ≤ tax_rate < 1 (1.0 would double the total).
  ADD CONSTRAINT commercial_contract_tax_rate_sane
    CHECK (tax_rate >= 0 AND tax_rate < 1),
  ADD CONSTRAINT commercial_contract_currency_shape
    CHECK (currency ~ '^[A-Z]{3}$'),
  -- E19c: the multipliers are a JSON OBJECT of decimal strings, never an array or scalar.
  ADD CONSTRAINT commercial_contract_billing_class_multipliers_is_object
    CHECK (jsonb_typeof(billing_class_multipliers) = 'object');

COMMENT ON COLUMN commercial_contract.bills_rest_pay IS
  'FR-BIL-3, R-10. Whether this client pays for the weekly rest the worker is entitled '
  'to (`rest_entitlement`, 0505). Distinct from the worker''s pay type: a monthly contract '
  'is billed rest, a daily-wage contract is not.';
COMMENT ON COLUMN commercial_contract.billing_class_multipliers IS
  '§2.2 precedence step 2 (R-10): {hour_class: "1.2500"} decimal STRINGS applied to '
  '`employment_contract.billing_rate` for the premium classes. A class with no key means '
  'the multiplier does not apply — NEVER an implied 1.0 (a silent multiplier is a silent '
  'price).';
COMMENT ON COLUMN commercial_contract.cost_basis IS
  '§2.12: gross | gross_plus_employer_ss. The employer SS share is display-only on the '
  'payslip (0504) but a real cost; this says which base profitability subtracts.';
COMMENT ON COLUMN commercial_contract.tax_rate IS
  'DD-10, R-10: the contract''s tax rate, NUMERIC(6,4), default 0.1600. Tagged '
  '`billing_terms_unconfirmed` until the commercial side confirms it.';
COMMENT ON COLUMN commercial_contract.currency IS
  'DD-10: the document currency. JOD is the shipped default; the invoice and credit-note '
  '`grand_total` are stored at this currency''s 3-dp scale (R-6).';
COMMENT ON COLUMN commercial_contract.billing_invoice_basis IS
  '§2.6, R-10: computed | signed_sheet. Which total the issue transaction freezes.';
COMMENT ON COLUMN commercial_contract.billing_terms_unconfirmed IS
  'The house `unconfirmed` idiom (0200:540): true until the commercial side confirms '
  'tax_rate, currency and billing_invoice_basis. A report counts contracts still carrying '
  'it rather than treating a shipped default as agreed.';
