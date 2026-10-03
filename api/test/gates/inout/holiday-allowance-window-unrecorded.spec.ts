import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { type RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import {
  EID_2026,
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * PD-673 §12.4b — an unworked public holiday must still be priced under the rule set IN FORCE
 * on its own date, in a period that carries more than one rule set.
 *
 * ## The defect this falsifies
 * `holiday_allowance` is windowed per rule set. `holidayAllowanceWindowsFor`
 * (`run/compute.ts`) groups PH days by `ruleSetId` and SKIPS the null ones, while the period
 * aggregate counts every employed PH day regardless of the set. Before the segment cut-over
 * that gap was invisible, because an unworked holiday still carried a ZERO-hour record:
 * classification ran, stamped a set, and the day grouped like any other. After the cut-over
 * it carries no record at all, so there is no classification row, so `ruleSetId` is null, so
 * the day is dropped from every window — and the windows stop summing to the aggregate. In a
 * MULTI-rule-set month the employee's holiday allowance silently disappears: this fixture's
 * whole 28 h is lost, because windowing is engaged by the overtime below and every PH day is
 * unrecorded.
 *
 * ## Why the overtime is here, and why it is NOT the variable under test
 * The windows only exist when the period resolves more than one rule set. A month whose only
 * two-set signal is the unworked PH block would take the single-window path and never reach
 * the grouping at all. Ten-hour days on 5 and 20 May (8 h pattern ⇒ 2 h overtime each) put
 * premium seconds in BOTH windows, so windowing is engaged by ordinary recorded work and the
 * PH days meet it. `holiday_allowance.fixed_hours_per_day` remains the one variable: 8 h from
 * 2026-01-01 (EARLY) and 6 h from 2026-05-28 (LATE).
 *
 * ## The boundary splits the block
 * 2026-05-29 is a FRIDAY, and a rest day inside a PH span stays `rest` — so the 5-day Eid
 * block yields exactly FOUR public-holiday days, split 2/2 by the boundary:
 *
 *   26–27 May (< boundary): 2 days × 8 h = 57 600 s (EARLY)
 *   28, 30 May (>= boundary): 2 days × 6 h = 43 200 s (LATE)
 *   correct total 100 800 s — the same arithmetic the p5 window spec derives, reached with
 *   NO record on any of those days
 *
 * The sibling spec `gates/p5/holiday-allowance-windows-per-rule-set.spec.ts` proves the same
 * split from zero-hour RECORDS; this one proves it from the roster alone, which is the shape
 * the cut-over leaves behind.
 */

const SALARY = '2480.0000'
const PERIOD = P5_PERIOD_MAY
const BOUNDARY = '2026-05-28'
const EARLY_FIXED_HOURS = 8
const LATE_FIXED_HOURS = 6
const EARLY_DAY = 5
const LATE_DAY = 20
// 2026-05-29 is a Friday (rest), excluded from public_holiday — four real PH days, not five.
const REAL_PH_DAYS = ['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-30']
const EARLY_PH_DAYS = ['2026-05-26', '2026-05-27']
const LATE_PH_DAYS = ['2026-05-28', '2026-05-30']
const EARLY_SECONDS = EARLY_PH_DAYS.length * EARLY_FIXED_HOURS * HOUR // 57 600
const LATE_SECONDS = LATE_PH_DAYS.length * LATE_FIXED_HOURS * HOUR // 43 200

const CTX: WriteContext = {
  actorId: 'f4-holiday-window-unrecorded',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'f4-holiday-window-unrecorded',
}

/** The same "read the incumbent, override, supersede" shape `seedPayrollRuleLayer` uses
 *  internally — needed because that fixture authors the base set itself and cannot be
 *  called twice (see `holiday-allowance-windows-per-rule-set.spec.ts`'s own copy). */
async function supersedeWithOverride(options: {
  effectiveFrom: string
  parameters: Partial<Record<RuleKind, Record<string, unknown>>>
}): Promise<{ ruleSetId: string }> {
  const { rows: base } = await ownerPool().query<{
    kind: RuleKind
    targeting: Record<string, unknown>
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'`,
  )
  const byKind = new Map<RuleKind, (typeof base)[number]>()
  for (const row of base) {
    const held = byKind.get(row.kind)
    if (!held || row.priority < held.priority) byKind.set(row.kind, row)
  }
  const carried = base.filter((row) => byKind.get(row.kind) !== row)
  const rules: RuleSpec[] = RULE_KINDS.map((kind, index) => {
    const incumbent = byKind.get(kind)
    if (!incumbent) throw new Error(`supersedeWithOverride: no ${kind} rule to build on`)
    return {
      id: `HOLUNREC-${kind.replaceAll('_', '').slice(0, 8)}-${index + 1}`,
      kind,
      targeting: incumbent.targeting as RuleSpec['targeting'],
      priority: incumbent.priority,
      scopeLevel: incumbent.scope_level as RuleSpec['scopeLevel'],
      templateId: incumbent.template_id,
      parameters: { ...incumbent.parameters, ...options.parameters[kind] },
    }
  })
  for (const [index, row] of carried.entries()) {
    rules.push({
      id: `HOLUNRECC-${row.kind.replaceAll('_', '').slice(0, 6)}-${index + 1}`,
      kind: row.kind,
      targeting: row.targeting as RuleSpec['targeting'],
      priority: row.priority,
      scopeLevel: row.scope_level as RuleSpec['scopeLevel'],
      templateId: row.template_id,
      parameters: row.parameters,
    })
  }
  const draft = await supersedeActiveSystemRuleSetFixture(rules, {
    effectiveFrom: options.effectiveFrom,
    version: 3,
  })
  return { ruleSetId: draft.ruleSetId }
}

describe('PD-673 §12.4b · an unworked public holiday keeps the rule set in force on its own date', () => {
  it('splits the unrecorded Eid block 16h/12h across the rule-set boundary, and the windows sum to what the aggregate counted', async () => {
    const early = await seedPayrollRuleLayer({
      effectiveFrom: '2026-01-01',
      parameters: {
        holiday_allowance: {
          enabled: true,
          source: 'fixed_hours_per_day',
          fixed_hours_per_day: EARLY_FIXED_HOURS,
          denial_cutoff: 0,
          requires_continuity: true,
        },
      },
    })

    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: SALARY,
      hoursPerDay: 8,
      // Overtime in BOTH windows — engages the windowing, so the PH days meet it.
      secondsByDay: { [EARLY_DAY]: 10 * HOUR, [LATE_DAY]: 10 * HOUR },
      publicHolidays: EID_2026,
      // THE PRECONDITION: zero-record holiday rows are OFF. With them on, classification
      // stamps a rule set on each PH day and the witness passes through the OLD record-keyed
      // path, proving nothing about the defect.
      phZeroRecords: false,
      classify: false,
      approvalState: 'unsigned',
    })

    const late = await supersedeWithOverride({
      effectiveFrom: BOUNDARY,
      parameters: {
        holiday_allowance: {
          enabled: true,
          source: 'fixed_hours_per_day',
          fixed_hours_per_day: LATE_FIXED_HOURS,
          denial_cutoff: 0,
          requires_continuity: true,
        },
      },
    })
    expect(late.ruleSetId).not.toBe(early.ruleSetId)

    await createClassificationRunner().run(
      { scope: 'department', ref: month.department.id, period: PERIOD },
      CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })

    // The defect's precondition, asserted rather than assumed: no record, therefore no
    // classification row, therefore nothing for the windows to read a rule set from.
    const { rows: phClassified } = await ownerPool().query<{ entry_date: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date
         FROM day_classification
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [month.contract.id, REAL_PH_DAYS],
    )
    expect(
      phClassified,
      'the world must be post-cut-over: no record on an unworked public holiday means no ' +
        'classification row for it, which is exactly why the window could not price it',
    ).toHaveLength(0)
    const { rows: phRecords } = await ownerPool().query<{ entry_date: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [month.contract.id, REAL_PH_DAYS],
    )
    expect(phRecords, 'no attendance record on any of the four PH days').toHaveLength(0)

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [run.run_id, month.contract.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)

    const holidayLines = lines.filter((row) => row['line_type'] === 'holiday_allowance')
    expect(
      holidayLines,
      'two holiday_allowance lines, one per rule-set window — the PH block spans the boundary',
    ).toHaveLength(2)

    const seconds = holidayLines
      .map((row) => Number(row['quantity_seconds']))
      .toSorted((a, b) => a - b)
    expect(seconds).toEqual([EARLY_SECONDS, LATE_SECONDS].toSorted((a, b) => a - b))

    const total = seconds.reduce((sum, value) => sum + value, 0)
    expect(
      total,
      'each window carries ITS OWN unworked PH days, and the windows sum to the 28 h the ' +
        'record-free aggregate counts. The pre-fix failure drops every unworked holiday from ' +
        'every window, leaving 0 s.',
    ).toBe(EARLY_SECONDS + LATE_SECONDS)

    // Each line is tagged with the window it was priced under — the EARLY set on the two days
    // before the boundary, the LATE set on the two after. This is what "in force on that date"
    // means, and it is checkable per line rather than only in the sum.
    const byRuleSet = new Map(
      holidayLines.map((row) => [String(row['rule_set_id']), Number(row['quantity_seconds'])]),
    )
    expect(
      byRuleSet.get(early.ruleSetId),
      'the EARLY window prices 26–27 May at 8 h each, from the roster, with no record',
    ).toBe(EARLY_SECONDS)
    expect(
      byRuleSet.get(late.ruleSetId),
      'the LATE window prices 28 and 30 May at 6 h each, from the roster, with no record',
    ).toBe(LATE_SECONDS)

    // Every line's own exact_amount stays 0 (PD-364: the money is inside `basic`'s ONE
    // division, never per-line here) — the split is legibility, not a second money site.
    for (const row of holidayLines) {
      expect(Number(row['exact_amount'])).toBe(0)
    }
  })
})
