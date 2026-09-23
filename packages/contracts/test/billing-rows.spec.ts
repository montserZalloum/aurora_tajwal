import { describe, expect, it } from 'vitest'
import {
  billingClassificationRowSchema,
  billingCorrectionRowSchema,
  billingLineRowSchema,
  coverageCommitmentSnapshotRowSchema,
  creditNoteLineRowSchema,
  creditNoteRowSchema,
  invoiceLineRowSchema,
  invoiceRowSchema,
  invoiceTemplateLayoutSchema,
  invoiceTemplateRowSchema,
  nonLaborItemRowSchema,
  nonLaborUsageRowSchema,
  profitabilitySnapshotRowSchema,
  quotationLineRowSchema,
  quotationRowSchema,
} from '../src/billing/index.js'

/**
 * Phase 7, P7-T02b — every row schema mirrors its 0701–0708 table column for column, so a
 * row read from the database validates without translation. Money and rates are decimal
 * STRINGS, never JS numbers (INV-5, R-6); durations are integer SECONDS; the nullability
 * is the DDL's (a `no_rate` line's money is NULL, never `0.0000` — D2).
 */

const AT = '2026-07-31T20:00:00.000Z'

const BILLING_CLASSIFICATION = {
  id: 'BC-1',
  legal_entity_id: 'LE-1',
  attendance_record_id: 'AR-1',
  employment_contract_id: 'EC-1',
  person_id: 'P-1',
  entry_date: '2026-07-01',
  source_code: 'roster_comparison',
  face: 'billing',
  actual_seconds: 28800,
  regular_seconds: 28800,
  overtime_seconds: 0,
  overtime_holiday_seconds: 0,
  held_overtime_seconds: 0,
  rule_set_id: null,
  rule_set_version: null,
  trace_id: null,
  superseded_at: null,
  computed_at: AT,
}

const BILLING_LINE = {
  id: 'BL-1',
  legal_entity_id: 'LE-1',
  source_kind: 'attendance',
  attendance_record_id: 'AR-1',
  billing_classification_id: 'BC-1',
  person_id: 'P-1',
  employment_contract_id: 'EC-1',
  entry_date: '2026-07-01',
  period_of_work: '2026-07',
  work_package_id: null,
  commercial_contract_id: 'CC-1',
  department_id: null,
  billing_title_id: 'JT-1',
  grade_id: null,
  hour_class: 'regular',
  classification_source: 'roster_comparison',
  quantity_seconds: 28800,
  quantity: null,
  uom: 'hour',
  unit_rate: '2.50000000000000000000',
  rate_source: 'price_list',
  price_list_item_id: 'PLI-1',
  non_labor_usage_id: null,
  exact_amount: '20.00000000000000000000',
  amount: '20.0000',
  billable: true,
  cost_charged_to_department_id: null,
  billing_title_override_reason: null,
  hold_reason: null,
  invoice_id: null,
  adjusts_billing_line_id: null,
  credit_note_id: null,
  status: 'draft',
  trace_id: null,
  run_id: null,
  created_at: AT,
}

const INVOICE = {
  id: 'INV-1',
  legal_entity_id: 'LE-1',
  client_id: 'CL-1',
  commercial_contract_id: 'CC-1',
  work_package_id: null,
  period: '2026-07',
  template_id: null,
  status: 'draft',
  number: null,
  issued_at: null,
  issued_by: null,
  subtotal_labor: '12485.5000',
  subtotal_non_labor: '0.0000',
  subtotal_adjustments: '0.0000',
  total: '12485.5000',
  tax_rate: '0.1600',
  tax: '1997.6800',
  currency: 'JOD',
  grand_total: '14483.180',
  superseded_by_invoice_id: null,
  supersedes_invoice_id: null,
  issued_snapshot: null,
  client_approval_ref: null,
  line_row_count: 3,
  created_by: null,
  created_at: AT,
  cancelled_by: null,
  cancelled_at: null,
  cancel_reason_code_id: null,
}

const INVOICE_LINE = {
  id: 'IL-1',
  legal_entity_id: 'LE-1',
  invoice_id: 'INV-1',
  sort_order: 1,
  billing_title_id: 'JT-1',
  grade_id: null,
  hour_class: 'regular',
  non_labor_item_id: null,
  service_ref: null,
  description_ar: 'عامل نظافة',
  quantity_seconds: 28800,
  quantity: null,
  uom: 'hour',
  unit_rate: '2.50000000000000000000',
  amount: '20.0000',
  period_of_work: '2026-07',
  source_line_count: 1,
  voided_at: null,
}

