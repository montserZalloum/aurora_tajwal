import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { classificationSourceKey } from '../classification/source.js'
import { dateString, id, moneyString, nameAr, periodString } from '../common.js'
import {
  billingClassificationSource,
  billingFace,
  billingLineStatus,
  costBasis,
  correctionCause,
  correctionPolicy,
  correctionStatus,
  creditNotePurpose,
  creditNoteStatus,
  holdReason,
  hourClass,
  invoiceStatus,
  profitabilityScopeKind,
  quotationLineKind,
  quotationStatus,
  rateSource,
  sourceKind,
  uom,
} from './enums.js'

/**
 * Row schemas mirroring the phase-7 DDL (migrations 0701–0708) column for column:
 * names, nullability and units are the table's, so a row read from the database validates
 * here without translation. The wire schemas in `api.ts` reuse these rows and add only
 * what the route adds.
 *
 * UNITS (CONVENTIONS §3, INV-5, R-6): money and rates are decimal STRINGS, never JS
 * numbers — `NUMERIC(40,20)` columns too (`exactMoneyString`); durations are INTEGER
 * SECONDS (`*_seconds`); dates are `yyyy-MM-dd`; periods are `yyyy-MM`; instants are
 * ISO-8601 with an offset. A `no_rate` line carries NULL money, never `0.0000` (D2).
 *
 * MONEY COLUMNS MIRROR `payslip_line` (R-6): `unit_rate NUMERIC(40,20)`,
 * `exact_amount NUMERIC(40,20)`, `amount NUMERIC(18,4)`; `grand_total` is the document
 * figure at the currency scale (`NUMERIC(18,3)`, DD-10).
 */

/** `NUMERIC(40,20)` — the full-precision value before INV-6's truncation (PD-355, R-6). */
const exactMoneyString = z
  .string()
  .regex(/^-?\d+(\.\d{1,20})?$/, 'a decimal string with up to 20 places, e.g. "43.1375"')

/** `NUMERIC(18,3)` — a document figure at the currency scale (JOD 3 dp, DD-10, R-6). */
const documentMoneyString = z
  .string()
  .regex(/^-?\d+(\.\d{1,3})?$/, 'a decimal string with up to 3 places, e.g. "12485.500"')

const int = z.int()
const nonNegativeInt = z.int().nonnegative()
const count = z.int().nonnegative()

// -------------------------------------------------------------- billing_classification

/** `billing_classification` (0702), column for column. One LIVE row per record (R-13). */
export const billingClassificationRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  attendance_record_id: id,
  employment_contract_id: id,
  person_id: id,
  entry_date: dateString,
  source_code: classificationSourceKey,
  face: billingFace,
  actual_seconds: nonNegativeInt,
  regular_seconds: nonNegativeInt,
  overtime_seconds: nonNegativeInt,
  overtime_holiday_seconds: nonNegativeInt,
  held_overtime_seconds: nonNegativeInt,
  rule_set_id: id.nullable(),
  rule_set_version: int.nullable(),
  trace_id: id.nullable(),
  superseded_at: instantString.nullable(),
  computed_at: instantString,
})
export type BillingClassificationRow = z.infer<typeof billingClassificationRowSchema>

// ------------------------------------------------------------------------- billing_line

