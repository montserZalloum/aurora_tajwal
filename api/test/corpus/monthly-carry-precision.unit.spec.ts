import { describe, expect, it } from 'vitest'
import {
  diffUnit,
  loadUnit,
  monthlyCarryPrecisionBudgets,
  preserveMonthlyCarryPrecisionBudgets,
  type CorpusRun,
  type MonthlyCarryPrecisionTraceRow,
} from './harness.js'

const syntheticUnit = loadUnit('_smoke')

function diffFor(exactAmount: string, priorTruncatedLineCount = 4): CorpusRun['lines'][number] {
  return {
    person_key: 'synthetic-person-1',
    column_code: 'BF',
    exact_amount: exactAmount,
    measure: 'money',
    line_type: 'leave_pay',
    expected: '33.87096774193549',
    // Four earlier monthly basic/leave lines were truncated before the final sick line.
    monthly_carry_prior_truncated_line_count: priorTruncatedLineCount,
  }
}

function bucketFor(exactAmount: string) {
  const run: CorpusRun = {
    runId: 'synthetic-run',
    period: '2026-05',
    lines: [diffFor(exactAmount)],
    notes: [],
  }
  return diffUnit(syntheticUnit, run).differences[0]!
}

function carryRow(input: {
  contract_id: string
  supersedes_contract_id: string | null
  sequence: number
  line_type: 'basic' | 'leave_pay'
  leave_code: string | null
  exact_amount: string
  amount: string
  is_carry_recipient?: boolean
}): MonthlyCarryPrecisionTraceRow {
  return {
    person_id: 'synthetic-person-1',
    period_ref: '2026-05',
    contract_id: input.contract_id,
    supersedes_contract_id: input.supersedes_contract_id,
    effective_from: input.contract_id === 'synthetic-contract-2' ? '2026-05-16' : '2026-05-01',
    line_id: `synthetic-line-${input.contract_id}-${input.sequence}`,
    line_type: input.line_type,
    leave_code: input.leave_code,
    sequence: input.sequence,
    exact_amount: input.exact_amount,
    amount: input.amount,
    is_monthly_carry: true,
    is_carry_recipient: input.is_carry_recipient ?? false,
  }
}

const traceRows: MonthlyCarryPrecisionTraceRow[] = [
  carryRow({
    contract_id: 'synthetic-contract-1', supersedes_contract_id: null, sequence: 1,
    line_type: 'basic', leave_code: null,
    exact_amount: '299.46236559139784946236', amount: '299.4623',
  }),
  carryRow({
    contract_id: 'synthetic-contract-1', supersedes_contract_id: null, sequence: 5,
    line_type: 'leave_pay', leave_code: 'ANNUAL',
    exact_amount: '11.29032258064516129032', amount: '11.2903',
  }),
  carryRow({
    contract_id: 'synthetic-contract-1', supersedes_contract_id: null, sequence: 6,
    line_type: 'leave_pay', leave_code: 'SICK',
    exact_amount: '11.29032258064516129032', amount: '11.2903',
  }),
  carryRow({
    contract_id: 'synthetic-contract-1', supersedes_contract_id: null, sequence: 7,
    line_type: 'leave_pay', leave_code: 'SICK',
    exact_amount: '11.29032258064516129032', amount: '11.2903',
  }),
  carryRow({
    contract_id: 'synthetic-contract-2', supersedes_contract_id: 'synthetic-contract-1', sequence: 8,
    line_type: 'leave_pay', leave_code: 'SICK',
    exact_amount: '11.29045591397849462365', amount: '11.2904', is_carry_recipient: true,
  }),
]

describe('corpus monthly carry precision budget', () => {
  it('counts the actually truncated earlier lines across a successor-contract chain', () => {
    expect(monthlyCarryPrecisionBudgets(traceRows)).toEqual([{
      person_id: 'synthetic-person-1',
      line_type: 'leave_pay',
      leave_code: 'SICK',
      prior_truncated_line_count: 4,
    }])
  })

  it('covers a final leave line only within four earlier 4-dp truncations', () => {
    const priorTruncatedLineCount = monthlyCarryPrecisionBudgets(traceRows)[0]!.prior_truncated_line_count
    expect(priorTruncatedLineCount).toBe(4)
    expect(diffUnit(syntheticUnit, {
      runId: 'synthetic-run',
      period: '2026-05',
      lines: [diffFor('33.87110107526881720429', priorTruncatedLineCount)],
      notes: [],
    }).differences[0]).toMatchObject({
      bucket: 'c',
      precision_scale: '0.0004',
    })
  })

  it('does not extend the budget past the actual earlier-line bound', () => {
    expect(bucketFor('33.87136874193549').bucket).toBe('d')
  })

  it('uses only the count of earlier lines that were actually truncated', () => {
    const rows = traceRows.map((row, index) => index === 1 ? { ...row, amount: row.exact_amount! } : row)
    const priorTruncatedLineCount = monthlyCarryPrecisionBudgets(rows)[0]!.prior_truncated_line_count
    expect(priorTruncatedLineCount).toBe(3)
    const run: CorpusRun = {
      runId: 'synthetic-run',
      period: '2026-05',
      lines: [diffFor('33.87126674193549', priorTruncatedLineCount)],
      notes: [],
    }
    expect(diffUnit(syntheticUnit, run).differences[0]).toMatchObject({
      bucket: 'c',
      precision_scale: '0.0003',
    })
    run.lines[0]!.exact_amount = '33.87126874193549'
    expect(diffUnit(syntheticUnit, run).differences[0]?.bucket).toBe('d')
  })

  it('preserves the engine carry budget after exception recollection replaces a line trace', () => {
    const original = diffFor('33.87110107526881720429')
    const { monthly_carry_prior_truncated_line_count: _traceBudget, ...recollected } = original
    expect(_traceBudget).toBe(4)
    expect(preserveMonthlyCarryPrecisionBudgets([original], [recollected])[0])
      .toMatchObject({ monthly_carry_prior_truncated_line_count: 4 })
  })

  it('does not expand the original carry bound from a later recollection', () => {
    const original = diffFor('33.87110107526881720429', 4)
    const recollected = diffFor('33.87110107526881720429', 6)
    expect(preserveMonthlyCarryPrecisionBudgets([original], [recollected])[0])
      .toMatchObject({ monthly_carry_prior_truncated_line_count: 4 })
  })
})