const CREDIT_NOTE = {
  id: 'CN-1',
  legal_entity_id: 'LE-1',
  invoice_id: 'INV-1',
  number: null,
  status: 'draft',
  purpose: 'correction',
  reason_code_id: 'RC-1',
  note: null,
  prepared_by: 'U-1',
  prepared_at: AT,
  approved_by: null,
  approved_at: null,
  issued_at: null,
  issued_by: null,
  total: '0.0000',
  tax: '0.0000',
  currency: 'JOD',
  grand_total: '0.000',
}

const CREDIT_NOTE_LINE = {
  id: 'CNL-1',
  legal_entity_id: 'LE-1',
  credit_note_id: 'CN-1',
  billing_line_id: 'BL-1',
  billing_title_id: null,
  hour_class: null,
  quantity_seconds: null,
  quantity: null,
  uom: 'hour',
  unit_rate: null,
  amount: null,
  period_of_work: null,
  voided_at: null,
}

const BILLING_CORRECTION = {
  id: 'COR-1',
  legal_entity_id: 'LE-1',
  commercial_contract_id: 'CC-1',
  work_package_id: null,
  period_of_work: '2026-07',
  original_billing_line_id: 'BL-1',
  adjusting_billing_line_id: null,
  basis_ref: 'bc:BC-1',
  cause: 'attendance_reopened',
  source_ref: {},
  policy_applied: 'next_period_adjustment',
  target_credit_note_id: null,
  target_invoice_id: null,
  status: 'detected',
  decided_by: null,
  decided_at: null,
  exception_ledger_entry_id: 'ELE-1',
}

const NON_LABOR_ITEM = {
  id: 'NL-1',
  legal_entity_id: 'LE-1',
  commercial_contract_id: 'CC-1',
  code: 'NL-1',
  kind_id: 'NLK-1',
  description_ar: 'سقالات',
  description_en: null,
  uom: 'unit',
  unit_rate: '10.0000',
  cost_rate: null,
  valid_from: '2026-01-01',
  valid_to: null,
  retired_at: null,
  created_by: null,
  created_at: AT,
}

const NON_LABOR_USAGE = {
  id: 'NLU-1',
  legal_entity_id: 'LE-1',
  non_labor_item_id: 'NL-1',
  work_package_id: 'WP-1',
  commercial_contract_id: 'CC-1',
  period: '2026-07',
  used_on: '2026-07-05',
  quantity: '3.0000',
  unit_rate: '10.0000',
  note: null,
  evidence_key: null,
  recorded_by: 'U-1',
  recorded_at: AT,
  billing_line_id: null,
  voided_at: null,
  void_reason_code_id: null,
}

const QUOTATION = {
  id: 'QT-1',
  legal_entity_id: 'LE-1',
  client_id: 'CL-1',
  number: null,
  status: 'draft',
  title_ar: 'عرض سعر',
  valid_from: '2026-01-01',
  valid_to: null,
  currency: 'JOD',
  tax_rate: '0.1600',
  prepared_by: 'U-1',
  prepared_at: AT,
  approved_by: null,
  sent_at: null,
  accepted_at: null,
  accepted_by: null,
  accepted_by_contact: null,
  accepted_evidence_key: null,
  commercial_contract_id: null,
  supersedes_quotation_id: null,
  superseded_by_quotation_id: null,
  notes: null,
}

const QUOTATION_LINE = {
  id: 'QTL-1',
  legal_entity_id: 'LE-1',
  quotation_id: 'QT-1',
  sort_order: 1,
  kind: 'labor',
  billing_title_id: 'JT-1',
  grade_id: null,
  person_id: null,
  hour_class: 'regular',
  uom: 'hour',
  unit_rate: '2.5000',
  non_labor_item_ref: null,
  valid_range: null,
  note: null,
  voided_at: null,
}

const PROFITABILITY_SNAPSHOT = {
  id: 'PS-1',
  legal_entity_id: 'LE-1',
  scope_kind: 'commercial_contract',
  scope_ref: 'CC-1',
  period: '2026-07',
  revenue: '100.0000',
  labour_cost: '40.0000',
  non_labour_cost: '0.0000',
  special_month_gap: '0.00000000000000000000',
  roster_variance: '0.00000000000000000000',
  margin: '60.0000',
  coverage_gap: '0.00000000000000000000',
  unbilled_cost: '0.0000',
  corrections_applied: '0.0000',
  cost_basis: 'gross_plus_employer_ss',
  row_counts: { lines: 3 },
  invoice_ids: [],
  credit_note_ids: [],
  payroll_run_ids: [],
  computed_at: AT,
  trace_id: null,
}

const COVERAGE_SNAPSHOT = {
  id: 'CS-1',
  legal_entity_id: 'LE-1',
  commercial_contract_id: 'CC-1',
  department_id: 'DEP-1',
  period: '2026-07',
  declared_posts: 24,
  declared_seconds: 200000,
  employed_heads: 24,
  employed_roster_seconds: 190000,
  delivered_seconds: 195000,
  ot_covered_seconds: 5000,
  coverage_pct: '0.9750',
  gap_seconds: 5000,
  gap_value: '12500.00000000000000000000',
  ot_cover_margin: '0.00000000000000000000',
  declaration_ids: ['D-1'],
  trace_id: null,
  computed_at: AT,
}