/** `billing_line` (0703), column for column. Money is NULL on a `no_rate` line (D2). */
export const billingLineRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  source_kind: sourceKind,
  attendance_record_id: id.nullable(),
  billing_classification_id: id.nullable(),
  person_id: id.nullable(),
  employment_contract_id: id.nullable(),
  entry_date: dateString.nullable(),
  period_of_work: periodString,
  work_package_id: id.nullable(),
  commercial_contract_id: id,
  department_id: id.nullable(),
  billing_title_id: id.nullable(),
  grade_id: id.nullable(),
  hour_class: hourClass,
  classification_source: billingClassificationSource,
  quantity_seconds: int.nullable(),
  quantity: moneyString.nullable(),
  uom,
  unit_rate: exactMoneyString.nullable(),
  rate_source: rateSource.nullable(),
  price_list_item_id: id.nullable(),
  non_labor_usage_id: id.nullable(),
  exact_amount: exactMoneyString.nullable(),
  amount: moneyString.nullable(),
  billable: z.boolean(),
  cost_charged_to_department_id: id.nullable(),
  billing_title_override_reason: z.string().nullable(),
  hold_reason: holdReason.nullable(),
  invoice_id: id.nullable(),
  adjusts_billing_line_id: id.nullable(),
  credit_note_id: id.nullable(),
  status: billingLineStatus,
  trace_id: id.nullable(),
  run_id: id.nullable(),
  created_at: instantString,
})
export type BillingLineRow = z.infer<typeof billingLineRowSchema>

// -------------------------------------------------------------------- invoice_template

/**
 * `invoice_template.layout` (0704:56-58) — sections, column set, grouping, header fields,
 * footer text, language and number format (spec §1.2). Data, never code; phase 8 renders
 * it. Every field has a default, so the DDL's `'{}'::jsonb` parses to a complete layout.
 */
export const INVOICE_TEMPLATE_GROUPINGS = ['by_title', 'by_title_and_class'] as const
export type InvoiceTemplateGrouping = (typeof INVOICE_TEMPLATE_GROUPINGS)[number]
export const invoiceTemplateGrouping = z.enum(INVOICE_TEMPLATE_GROUPINGS)

export const invoiceTemplateSectionSchema = z.strictObject({
  key: z.string().min(1),
  title_ar: z.string().min(1),
})
export type InvoiceTemplateSection = z.infer<typeof invoiceTemplateSectionSchema>

export const invoiceTemplateLayoutSchema = z.strictObject({
  sections: z.array(invoiceTemplateSectionSchema).default([]),
  columns: z.array(z.string().min(1)).default([]),
  grouping: invoiceTemplateGrouping.default('by_title_and_class'),
  header_fields: z.array(z.string().min(1)).default([]),
  footer_text: z.string().nullable().default(null),
  language: z.enum(['ar', 'en']).default('ar'),
  number_format: z.string().min(1).default('#,##0.000'),
})
export type InvoiceTemplateLayout = z.infer<typeof invoiceTemplateLayoutSchema>

/** `invoice_template` (0704), column for column. Configuration, not a screen. */
export const invoiceTemplateRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  code: z.string().min(1),
  name_ar: nameAr,
  commercial_contract_id: id.nullable(),
  layout: invoiceTemplateLayoutSchema,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  created_by: z.string().nullable(),
  created_at: instantString,
})
export type InvoiceTemplateRow = z.infer<typeof invoiceTemplateRowSchema>

// ----------------------------------------------------------------------------- invoice

/** `invoice` (0704), column for column. `grand_total` is the 3-dp document figure (R-6). */
export const invoiceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  client_id: id,
  commercial_contract_id: id,
  work_package_id: id.nullable(),
  period: periodString,
  template_id: id.nullable(),
  status: invoiceStatus,
  number: z.string().nullable(),
  issued_at: instantString.nullable(),
  issued_by: id.nullable(),
  subtotal_labor: moneyString,
  subtotal_non_labor: moneyString,
  subtotal_adjustments: moneyString,
  total: moneyString,
  tax_rate: moneyString,
  tax: moneyString,
  currency: z.string().min(1),
  grand_total: documentMoneyString,
  superseded_by_invoice_id: id.nullable(),
  supersedes_invoice_id: id.nullable(),
  issued_snapshot: z.record(z.string(), z.unknown()).nullable(),
  client_approval_ref: z.string().nullable(),
  line_row_count: nonNegativeInt,
  created_by: z.string().nullable(),
  created_at: instantString,
  cancelled_by: z.string().nullable(),
  cancelled_at: instantString.nullable(),
  cancel_reason_code_id: id.nullable(),
})
export type InvoiceRow = z.infer<typeof invoiceRowSchema>

