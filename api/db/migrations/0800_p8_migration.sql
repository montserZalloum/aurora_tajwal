-- 0800 · Phase 8 opening balances and migration provenance (spec §1.1; R-1, R-5–R-9, A-4, A-6, A-7).

CREATE TABLE opening_balance_batch (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  as_of_date DATE NOT NULL,
  label_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','entering','reconciling','reconciled','posted','void')),
  opened_by TEXT NOT NULL REFERENCES user_account(id),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by TEXT REFERENCES user_account(id),
  closed_at TIMESTAMPTZ,
  customer_control_sheet_key TEXT,
  control_source TEXT NOT NULL CHECK (control_source IN ('customer','internal')),
  notes TEXT,
  CONSTRAINT opening_balance_batch_closed_attributed CHECK ((closed_by IS NULL) = (closed_at IS NULL))
);
CREATE UNIQUE INDEX opening_balance_batch_one_active_per_entity
  ON opening_balance_batch (legal_entity_id)
  WHERE status IN ('open','entering','reconciling','reconciled');
COMMENT ON TABLE opening_balance_batch IS 'Opening balance cutover batch and its control source (Phase 8 spec §1.1; R-1, A-6).';
COMMENT ON COLUMN opening_balance_batch.id IS 'Stable batch key (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.legal_entity_id IS 'Tenant boundary for this batch (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.as_of_date IS 'Cutover date; plans after this date are not opening balances (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.label_ar IS 'Human-readable batch label (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.status IS 'Batch lifecycle; one active batch per entity (Phase 8 spec §1.1; A-6).';
COMMENT ON COLUMN opening_balance_batch.opened_by IS 'Actor who opened the batch (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.opened_at IS 'Batch opening instant (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.closed_by IS 'Actor who closed or voided the batch (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.closed_at IS 'Batch closure instant (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.customer_control_sheet_key IS 'Stored customer control sheet evidence (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_batch.control_source IS 'Customer evidence permits reconciliation close; internal source needs explicit permission (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN opening_balance_batch.notes IS 'Batch notes (Phase 8 spec §1.1; R-1).';

CREATE TABLE opening_balance_plan (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES opening_balance_batch(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  person_id TEXT NOT NULL REFERENCES person(id),
  employment_contract_id TEXT REFERENCES employment_contract(id),
  kind TEXT NOT NULL CHECK (kind IN ('advance_plan','withheld_unvouchered','suspense','leave_balance','ss_registered_wage','hire_date','in_flight_transfer','open_review_item')),
  status TEXT NOT NULL DEFAULT 'entered' CHECK (status IN ('entered','verified','posted','void')),
  amount NUMERIC(18,4),
  days NUMERIC(6,2),
  leave_type_id TEXT REFERENCES leave_type(id),
  contract_year_anchor DATE,
  expires_on DATE,
  voucher_no TEXT,
  voucher_date DATE,
  disbursed_channel TEXT CHECK (disbursed_channel IS NULL OR disbursed_channel IN ('bank','cash','exchange_house','wallet')),
  installments_total INTEGER,
  installments_posted INTEGER,
  hold_reason_code_id TEXT REFERENCES reason_code(id),
  held_since DATE,
  ss_enrolled BOOLEAN,
  ss_number TEXT,
  ss_enrolled_from DATE,
  hire_date DATE,
  transfer_from_ref JSONB,
  transfer_to_ref JSONB,
  transfer_kind TEXT CHECK (transfer_kind IS NULL OR transfer_kind IN ('نقل_department_hours','على_راتبه_cycle_to_monthly')),
  transfer_seconds INTEGER,
  review_kind TEXT,
  review_subject_ref JSONB,
  source_ref TEXT NOT NULL CHECK (length(btrim(source_ref)) > 0),
  note TEXT,
  entered_by TEXT NOT NULL REFERENCES user_account(id),
  entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by TEXT REFERENCES user_account(id),
  verified_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ,
  posted_ref JSONB,
  void_reason_code_id TEXT REFERENCES reason_code(id),
  voided_by TEXT REFERENCES user_account(id),
  voided_at TIMESTAMPTZ,
  superseded_by_plan_id TEXT REFERENCES opening_balance_plan(id),
  CONSTRAINT opening_balance_plan_advance_check CHECK (kind <> 'advance_plan' OR (amount IS NOT NULL AND amount > 0 AND voucher_no IS NOT NULL AND length(btrim(voucher_no)) > 0 AND disbursed_channel IS NOT NULL AND installments_total IS NOT NULL AND installments_total >= 1 AND installments_posted IS NOT NULL AND installments_posted BETWEEN 0 AND installments_total)),
  CONSTRAINT opening_balance_plan_withheld_check CHECK (kind <> 'withheld_unvouchered' OR (amount IS NOT NULL AND amount > 0 AND amount = trunc(amount, 2))),
  CONSTRAINT opening_balance_plan_suspense_check CHECK (kind <> 'suspense' OR (amount IS NOT NULL AND amount > 0 AND amount = trunc(amount, 2) AND hold_reason_code_id IS NOT NULL)),
  CONSTRAINT opening_balance_plan_leave_check CHECK (kind <> 'leave_balance' OR (days IS NOT NULL AND leave_type_id IS NOT NULL AND contract_year_anchor IS NOT NULL)),
  CONSTRAINT opening_balance_plan_ss_check CHECK (kind <> 'ss_registered_wage' OR (amount IS NOT NULL AND amount > 0 AND ss_enrolled IS NOT NULL AND (ss_enrolled OR ss_enrolled_from IS NULL))),
  CONSTRAINT opening_balance_plan_hire_date_check CHECK (kind <> 'hire_date' OR hire_date IS NOT NULL),
  CONSTRAINT opening_balance_plan_transfer_check CHECK (
    kind <> 'in_flight_transfer' OR (
      transfer_from_ref IS NOT NULL AND transfer_to_ref IS NOT NULL AND transfer_kind IS NOT NULL AND
      ((transfer_kind = 'نقل_department_hours' AND transfer_seconds IS NOT NULL AND transfer_seconds > 0 AND amount IS NULL) OR
       (transfer_kind = 'على_راتبه_cycle_to_monthly' AND amount IS NOT NULL AND amount > 0 AND transfer_seconds IS NULL))
    )
  ),
  CONSTRAINT opening_balance_plan_review_check CHECK (kind <> 'open_review_item' OR (review_kind IS NOT NULL AND review_subject_ref IS NOT NULL)),
  CONSTRAINT opening_balance_plan_four_eyes CHECK (verified_by IS NULL OR verified_by <> entered_by),
  CONSTRAINT opening_balance_plan_verify_attributed CHECK ((verified_by IS NULL) = (verified_at IS NULL)),
  CONSTRAINT opening_balance_plan_void_attributed CHECK ((voided_by IS NULL) = (voided_at IS NULL))
);
CREATE UNIQUE INDEX opening_balance_plan_batch_person_kind_unique
  ON opening_balance_plan (batch_id, person_id, kind, leave_type_id, voucher_no) NULLS NOT DISTINCT
  WHERE status <> 'void'
    AND kind IN ('advance_plan','leave_balance','ss_registered_wage','hire_date','withheld_unvouchered');
CREATE INDEX opening_balance_plan_entity_batch ON opening_balance_plan (legal_entity_id, batch_id, person_id);
COMMENT ON TABLE opening_balance_plan IS 'Evidence-backed, person-keyed migration plan rows (Phase 8 spec §1.1; R-5–R-9, A-4, A-6).';
COMMENT ON COLUMN opening_balance_plan.id IS 'Stable plan key (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.batch_id IS 'Owning opening batch (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.legal_entity_id IS 'Tenant boundary for this plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.person_id IS 'Person key; plans never join on a name (Phase 8 spec §1.1; INV-8).';
COMMENT ON COLUMN opening_balance_plan.employment_contract_id IS 'Optional dated contract context (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.kind IS 'Closed migration plan kind (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.status IS 'Plan lifecycle; verified edits reset to entered (Phase 8 spec §1.1; A-6).';
COMMENT ON COLUMN opening_balance_plan.amount IS 'Money value stored at four decimal places; two-place rules apply to withheld and suspense kinds (Phase 8 spec §1.1; R-7).';
COMMENT ON COLUMN opening_balance_plan.days IS 'Opening leave days, kept at two decimal places (Phase 8 spec §1.1; R-7).';
COMMENT ON COLUMN opening_balance_plan.leave_type_id IS 'Leave type for a leave balance plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.contract_year_anchor IS 'Contract year anchor for carryover calculations (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.expires_on IS 'Optional expiry date for the migrated balance (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.voucher_no IS 'Voucher identity for an advance plan (Phase 8 spec §1.1; INV-17).';
COMMENT ON COLUMN opening_balance_plan.voucher_date IS 'Source voucher date (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.disbursed_channel IS 'Disbursement channel represented by the plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.installments_total IS 'Total installment count on an advance plan (Phase 8 spec §1.1; BR-12).';
COMMENT ON COLUMN opening_balance_plan.installments_posted IS 'Installments already posted before cutover (Phase 8 spec §1.1; BR-12).';
COMMENT ON COLUMN opening_balance_plan.hold_reason_code_id IS 'Reason for a migrated suspense hold (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.held_since IS 'Date the suspense hold began (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.ss_enrolled IS 'Social-security enrollment state at cutover (Phase 8 spec §1.1; R-5).';
COMMENT ON COLUMN opening_balance_plan.ss_number IS 'Social-security registration number from source evidence (Phase 8 spec §1.1; R-5).';
COMMENT ON COLUMN opening_balance_plan.ss_enrolled_from IS 'Enrollment effective date; the approved field spelling is from (Phase 8 spec §1.1; R-5).';
COMMENT ON COLUMN opening_balance_plan.hire_date IS 'Hire date being verified by source evidence (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.transfer_from_ref IS 'Documented source reference for an in-flight transfer (Phase 8 spec §1.1; A-13).';
COMMENT ON COLUMN opening_balance_plan.transfer_to_ref IS 'Documented destination reference for an in-flight transfer (Phase 8 spec §1.1; A-13).';
COMMENT ON COLUMN opening_balance_plan.transfer_kind IS 'Kind discriminant for the documented transfer reference pair (Phase 8 spec §1.1; R-7, A-13).';
COMMENT ON COLUMN opening_balance_plan.transfer_seconds IS 'Transfer duration in integer seconds (Phase 8 spec §1.1; R-7).';
COMMENT ON COLUMN opening_balance_plan.review_kind IS 'Open review queue kind represented by this plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.review_subject_ref IS 'Subject reference for the migrated review item (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.source_ref IS 'Required file, sheet, cell or memo provenance (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.note IS 'Operator note for the migration plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.entered_by IS 'Actor who entered the plan (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.entered_at IS 'Plan entry instant (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.verified_by IS 'Second actor who verified the plan (Phase 8 spec §1.1; A-5).';
COMMENT ON COLUMN opening_balance_plan.verified_at IS 'Plan verification instant (Phase 8 spec §1.1; A-5).';
COMMENT ON COLUMN opening_balance_plan.posted_at IS 'Plan posting instant (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.posted_ref IS 'JSON reference to rows created during posting (Phase 8 spec §1.1; R-1).';
COMMENT ON COLUMN opening_balance_plan.void_reason_code_id IS 'Reason code for voiding rather than deleting the plan (Phase 8 spec §1.1; INV-10).';
COMMENT ON COLUMN opening_balance_plan.voided_by IS 'Actor who voided the plan (Phase 8 spec §1.1; INV-10).';
COMMENT ON COLUMN opening_balance_plan.voided_at IS 'Plan void instant (Phase 8 spec §1.1; INV-10).';
COMMENT ON COLUMN opening_balance_plan.superseded_by_plan_id IS 'Successor plan key; corrections preserve the prior row (Phase 8 spec §1.1; INV-10).';

CREATE TABLE opening_balance_installment (
  plan_id TEXT NOT NULL REFERENCES opening_balance_plan(id),
  sequence INTEGER NOT NULL,
  due_period TEXT NOT NULL CHECK (due_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount NUMERIC(18,4) NOT NULL CHECK (amount > 0),
  state TEXT NOT NULL CHECK (state IN ('posted_before_cutover','scheduled')),
  posted_reference TEXT,
  PRIMARY KEY (plan_id, sequence)
);
COMMENT ON TABLE opening_balance_installment IS 'Opening advance installment schedule and pre-cutover posting state (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.plan_id IS 'Owning advance plan (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.sequence IS 'Stable installment order within a plan (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.due_period IS 'Year-month in YYYY-MM form (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.amount IS 'Installment amount, summed exactly to its plan by the service (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.state IS 'Posted-before-cutover installments count toward balance; scheduled ones do not (Phase 8 spec §1.1; R-6).';
COMMENT ON COLUMN opening_balance_installment.posted_reference IS 'Source reference for a pre-cutover posting (Phase 8 spec §1.1; R-6).';

CREATE TABLE opening_balance_paste_diff (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES opening_balance_batch(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  kind TEXT NOT NULL CHECK (kind IN ('advance_plan','withheld_unvouchered','suspense','leave_balance','ss_registered_wage','hire_date','in_flight_transfer','open_review_item')),
  mapping JSONB NOT NULL,
  rows JSONB NOT NULL,
  computed_totals JSONB NOT NULL,
  sheet_totals JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL REFERENCES user_account(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_by TEXT REFERENCES user_account(id),
  applied_at TIMESTAMPTZ,
  CONSTRAINT opening_balance_paste_diff_apply_attributed CHECK ((applied_by IS NULL) = (applied_at IS NULL))
);
COMMENT ON TABLE opening_balance_paste_diff IS 'Stored paste preview so apply consumes the reviewed diff (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.id IS 'Stable paste diff key (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.batch_id IS 'Batch receiving the pasted rows (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.legal_entity_id IS 'Tenant boundary for the paste diff (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.kind IS 'Plan kind in the submitted sheet (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.mapping IS 'Explicit column-to-field and unit mapping (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.rows IS 'Computed row diff with warnings and errors (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.computed_totals IS 'System-computed totals over all parsed rows (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.sheet_totals IS 'Sheet totals retained for comparison and never trusted as input (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.created_by IS 'Actor who created the paste preview (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.created_at IS 'Paste preview creation instant (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.applied_by IS 'Actor who applied the stored diff (Phase 8 spec §4; A-7).';
COMMENT ON COLUMN opening_balance_paste_diff.applied_at IS 'Apply instant; null means the diff remains unapplied (Phase 8 spec §4; A-7).';

CREATE TABLE migration_control_total (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES opening_balance_batch(id),
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  key TEXT NOT NULL,
  label_ar TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('money','days','count')),
  control_value NUMERIC(18,4) NOT NULL,
  supplied_by TEXT NOT NULL,
  supplied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_document_key TEXT,
  system_value NUMERIC(18,4),
  live_value NUMERIC(18,4),
  difference NUMERIC(18,4),
  computed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','match','mismatch','explained')),
  explained_by TEXT REFERENCES user_account(id),
  explanation_reason_code_id TEXT REFERENCES reason_code(id),
  explanation_note TEXT,
  explained_at TIMESTAMPTZ,
  CONSTRAINT migration_control_total_batch_key_unique UNIQUE (batch_id, key),
  CONSTRAINT migration_control_total_explanation_attributed CHECK ((explained_by IS NULL AND explanation_reason_code_id IS NULL AND explained_at IS NULL) OR (explained_by IS NOT NULL AND explanation_reason_code_id IS NOT NULL AND explained_at IS NOT NULL))
);
COMMENT ON TABLE migration_control_total IS 'Zero-tolerance system/control reconciliation, retaining plan and live values (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.id IS 'Stable control total key (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.batch_id IS 'Opening batch being reconciled (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.legal_entity_id IS 'Tenant boundary for this control total (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.key IS 'Extensible reconciliation metric key (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.label_ar IS 'Arabic label shown on the reconciliation card (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.unit IS 'Unit used to compare the control and system values (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.control_value IS 'Customer-supplied control figure (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.supplied_by IS 'Named source for the supplied figure (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.supplied_at IS 'Control figure supply instant (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.source_document_key IS 'Stored evidence for the control figure (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.system_value IS 'Value recomputed from migration plans (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.live_value IS 'Value recomputed from posted live rows (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.difference IS 'System value less supplied control value at zero tolerance (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.computed_at IS 'Most recent reconciliation instant (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.status IS 'Pending, exact match, mismatch or explained state (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.explained_by IS 'Actor accepting a mismatch with a reason (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.explanation_reason_code_id IS 'Reason code for accepting a mismatch (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.explanation_note IS 'Explanation accompanying a mismatch acceptance (Phase 8 spec §1.1; R-9).';
COMMENT ON COLUMN migration_control_total.explained_at IS 'Mismatch explanation instant (Phase 8 spec §1.1; R-9).';

ALTER TABLE "override" ADD COLUMN source_ref TEXT;
COMMENT ON COLUMN "override".source_ref IS 'Source provenance for a migrated standing override (Phase 8 spec §1.4; R-16).';

ALTER TABLE advance ADD COLUMN opening_balance_plan_id TEXT REFERENCES opening_balance_plan(id);
CREATE UNIQUE INDEX advance_opening_balance_plan_unique
  ON advance (opening_balance_plan_id)
  WHERE opening_balance_plan_id IS NOT NULL;
COMMENT ON COLUMN advance.opening_balance_plan_id IS 'Opening plan that created at most one advance (Phase 8 spec §1.1; R-6, A-17).';

ALTER TABLE advance_installment ADD COLUMN migration_posted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE advance_installment ADD CONSTRAINT advance_installment_migration_posted_check
  CHECK (NOT (migration_posted AND posted_payslip_line_id IS NOT NULL));
COMMENT ON COLUMN advance_installment.migration_posted IS 'Pre-cutover posted installment; counted as posted without a payslip line (Phase 8 spec §1.1; R-6).';
