import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { type RuleSpec } from '../../fixtures/p0/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import {
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Coordinator follow-up (26 Sep 2026) to PD-562: `holiday_allowance` is date-attributable
 * per PH day, closing the limitation PD-562 originally left open (T07's calculator
 * resolving once at the decision date). This falsifier is the SAME shape as
 * `rule-set-window-prices-premiums-per-window.spec.ts`, applied to `holiday_allowance`
 * instead of `ot_rule`: a mid-period boundary lands INSIDE a 5-day PH block, so two of the
 * block's days resolve the EARLY set and three resolve the LATE one.
 *
 * Fixture: a monthly contract, May 2026 (31 days, so `basic_hourly` is a clean
 * 2480 ÷ 248 = 10.0000), Eid (`EID_2026`, 26–30 May) entirely UNWORKED. `holiday_allowance`
 * is `fixed_hours_per_day` 8 h from 2026-01-01 (EARLY) and 6 h from 2026-05-28 (LATE).
 * `ot_rule`/`rest_day_multiplier`/`ph_multiplier` are left at their shared defaults — the
 * ONE variable under test is `holiday_allowance.fixed_hours_per_day`, matching how the
 * premium falsifier isolates `ot_rule.multiplier` alone.
 *
 * 2026-05-29 is a FRIDAY: PD-66/the fixture's own doc comment says a rest day INSIDE a PH
 * span stays `rest`, excluded from `public_holiday` — so the 5-day Eid block classifies as
 * exactly FOUR `public_holiday` days (26, 27, 28, 30), not five.
 *
 *   26–27 May (< boundary): 2 days × 8 h = 16 h = 57 600 s (EARLY)
 *   28, 30 May (>= boundary): 2 days × 6 h = 12 h = 43 200 s (LATE)
 *   correct total: 28 h = 100 800 s
 *   WRONG (pre-fix) total: the whole block priced at the run's decision-date (LATE) rate —
 *   4 days × 6 h = 24 h = 86 400 s
 *
 * Classification runs ONCE, after both rule sets exist, through the ordinary `run()` — the
 * already-correct, per-date path (unaffected by this follow-up) — so day_classification
 * itself already splits 26–27 from 28–30 before payroll ever starts.
 */

const SALARY = '2480.0000'
const PERIOD = '2026-05'
const BOUNDARY = '2026-05-28'
const EID_2026 = ['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']
const EARLY_FIXED_HOURS = 8
const LATE_FIXED_HOURS = 6
// 2026-05-29 is a Friday (rest), excluded from public_holiday — 4 real PH days, not 5.
const REAL_PH_DAYS = ['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-30']
const EARLY_SECONDS = 2 * EARLY_FIXED_HOURS * 3600 // 26–27 May, 57 600 s
const LATE_SECONDS = 2 * LATE_FIXED_HOURS * 3600 // 28, 30 May, 43 200 s
const WRONG_UNIFORM_SECONDS = REAL_PH_DAYS.length * LATE_FIXED_HOURS * 3600 // 86 400 s

const CTX: WriteContext = {
  actorId: 'p5-rf-l2-holiday-window',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-rf-l2-holiday-window',
}

/** The same "read the incumbent, override, supersede" shape `seedPayrollRuleLayer` uses
 *  internally — needed because that fixture authors the base set itself and cannot be
 *  called twice (see `rule-set-window-prices-premiums-per-window.spec.ts`'s own copy). */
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
      id: `HOLWIN-${kind.replaceAll('_', '').slice(0, 10)}-${index + 1}`,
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
      id: `HOLWINC-${row.kind.replaceAll('_', '').slice(0, 8)}-${index + 1}`,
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

describe('PD-562 follow-up · holiday_allowance prices each PH day under the rule set that governs ITS OWN date', () => {
  it('two holiday_allowance lines, 16h/12h split at the boundary, summing to the correct 28h — not the uniform 24h', async () => {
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
      publicHolidays: EID_2026,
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

    // Classify ONCE, now that both windows exist — the ordinary, already-correct,
    // per-date path; unaffected by this follow-up, exactly like the premium falsifier.
    await createClassificationRunner().run(
      { scope: 'department', ref: month.department.id, period: PERIOD },
      CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: PERIOD })

    // PD-673 R10 (and the public-holiday allowance working off zero records): nobody WORKED
    // these days, so they are day STATES — absence, rest, public holiday — and an unworked day
    // has no `attendance_record` behind it, so there is no `day_classification` row to read a
    // rule set from. This file's file-header said "day_classification already splits 26–27 from
    // 28–30 before payroll ever starts"; after R10 that is no longer where the split lives. The
    // allowance is priced per date from the roster's holiday days, and the split is visible on
    // the PAYSLIP lines below, which is the assertion that actually carries this case. What is
    // pinned here is the R10 consequence, so a regression that resurrects a zero-hour record for
    // an unworked holiday is visible.
    const { rows: phDays } = await ownerPool().query<{ entry_date: string; rule_set_id: string }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, rule_set_id
         FROM day_classification
        WHERE employment_contract_id = $1 AND roster_day_kind = 'public_holiday'
        ORDER BY entry_date`,
      [month.contract.id],
    )
    expect(
      phDays.map((row) => row.entry_date),
      'R10 — an unworked public holiday is a day state, so it produces no classification row',
    ).toEqual([])
    const { rows: phRecords } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [month.contract.id, REAL_PH_DAYS],
    )
    expect(
      phRecords[0]?.n,
      'R10 — the day state is not a record: nothing is stored for a holiday nobody worked',
    ).toBe('0')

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
      'PD-562 follow-up: TWO holiday_allowance lines — one per rule-set window',
    ).toHaveLength(2)

    const seconds = holidayLines.map((row) => Number(row['quantity_seconds'])).toSorted((a, b) => a - b)
    expect(seconds).toEqual([EARLY_SECONDS, LATE_SECONDS].toSorted((a, b) => a - b))

    const total = seconds.reduce((sum, s) => sum + s, 0)
    expect(total, 'the correct split-priced total (28h)').toBe(EARLY_SECONDS + LATE_SECONDS)
    expect(
      total,
      'the pre-fix failure mode (the whole block at the decision-date rate, 24h) must NOT reproduce',
    ).not.toBe(WRONG_UNIFORM_SECONDS)

    // Every line's own exact_amount stays 0 (PD-364: the money is inside `basic`'s ONE
    // division, never per-line here) — the split is legibility, not a second money site.
    for (const row of holidayLines) {
      expect(Number(row['exact_amount'])).toBe(0)
    }

    const ruleSetIds = new Set(holidayLines.map((row) => row['rule_set_id']))
    expect(ruleSetIds.size, 'each line carries ITS OWN window rule_set_id').toBe(2)
    expect(ruleSetIds.has(early.ruleSetId)).toBe(true)
    expect(ruleSetIds.has(late.ruleSetId)).toBe(true)
  })
})