/** `invoice_line` (0704), column for column. Aggregated BY TITLE — no names (FR-BIL-1). */
export const invoiceLineRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  invoice_id: id,
  sort_order: int,
  billing_title_id: id.nullable(),
  grade_id: id.nullable(),
  hour_class: hourClass.nullable(),
  non_labor_item_id: id.nullable(),
  service_ref: z.string().nullable(),
  description_ar: z.string().min(1),
  quantity_seconds: int.nullable(),
  quantity: moneyString.nullable(),
  uom,
  unit_rate: exactMoneyString,
  amount: moneyString,
  period_of_work: periodString,
  source_line_count: nonNegativeInt,
  voided_at: instantString.nullable(),
})
export type InvoiceLineRow = z.infer<typeof invoiceLineRowSchema>

// ------------------------------------------------------------------------- credit_note

/** `credit_note` (0704), column for column. Second approver ≠ preparer (spec §1.2). */
export const creditNoteRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  invoice_id: id,
  number: z.string().nullable(),
  status: creditNoteStatus,
  purpose: creditNotePurpose,
  reason_code_id: id,
  note: z.string().nullable(),
  prepared_by: id,
  prepared_at: instantString,
  approved_by: id.nullable(),
  approved_at: instantString.nullable(),
  issued_at: instantString.nullable(),
  issued_by: id.nullable(),
  total: moneyString,
  tax: moneyString,
  currency: z.string().min(1),
  grand_total: documentMoneyString,
})
export type CreditNoteRow = z.infer<typeof creditNoteRowSchema>

/** `credit_note_line` (0704), column for column. Carries the ADJUSTING billing_line. */
export const creditNoteLineRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  credit_note_id: id,
  billing_line_id: id,
  billing_title_id: id.nullable(),
  hour_class: hourClass.nullable(),
  quantity_seconds: int.nullable(),
  quantity: moneyString.nullable(),
  uom,
  unit_rate: exactMoneyString.nullable(),
  amount: moneyString.nullable(),
  period_of_work: periodString.nullable(),
  voided_at: instantString.nullable(),
})
export type CreditNoteLineRow = z.infer<typeof creditNoteLineRowSchema>

// ------------------------------------------------------------------- billing_correction

/** `billing_correction` (0705), column for column. The detector's ledger (B-6). */
export const billingCorrectionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  commercial_contract_id: id,
  work_package_id: id.nullable(),
  period_of_work: periodString,
  original_billing_line_id: id,
  adjusting_billing_line_id: id.nullable(),
  basis_ref: z.string().min(1),
  cause: correctionCause,
  source_ref: z.record(z.string(), z.unknown()),
  policy_applied: correctionPolicy,
  target_credit_note_id: id.nullable(),
  target_invoice_id: id.nullable(),
  status: correctionStatus,
  decided_by: id.nullable(),
  decided_at: instantString.nullable(),
  exception_ledger_entry_id: id,
})
export type BillingCorrectionRow = z.infer<typeof billingCorrectionRowSchema>

// ----------------------------------------------------------------------- non_labor

/** `non_labor_item` (0706), column for column. `kind_id` is the A-6 lookup, not an enum. */
export const nonLaborItemRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  commercial_contract_id: id,
  code: z.string().min(1),
  kind_id: id,
  description_ar: z.string().min(1),
  description_en: z.string().nullable(),
  uom: z.string().min(1),
  unit_rate: moneyString,
  cost_rate: moneyString.nullable(),
  valid_from: dateString,
  valid_to: dateString.nullable(),
  retired_at: instantString.nullable(),
  created_by: z.string().nullable(),
  created_at: instantString,
})
export type NonLaborItemRow = z.infer<typeof nonLaborItemRowSchema>

