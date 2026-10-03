import { describe, expect, it } from 'vitest'
import { CLASSIFICATION_SOURCES } from '../src/classification/source.js'
import { CORRECTION_POLICIES, HOUR_CLASSES } from '../src/org.js'
import {
  BILLING_CLASSIFICATION_SOURCES,
  BILLING_FACES,
  BILLING_INVOICE_BASES,
  BILLING_LINE_STATUSES,
  CORRECTION_CAUSES,
  CORRECTION_STATUSES,
  COST_BASES,
  CREDIT_NOTE_STATUSES,
  DOCUMENT_NUMBER_KINDS,
  HOLD_REASONS,
  HOUR_CLASS_LABEL_AR,
  INVOICE_STATUSES,
  PROFITABILITY_SCOPE_KINDS,
  QUOTATION_LINE_KINDS,
  QUOTATION_STATUSES,
  RATE_SOURCES,
  SOURCE_KINDS,
  UOMS,
} from '../src/billing/index.js'

/**
 * Phase 7, P7-T02b — every billing vocabulary is EXACTLY its migration's CHECK members,
 * in the migration's order (0701–0708). The DDL is the truth: where spec §1 differs
 * (e.g. it still lists `credited`/`superseded` as line statuses), the migration wins
 * (R-5). Reused vocabularies (`HOUR_CLASSES`, `CLASSIFICATION_SOURCES`,
 * `CORRECTION_POLICIES`) are asserted here too, so a rename upstream fails to compile or
 * fails this test rather than drifting silently.
 */

const ENUMS: Array<[string, readonly string[], readonly string[]]> = [
  [
    'SOURCE_KINDS',
    SOURCE_KINDS,
    // PD-673 R13 appended `roster_required` (migration 1155): a fixed-pay exempt contract's
    // charge at the roster's «المطلوب». Same shape as the `segment_conflict` precedent below —
    // the enum follows the migration's CHECK, and the migration follows the decision.
    ['attendance', 'rest_pay', 'holiday_unworked', 'lump_sum', 'non_labor', 'adjustment', 'roster_required'],
  ],
  ['BILLING_LINE_STATUSES', BILLING_LINE_STATUSES, ['draft', 'held', 'invoiced', 'void']],
  [
    'HOLD_REASONS',
    HOLD_REASONS,
    // PD-673 §15.4 appended segment_conflict: an open device-vs-approved conflict holds the
    // record's billing lines while the approved segments keep their money on the statement.
    ['unauthorised_overtime', 'no_rate', 'midnight_choice_pending', 'no_punch_times', 'roster_unassigned', 'segment_conflict'],
  ],
  ['RATE_SOURCES', RATE_SOURCES, ['person', 'contract_rate', 'department', 'price_list', 'non_labor_item', 'none']],
  ['UOMS', UOMS, ['hour', 'month', 'unit']],
  [
    'BILLING_CLASSIFICATION_SOURCES',
    BILLING_CLASSIFICATION_SOURCES,
    // PD-673 R13 / migration 1155 appended `roster_required`: the quantity came from the
    // rostering projection, not from a classification of attendance. `none` stays the value
    // for a line whose hours came from neither.
    ['roster_comparison', 'checkout_threshold', 'calendar', 'none', 'roster_required'],
  ],
  ['BILLING_FACES', BILLING_FACES, ['billing']],
  ['INVOICE_STATUSES', INVOICE_STATUSES, ['draft', 'issued', 'credited', 'superseded', 'cancelled']],
  [
    'CREDIT_NOTE_STATUSES',
    CREDIT_NOTE_STATUSES,
    ['draft', 'pending_second_approval', 'approved', 'issued', 'void'],
  ],
  ['DOCUMENT_NUMBER_KINDS', DOCUMENT_NUMBER_KINDS, ['invoice', 'credit_note', 'quotation']],
  [
    'CORRECTION_CAUSES',
    CORRECTION_CAUSES,
    ['attendance_reopened', 'day_rejected', 'classification_changed', 'rate_corrected', 'billable_changed', 'manual'],
  ],
  ['CORRECTION_STATUSES', CORRECTION_STATUSES, ['detected', 'awaiting_choice', 'routed', 'applied', 'void']],
  ['CORRECTION_POLICIES', CORRECTION_POLICIES, ['credit_note', 'next_period_adjustment', 'client_choice']],
  ['QUOTATION_STATUSES', QUOTATION_STATUSES, ['draft', 'sent', 'accepted', 'rejected', 'expired', 'superseded']],
  ['QUOTATION_LINE_KINDS', QUOTATION_LINE_KINDS, ['labor', 'non_labor', 'lump_sum']],
  [
    'PROFITABILITY_SCOPE_KINDS',
    PROFITABILITY_SCOPE_KINDS,
    ['commercial_contract', 'work_package', 'client', 'site', 'department'],
  ],
  ['COST_BASES', COST_BASES, ['gross', 'gross_plus_employer_ss']],
  ['BILLING_INVOICE_BASES', BILLING_INVOICE_BASES, ['computed', 'signed_sheet']],
]

describe('phase 7 · every billing enum equals its migration CHECK, in order', () => {
  it.each(ENUMS)('%s', (_name, actual, expected) => {
    expect([...actual]).toEqual(expected)
    expect(new Set(actual).size).toBe(actual.length)
  })

  it('the three reused vocabularies are the landed declarations, unchanged', () => {
    expect([...HOUR_CLASSES]).toEqual([
      'regular',
      'overtime',
      'overtime_holiday',
      'rest_pay',
      'holiday_unworked',
      'non_labor',
    ])
    expect([...CLASSIFICATION_SOURCES]).toEqual([
      'roster_comparison',
      'checkout_threshold',
      'calendar',
    ])
  })

  it('the six hour classes carry one Arabic label table (spec §5)', () => {
    expect(Object.keys(HOUR_CLASS_LABEL_AR).toSorted()).toEqual([...HOUR_CLASSES].toSorted())
    for (const label of Object.values(HOUR_CLASS_LABEL_AR)) {
      expect(label.length).toBeGreaterThan(0)
    }
    expect(HOUR_CLASS_LABEL_AR.regular).toBe('أساسي')
    expect(HOUR_CLASS_LABEL_AR.non_labor).toBe('غير عمالة')
  })
})
