import { describe, expect, it } from 'vitest'
import type { PayslipLineType, PayslipLineWire } from '@tajwal/contracts'
import { groupSlipLines } from '../../src/pages/payroll/P04/vocab'

/**
 * Unit pin for `groupSlipLines`, the pure seam `SlipCards` reads its five line
 * groups through (earnings, both social-security shares, the advance installment,
 * the other deductions). The predicates and the in-group order are the inline
 * filters the seam replaced; `ss_employee` / `advance_repayment` are deduction
 * types but render in their own sections, so they never leak into
 * `otherDeductions`. Fixture shape copied from `p04.spec.tsx`'s lines (not imported).
 */

const BASE_LINE: PayslipLineWire = {
  id: '01PAYLINE00000000P04GRP0',
  legal_entity_id: 'TAJWAL',
  payslip_id: '01PAYSLIP0000000P04GRP1',
  line_type: 'basic',
  leave_type_id: null,
  unpaid_days: '0.00',
  description_ar: null,
  leave_request_id: null,
  hour_class: null,
  quantity_seconds: null,
  quantity: null,
  unit_rate: null,
  exact_amount: '100.00000000000000000000',
  amount: '100.0000',
  rule_id: null,
  rule_set_id: null,
  rule_set_version: null,
  trace_id: '01TRACE000000000P04GRP0',
  is_override: false,
  override_id: null,
  override_reason_code_id: null,
  override_actor_id: null,
  settlement_category_id: null,
  transfer_id: null,
  attendance_record_id: null,
  payable: true,
  source_status: null,
  sequence: 1,
  quantity_twin: { quantity: '100.0000' },
}

type GroupName = keyof ReturnType<typeof groupSlipLines>

const cases: Array<[string, PayslipLineType, GroupName | null]> = [
  ['basic → earn', 'basic', 'earn'],
  ['transfer_in → earn', 'transfer_in', 'earn'],
  ["ss_employee → ssEmployee (never otherDeductions)", 'ss_employee', 'ssEmployee'],
  ['ss_employer_display → ssEmployer', 'ss_employer_display', 'ssEmployer'],
  ["advance_repayment → advances (never otherDeductions)", 'advance_repayment', 'advances'],
  ['difference_negative → otherDeductions', 'difference_negative', 'otherDeductions'],
  ['income_tax → otherDeductions', 'income_tax', 'otherDeductions'],
  ['positive settlement_component → earn', 'settlement_component', 'earn'],
]

describe('groupSlipLines', () => {
  it.each(cases)('%s', (_label, lineType, expected) => {
    const line = { ...BASE_LINE, line_type: lineType }
    const groups = groupSlipLines([line])
    for (const name of Object.keys(groups) as GroupName[]) {
      if (name === expected) expect(groups[name]).toEqual([line])
      else expect(groups[name]).toEqual([])
    }
  })

  it('renders a negative settlement component with the other deductions', () => {
    const line = {
      ...BASE_LINE,
      id: 'L9',
      line_type: 'settlement_component' as PayslipLineType,
      exact_amount: '-102.00000000000000000000',
      amount: '-102.0000',
    }
    const groups = groupSlipLines([line])
    expect(groups.earn).toEqual([])
    expect(groups.otherDeductions).toEqual([line])
  })

  it('keeps the slip order inside every group and splits a mixed slip', () => {
    const lines = [
      { ...BASE_LINE, id: 'L1', line_type: 'basic' as PayslipLineType, sequence: 1 },
      { ...BASE_LINE, id: 'L2', line_type: 'ss_employee' as PayslipLineType, sequence: 2 },
      { ...BASE_LINE, id: 'L3', line_type: 'difference_negative' as PayslipLineType, sequence: 3 },
      { ...BASE_LINE, id: 'L4', line_type: 'overtime' as PayslipLineType, sequence: 4 },
      { ...BASE_LINE, id: 'L5', line_type: 'advance_repayment' as PayslipLineType, sequence: 5 },
      { ...BASE_LINE, id: 'L6', line_type: 'penalty' as PayslipLineType, sequence: 6 },
      { ...BASE_LINE, id: 'L7', line_type: 'ss_employer_display' as PayslipLineType, sequence: 7 },
      { ...BASE_LINE, id: 'L8', line_type: 'settlement_component' as PayslipLineType, sequence: 8 },
    ]
    const groups = groupSlipLines(lines)
    expect(groups.earn.map((l) => l.id)).toEqual(['L1', 'L4', 'L8'])
    expect(groups.ssEmployee.map((l) => l.id)).toEqual(['L2'])
    expect(groups.ssEmployer.map((l) => l.id)).toEqual(['L7'])
    expect(groups.advances.map((l) => l.id)).toEqual(['L5'])
    expect(groups.otherDeductions.map((l) => l.id)).toEqual(['L3', 'L6'])
    // Positive settlements join earnings; negative ones join deductions.
    expect(lines.length - groups.earn.length).toBe(5)
  })
})