/** `non_labor_usage` (0706), column for column. Stores NO amount — its line does (R-6). */
export const nonLaborUsageRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  non_labor_item_id: id,
  work_package_id: id,
  commercial_contract_id: id,
  period: periodString,
  used_on: dateString,
  quantity: moneyString,
  unit_rate: moneyString,
  note: z.string().nullable(),
  evidence_key: z.string().nullable(),
  recorded_by: id,
  recorded_at: instantString,
  billing_line_id: id.nullable(),
  voided_at: instantString.nullable(),
  void_reason_code_id: id.nullable(),
})
export type NonLaborUsageRow = z.infer<typeof nonLaborUsageRowSchema>

// --------------------------------------------------------------------------- quotation

/** `quotation` (0707), column for column. `accepted_by_contact` is the client's signatory. */
export const quotationRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  client_id: id,
  number: z.string().nullable(),
  status: quotationStatus,
  title_ar: nameAr,
  valid_from: dateString,
  valid_to: dateString.nullable(),
  currency: z.string().min(1),
  tax_rate: moneyString,
  prepared_by: id,
  prepared_at: instantString,
  approved_by: id.nullable(),
  sent_at: instantString.nullable(),
  accepted_at: instantString.nullable(),
  accepted_by: id.nullable(),
  accepted_by_contact: z.string().nullable(),
  accepted_evidence_key: z.string().nullable(),
  commercial_contract_id: id.nullable(),
  supersedes_quotation_id: id.nullable(),
  superseded_by_quotation_id: id.nullable(),
  notes: z.string().nullable(),
})
export type QuotationRow = z.infer<typeof quotationRowSchema>

/** `quotation_line` (0707), column for column. `valid_range` is a Postgres DATERANGE. */
export const quotationLineRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  quotation_id: id,
  sort_order: int,
  kind: quotationLineKind,
  billing_title_id: id.nullable(),
  grade_id: id.nullable(),
  person_id: id.nullable(),
  hour_class: hourClass.nullable(),
  uom: z.string().min(1),
  unit_rate: moneyString,
  non_labor_item_ref: z.record(z.string(), z.unknown()).nullable(),
  /** A `DATERANGE` as its Postgres text form, e.g. `[2026-01-01,2026-02-01)`. */
  valid_range: z.string().nullable(),
  note: z.string().nullable(),
  voided_at: instantString.nullable(),
})
export type QuotationLineRow = z.infer<typeof quotationLineRowSchema>

// -------------------------------------------------------------------------- snapshots

/** `profitability_snapshot` (0708), column for column. Products are EXACT (R-6). */
export const profitabilitySnapshotRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  scope_kind: profitabilityScopeKind,
  scope_ref: id,
  period: periodString,
  revenue: moneyString,
  labour_cost: moneyString,
  non_labour_cost: moneyString,
  special_month_gap: exactMoneyString,
  roster_variance: exactMoneyString,
  margin: moneyString,
  coverage_gap: exactMoneyString,
  unbilled_cost: moneyString,
  corrections_applied: moneyString,
  cost_basis: costBasis,
  row_counts: z.record(z.string(), count),
  invoice_ids: z.array(id),
  credit_note_ids: z.array(id),
  payroll_run_ids: z.array(id),
  computed_at: instantString,
  trace_id: id.nullable(),
})
export type ProfitabilitySnapshotRow = z.infer<typeof profitabilitySnapshotRowSchema>

/** `coverage_commitment_snapshot` (0708), column for column. `declared_seconds` may be NULL. */
export const coverageCommitmentSnapshotRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  commercial_contract_id: id,
  department_id: id,
  period: periodString,
  declared_posts: nonNegativeInt,
  declared_seconds: int.nullable(),
  employed_heads: nonNegativeInt,
  employed_roster_seconds: int,
  delivered_seconds: int,
  ot_covered_seconds: int,
  coverage_pct: moneyString.nullable(),
  gap_seconds: int.nullable(),
  gap_value: exactMoneyString.nullable(),
  ot_cover_margin: exactMoneyString.nullable(),
  declaration_ids: z.array(id),
  trace_id: id.nullable(),
  computed_at: instantString,
})
export type CoverageCommitmentSnapshotRow = z.infer<typeof coverageCommitmentSnapshotRowSchema>
