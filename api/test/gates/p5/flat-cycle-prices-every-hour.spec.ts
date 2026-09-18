import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createPayrollEvaluator,
  createPayrollRunService,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `flat-cycle-prices-every-hour.spec.ts` — PD-437 / P5-FIX-23.
 *
 * `pay_model.flat_cycle` prices EVERY worked second at the plain rate: basic +
 * authorised and unauthorised overtime + rest-day + holiday seconds, as ONE `basic`
 * line. BR-20's «no premiums» means no MULTIPLIER, never unpaid hours
 * (`requirements.md:216` «Shutdown: hours × daily-rate ÷ 12, no premiums at all»).
 * `flat-cycle.ts` priced `input.basicSeconds` alone and `premiums.ts:115` skips the
 * model, so a 14-h day on a 12-h standard, a worked rest day or an `unassigned` day
 * lost its hours.
 *
 * Sources, line by line:
 *   · spec.md:426 (§2.3) — `flat_cycle`: `hours × rate ÷ standard_day`, no premiums.
 *   · requirements.md:216 (§4.6) — «Shutdown: hours × daily-rate ÷ 12, no premiums at all».
 *   · requirements.md:332 (BR-20) — the declared standard day lets classification run and
 *     the slip show «how many overtime hours they pay at plain rate».
 *   · PD-407 — worked holiday/rest hours no rule prices as a premium are BASIC hours; the
 *     fold must not also add them to basic a second time.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** On HEAD the basic line's quantity is `basicSeconds`
 *   alone: 12 h where 14 were worked, and 72 h where 76 were worked.
 * - **Reaches the writer.** The evaluator/run is the writer; the fixture seeds only the
 *   inputs (the month, the cycle, the participation's personal rate).
 * - **Golden not from the SUT.** Every expected string is hand arithmetic:
 *   14 × 40 ÷ 12 = 46.666…, 12 × 40 ÷ 12 = 40, 76 × 40 ÷ 12 = 253.333…, each truncated
 *   once at 4 dp (INV-6).
 * - **Negative control is reachable.** The 16-h cycle day makes the quantity differ from
 *   `basicSeconds`; a pricer that read basic alone fails.
 * - **Pins sourced.** spec.md:426; requirements.md:216/332; PD-380 (one division); PD-407.
 * - **Tenancy probe: N/A.** In-process, no route.
 *
 * PD-147: each `it()` builds its own world (tables truncate per TEST).
 */

const CTX: WriteContext = {
  actorId: 'p5-flat-hours',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-flat-hours',
}

const STANDARD_DAY = 12

function base(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  const merged: PayModelEvaluationInput = {
    employmentContractId: 'P5-FLAT-CONTRACT',
    personId: 'P5-FLAT-PERSON',
    periodRef: P5_PERIOD_MAY,
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '40.0000',
    personalDailyRate: '40.0000',
    basicSeconds: 0,
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    requiredSeconds: 0,
    rosterSeconds: 0,
    restEntitlementSeconds: 0,
    holidayAllowanceSeconds: 0,
    restEntitlementRational: null,
    templateCode: 'flat_cycle',
    parameters: { standard_day_hours: STANDARD_DAY },
    ruleId: null,
    ruleSetId: 'P5-FLAT-RULESET',
    ruleSetVersion: 1,
    otRuleParameters: null,
    restDayMultiplier: '1.5000',
    phMultiplier: null,
    authorisationGateOff: false,
    overtimeSeconds: 0,
    actualSeconds: 0,
    fingerprintExempt: false,
    resolutionFrom: null,
    restEntitlementDetail: null,
    ...overrides,
  }
  return {
    ...merged,
    actualSeconds:
      overrides.actualSeconds ??
      merged.basicSeconds +
        merged.overtimeSeconds +
        merged.restDaySeconds +
        merged.holidaySeconds,
  }
}

/** The `flat_cycle` pay model: `hours × daily_rate ÷ standard_day` (spec.md:426, BR-20). */
const FLAT_CYCLE_COHORT: RuleSpec = {
  kind: 'pay_model',
  targeting: {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ],
  },
  priority: 2,
  scopeLevel: SCOPE_LEVELS.system,
  templateId: payModelTemplateId('flat_cycle'),
  parameters: { standard_day_hours: STANDARD_DAY },
}

