import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { fixtureId, type RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * A SECOND window on top of `seedPayrollRuleLayer`'s first one. `seedPayrollRuleLayer`
 * itself calls `seedAttendanceRuleLayer()` unconditionally (it AUTHORS the base v1 set),
 * so it cannot be called twice in one test — the second call finds the v1 set already
 * superseded and 409s (`RuleSetFrozen`). This reproduces exactly its own "read the
 * incumbent, merge the caller's overrides over it, supersede" logic
 * (`fixtures/p5/index.ts`'s `seedPayrollRuleLayer`), for the SECOND activation only.
 */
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
      // Explicit, distinct from BOTH the base seed's and `seedPayrollRuleLayer`'s own
      // generated ids (`RULE<KIND><index>`) — this is the THIRD rule set in the chain.
      id: fixtureId(`W2${kind.replaceAll('_', '').slice(0, 8)}`, index + 1),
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
      id: fixtureId(`W2C${row.kind.replaceAll('_', '').slice(0, 6)}`, index + 1),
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

/**
 * PD-562 (26 Sep 2026, RE-010, payroll half) — `ot_rule`/`rest_day_multiplier`/
 * `ph_multiplier` are date-attributable: a rule change effective mid-period must price
 * only the days on/after its OWN `effective_from` at the new rate, the days before it
 * keep the old one. RE-010's D2/D3 cycles found payroll's `runInTransaction` re-deriving
 * the WHOLE period under the run's ONE decision-date snapshot instead — this is the
 * falsifier the orchestrator's brief demands: "activate mid-month ... start payroll ...
 * assert the pre-effective-date segments are unchanged".
 *
 * Fixture shape: a monthly-salary contract, 2480.0000/month, May 2026 (31 calendar
 * days) — chosen so `basic_hourly = 2480 ÷ (8 × 31) = 10.0000` exactly. Two hours of
 * authorised overtime on day 5 (before the boundary) and two hours on day 20 (on/after
 * it). `ot_rule.multiplier` is 1.2500 from 2026-01-01 and 1.5000 from 2026-05-15 —
 * exactly D3's real QA multiplier change. `ot_authorization.mode = not_required`
 * throughout, so both days' overtime is authorised (the ONE variable under test is the
 * multiplier, matching the QA cycle's isolation).
 *
 *   day 5  (< 2026-05-15): 2h × 10.0000 × 1.2500 = 25.0000
 *   day 20 (>= 2026-05-15): 2h × 10.0000 × 1.5000 = 30.0000
 *   correct total: 55.0000 — WRONG (pre-fix) total: 4h × 10 × 1.5000 = 60.0000 (the
 *   whole month re-priced at the decision-date multiplier, RE-010's exact failure mode).
 *
 * Classification is run ONCE, after BOTH rule sets exist, through the ordinary
 * `run()` (`runWithTrigger`) — already correct, per-date, before this fix — so day 5
 * resolves the EARLY set and day 20 the LATE one. The regression this falsifier pins is
 * payroll's OWN re-run (`runInTransaction`, invoked by `createPayrollRunService().start`)
 * silently re-deriving that split under one snapshot — RE-010's exact mechanism.
 */

const SALARY = '2480.0000'
const PERIOD = P5_PERIOD_MAY // '2026-05'
const BOUNDARY = '2026-05-15'
const EARLY_DAY = 5
const LATE_DAY = 20
const EARLY_MULTIPLIER = '1.2500'
const LATE_MULTIPLIER = '1.5000'
const EARLY_AMOUNT = '25.0000' // 2h × 10.0000 × 1.2500
const LATE_AMOUNT = '30.0000' // 2h × 10.0000 × 1.5000
const WRONG_UNIFORM_TOTAL = '60.0000' // 4h × 10.0000 × 1.5000 — RE-010's failure mode

const CTX: WriteContext = {
  actorId: 'p5-rf-l2-window',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-rf-l2-window',
}

describe('PD-562 · a payroll run prices ot_rule per rule-set window, not uniformly at the decision date', () => {
  it('two separate overtime lines, each at its OWN window’s multiplier, summing to the correct total', async () => {
    // Early window: ot_rule.multiplier 1.2500, active from 2026-01-01.
    await seedPayrollRuleLayer({
      effectiveFrom: '2026-01-01',
      parameters: {
        ot_rule: { multiplier: EARLY_MULTIPLIER },
        ot_authorization: { mode: 'not_required' },
      },
    })

    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: SALARY,
      hoursPerDay: 8,
      secondsByDay: { [EARLY_DAY]: 10 * HOUR, [LATE_DAY]: 10 * HOUR },
      classify: false,
      approvalState: 'unsigned',
    })

    // Late window: ot_rule.multiplier 1.5000, active from BOUNDARY — a real supersede
    // (the incumbent's window closes at BOUNDARY, PD-351), while attendance already exists
    // for the whole month.
    await supersedeWithOverride({
      effectiveFrom: BOUNDARY,
      parameters: {
        ot_rule: { multiplier: LATE_MULTIPLIER },
        ot_authorization: { mode: 'not_required' },
      },
    })

    // Classify ONCE, now that both windows exist — the ordinary, already-correct,
    // per-date path (`runWithTrigger`'s `createCachedLiveResolver()`).
    await createClassificationRunner().run(
      { scope: 'department', ref: month.department.id, period: PERIOD },
      CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })

    const { rows: preRunDays } = await ownerPool().query<{ entry_date: string; rule_set_id: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, rule_set_id
         FROM day_classification WHERE employment_contract_id = $1
        ORDER BY entry_date`,
      [month.contract.id],
    )
    const earlyDateStr = `${PERIOD}-${String(EARLY_DAY).padStart(2, '0')}`
    const lateDateStr = `${PERIOD}-${String(LATE_DAY).padStart(2, '0')}`
    const earlyPre = preRunDays.find((row) => row.entry_date === earlyDateStr)
    const latePre = preRunDays.find((row) => row.entry_date === lateDateStr)
    expect(
      earlyPre?.rule_set_id,
      'pre-payroll: day 5 already resolves the EARLY set (the correctness this falsifier protects)',
    ).not.toBe(latePre?.rule_set_id)

    // Payroll: THIS is the path RE-010 found broken (`runInTransaction`'s re-classification).
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    // The split must SURVIVE the payroll run — RE-010's core regression.
    const { rows: postRunDays } = await ownerPool().query<{ entry_date: string; rule_set_id: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, rule_set_id
         FROM day_classification WHERE employment_contract_id = $1
        ORDER BY entry_date`,
      [month.contract.id],
    )
    const earlyPost = postRunDays.find((row) => row.entry_date === earlyDateStr)
    const latePost = postRunDays.find((row) => row.entry_date === lateDateStr)
    expect(
      earlyPost?.rule_set_id,
      'RE-010: a payroll run must NOT re-derive day 5 under the run’s decision-date snapshot',
    ).toBe(earlyPre?.rule_set_id)
    expect(latePost?.rule_set_id).toBe(latePre?.rule_set_id)
    expect(earlyPost?.rule_set_id).not.toBe(latePost?.rule_set_id)

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [run.run_id, month.contract.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)

    const overtimeLines = lines.filter((line) => line['line_type'] === 'overtime' && line['hour_class'] === 'overtime')
    expect(
      overtimeLines,
      'PD-562: TWO overtime lines — one per rule-set window, not one uniform line',
    ).toHaveLength(2)

    const amounts = overtimeLines.map((line) => String(line['amount'])).toSorted()
    expect(amounts, 'each window priced at ITS OWN multiplier').toEqual([EARLY_AMOUNT, LATE_AMOUNT].toSorted())

    const total = overtimeLines.reduce((sum, line) => sum + Number(line['amount']), 0)
    expect(total.toFixed(4), 'the correct split-priced total').toBe('55.0000')
    expect(
      total.toFixed(4),
      'RE-010’s failure mode (uniform re-pricing at the decision-date multiplier) must NOT reproduce',
    ).not.toBe(WRONG_UNIFORM_TOTAL)

    // Each line carries ITS OWN rule_set_id/rule_set_version (PD-562's EvaluatedLine
    // extension) — legibility/audit, not the run's decision-date snapshot for both.
    const ruleSetIds = new Set(overtimeLines.map((line) => line['rule_set_id']))
    expect(ruleSetIds.size, 'the two premium lines carry two DIFFERENT rule sets').toBe(2)
  })
})