describe('phase 7 · every billing row schema parses a realistic row', () => {
  it.each([
    ['billing_classification', billingClassificationRowSchema, BILLING_CLASSIFICATION],
    ['billing_line', billingLineRowSchema, BILLING_LINE],
    ['invoice', invoiceRowSchema, INVOICE],
    ['invoice_line', invoiceLineRowSchema, INVOICE_LINE],
    ['credit_note', creditNoteRowSchema, CREDIT_NOTE],
    ['credit_note_line', creditNoteLineRowSchema, CREDIT_NOTE_LINE],
    ['billing_correction', billingCorrectionRowSchema, BILLING_CORRECTION],
    ['non_labor_item', nonLaborItemRowSchema, NON_LABOR_ITEM],
    ['non_labor_usage', nonLaborUsageRowSchema, NON_LABOR_USAGE],
    ['quotation', quotationRowSchema, QUOTATION],
    ['quotation_line', quotationLineRowSchema, QUOTATION_LINE],
    ['profitability_snapshot', profitabilitySnapshotRowSchema, PROFITABILITY_SNAPSHOT],
    ['coverage_commitment_snapshot', coverageCommitmentSnapshotRowSchema, COVERAGE_SNAPSHOT],
  ])('%s', (_name, schema, row) => {
    const parsed = schema.safeParse(row)
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  })
})

describe('phase 7 · money is a STRING, never a JS number (INV-5, R-6)', () => {
  it('a billing line refuses a numeric amount and an unknown key', () => {
    expect(billingLineRowSchema.safeParse({ ...BILLING_LINE, amount: 20 }).success).toBe(false)
    expect(billingLineRowSchema.safeParse({ ...BILLING_LINE, unit_rate: 2.5 }).success).toBe(false)
    expect(billingLineRowSchema.safeParse({ ...BILLING_LINE, unknown: 1 }).success).toBe(false)
  })

  it('an invoice refuses a numeric grand_total', () => {
    expect(invoiceRowSchema.safeParse({ ...INVOICE, grand_total: 14483.18 }).success).toBe(false)
    expect(invoiceRowSchema.safeParse({ ...INVOICE, tax: 1997.68 }).success).toBe(false)
  })

  it('a snapshot refuses a numeric exact product', () => {
    expect(
      profitabilitySnapshotRowSchema.safeParse({
        ...PROFITABILITY_SNAPSHOT,
        special_month_gap: 0,
      }).success,
    ).toBe(false)
    expect(
      coverageCommitmentSnapshotRowSchema.safeParse({ ...COVERAGE_SNAPSHOT, gap_value: 12500 }).success,
    ).toBe(false)
  })

  it('a no_rate line carries NULL money, never a zero (D2)', () => {
    const held = {
      ...BILLING_LINE,
      hold_reason: 'no_rate',
      status: 'held',
      billable: false,
      unit_rate: null,
      exact_amount: null,
      amount: null,
      rate_source: 'none',
    }
    expect(billingLineRowSchema.safeParse(held).success).toBe(true)
  })
})

describe('phase 7 · the invoice template layout (spec §1.2)', () => {
  it("the DDL's '{}' parses to a complete layout with the default grouping", () => {
    const parsed = invoiceTemplateLayoutSchema.parse({})
    expect(parsed.grouping).toBe('by_title_and_class')
    expect(parsed.language).toBe('ar')
    expect(parsed.sections).toEqual([])
    expect(parsed.footer_text).toBeNull()
  })

  it('a full layout round-trips, and the row schema accepts it', () => {
    const layout = {
      sections: [{ key: 'labor', title_ar: 'أجور' }],
      columns: ['description_ar', 'quantity', 'unit_rate', 'amount'],
      grouping: 'by_title',
      header_fields: ['client_name_ar', 'period'],
      footer_text: 'شكراً لتعاملكم معنا',
      language: 'ar',
      number_format: '#,##0.000',
    }
    expect(invoiceTemplateLayoutSchema.safeParse(layout).success).toBe(true)
    const row = {
      id: 'TPL-1',
      legal_entity_id: 'LE-1',
      code: 'TPL-1',
      name_ar: 'قالب فاتورة',
      commercial_contract_id: null,
      layout,
      valid_from: '2026-01-01',
      valid_to: null,
      created_by: null,
      created_at: AT,
    }
    expect(invoiceTemplateRowSchema.safeParse(row).success).toBe(true)
    expect(
      invoiceTemplateLayoutSchema.safeParse({ ...layout, grouping: 'by_department' }).success,
    ).toBe(false)
  })
})