describe('PD-437 · flat_cycle prices every worked second at the plain rate (BR-20)', () => {
  it('a 14 h day on a 12 h standard pays 14 × 40 ÷ 12 = 46.6666, and the trace names the 2 OT hours', async () => {
    const { lines, trace } = await createPayrollEvaluator().evaluate(
      base({
        basicSeconds: 12 * HOUR,
        authorisedOvertimeSeconds: 2 * HOUR,
        overtimeSeconds: 2 * HOUR,
      }),
      CTX,
    )
    const basic = lines.find((line) => line.lineType === 'basic')
    expect(basic?.quantitySeconds, 'basic 12 h + overtime 2 h = 14 h priced plain').toBe(14 * HOUR)
    if (!basic) throw new Error('flat-cycle: the evaluator returned no basic line')
    expect(basic.unitRate, 'rate ÷ standard_day (PD-380: one division)').toBe('3.33333333333333333333')
    expect(basic.exactAmount, '14 × 40 ÷ 12').toBe('46.66666666666666666666')
    expect(basic.amount, 'INV-6: truncated once at 4 dp').toBe('46.6666')

    // BR-20's gain: the OT hours are a REPORTED figure on the trace. Matched by the EXACT
    // label flat-cycle.ts emits — `authorised_overtime_hours` (evaluator.ts, unconditional
    // on every template) also contains "overtime" and would coincidentally match a loose
    // substring search with the same 2.0000 value here, masking a broken wire from
    // flat-cycle.ts's line-level `trace` to the contract trace (evaluator.ts's
    // `...priced.flatMap`).
    const overtimeStep = trace.find((step) => step.label === 'overtime_hours_plain')
    expect(overtimeStep, 'the trace names the overtime hours priced at plain rate').toBeTruthy()
    expect(overtimeStep?.value).toBe('2.0000')
  })

  it('a worked rest day (or unassigned worked day) of 12 h pays 40.0000 with no rest_day_work line', async () => {
    // roster_comparison puts a worked `unassigned` day's seconds in `rest_day_seconds`
    // (roster null, no standard day ⇒ restDay := A), so this case covers both.
    const { lines } = await createPayrollEvaluator().evaluate(
      base({ restDaySeconds: 12 * HOUR, restDayMultiplier: '1.5000' }),
      CTX,
    )
    const basic = lines.find((line) => line.lineType === 'basic')
    expect(basic?.quantitySeconds).toBe(12 * HOUR)
    expect(basic?.amount).toBe('40.0000')
    expect(
      lines.some((line) => line.lineType === 'rest_day_work'),
      'flat_cycle grants no premium line (premiums.ts:115)',
    ).toBe(false)
  })

  it('PD-407: a rest/unassigned day with NO multiplier is folded into basic exactly once', async () => {
    // A 1 h authorised-overtime component makes this provably red pre-fix: a rest-only
    // input (no OT) reaches the SAME 12 h/40.0000 whether the pricer sums basicSeconds
    // ALONE (HEAD — the fold already moved the 12 h into basic before this diff existed)
    // or sums every bucket (this fix), so it cannot tell the two apart. Adding OT does:
    // HEAD reads `input.basicSeconds` only and never sees the 1 h, staying at 12 h/40.0000;
    // the fix sums basic(12h, folded) + authorised OT(1h) = 13 h.
    const { lines } = await createPayrollEvaluator().evaluate(
      base({
        restDaySeconds: 12 * HOUR,
        restDayMultiplier: null,
        authorisedOvertimeSeconds: 1 * HOUR,
        overtimeSeconds: 1 * HOUR,
      }),
      CTX,
    )
    const basic = lines.find((line) => line.lineType === 'basic')
    // 13 h (12 h folded rest + 1 h OT), not 25 h: the fold moved the rest seconds into
    // basic AND zeroed rest_day_seconds, so summing every bucket does not double it.
    expect(basic?.quantitySeconds, 'no double count with PD-407 fold: 12 h rest (folded) + 1 h OT').toBe(
      13 * HOUR,
    )
    expect(basic?.exactAmount, '13 × 40 ÷ 12').toBe('43.33333333333333333333')
    expect(basic?.amount).toBe('43.3333')
  })

  it('an end-to-end cycle run prices Σ grid seconds, including a 16 h day on a 12 h standard', async () => {
    await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE_COHORT] })
    // Five 12 h days and one 16 h day on the same 12 h pattern ⇒ 76 h worked, 68 h basic.
    const grid = Object.fromEntries(
      [2, 3, 4, 5, 6, 7].map((day) => [day, (day === 4 ? 16 : 12) * HOUR]),
    )
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      hoursPerDay: STANDARD_DAY,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: grid,
      ssEnrolled: false,
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: STANDARD_DAY,
      participants: [
        {
          contractId: month.contract.id,
          personId: month.person.id,
          routing: 'direct',
          personalDailyRate: '40.0000',
        },
      ],
    })

    const started = await createPayrollRunService().start(
      { pay_cycle_id: cycle.id, version_kind: 'payment' },
      CTX,
    )
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, month.contract.id],
    )
    const slipId = rows[0]?.id
    if (!slipId) throw new Error('flat-cycle: the cycle run produced no payslip')
    const lines = await payslipLines(slipId)
    const basic = lines.find((line) => line.line_type === 'basic')
    // Σ grid seconds = 76 h = 273,600 s; 273600 × 40 ÷ (3600 × 12) = 253.3333…
    expect(Number(basic?.quantity_seconds), 'Σ grid seconds, not basic alone').toBe(76 * HOUR)
    expect(String(basic?.amount), '76 h × 40 ÷ 12').toBe('253.3333')
  })
})
