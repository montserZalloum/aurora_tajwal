import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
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
 * `P5-FIX-08` (a) — a `ph_multiplier` / `rest_day_multiplier` rule with `enabled: false`
 * is NO rule: the run hands the evaluator a null multiplier and PD-407's fold prices the
 * worked hours as basic (T27-C2 finding A).
 *
 * Sources, line by line:
 *   · `ph_multiplier.ts` / `rest_day_multiplier` templates — `enabled: templateEnabled`
 *     is the switch every template carries; the kernel resolver merges the template's
 *     defaults, so a disabled rule still carries `multiplier: '1.5000'`.
 *   · `run/compute.ts` `buildEvaluatorInput` read `parameters['multiplier']` without
 *     looking at `enabled`, so 05/gas's يوميات cohort (no rest, no holiday premium — spec
 *     §6.5 «none») priced 60 Eid hours as `holiday_work` × 1.5 instead of basic
 *     (الحسين AV 84 file vs 14 system).
 *   · PD-407 — worked hours no rule prices as a premium are basic hours.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix the slip carries a `holiday_work` line of
 *   8 h and the basic line 160 h; the assertion on the basic quantity fails on the value.
 * - **Reaches the writer.** The run + job are the writers; the fixture seeds the grid, the
 *   PH calendar and the rule layer only.
 * - **Golden not from the SUT.** 21 worked days × 8 h = 168 h basic on a 14 JOD / 8 h day
 *   ⇒ 168 × 1.75 = 294.0000 (spec.md:423's `(basic ÷ 8) × 14`).
 * - **Negative control is reachable.** The same month with the multiplier ENABLED prices
 *   the 8 h as `holiday_work` and leaves the basic at 160 h.
 * - **Pins sourced.** PD-407; spec.md:423, :798.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-disabled-multiplier',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-disabled-multiplier',
}

// 20 pattern work days plus the worked Eid day 26 May (a PH): Sat–Thu weeks, Fridays rest.
const WORKED = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 26]

async function runMay(phMultiplier: Record<string, unknown>) {
  await seedPayrollRuleLayer({ parameters: { ph_multiplier: phMultiplier } })
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '14.0000',
    hoursPerDay: 8,
    workedDays: WORKED,
    publicHolidays: EID_2026,
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  const run = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  const { rows: slips } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [run.run_id, month.person.id],
  )
  const slipId = slips[0]?.id
  if (!slipId) throw new Error('the run produced no payslip for the subject')
  return payslipLines(slipId)
}

describe('P5-FIX-08 (a) · a disabled multiplier rule is no rule — the worked holiday folds into basic in the RUN', () => {
  it('ph_multiplier enabled:false — no holiday_work line; basic = 168 h = 294.0000', async () => {
    const lines = await runMay({ enabled: false })
    expect(lines.find((line) => line['line_type'] === 'holiday_work'), 'no rule prices the premium').toBeUndefined()
    const basic = lines.find((line) => line['line_type'] === 'basic')
    expect(basic?.['quantity_seconds'], 'the 8 worked Eid hours are basic hours').toBe(168 * HOUR)
    expect(basic?.['amount']).toBe('294.0000')
  })

  it('negative control — enabled (×1.5): holiday_work 8 h = 8 × 1.75 × 1.5 = 21.0000 and basic stays 160 h', async () => {
    const lines = await runMay({ enabled: true, multiplier: '1.5000' })
    const holiday = lines.find((line) => line['line_type'] === 'holiday_work')
    expect(holiday?.['quantity_seconds']).toBe(8 * HOUR)
    expect(holiday?.['amount']).toBe('21.0000')
    expect(lines.find((line) => line['line_type'] === 'basic')?.['quantity_seconds']).toBe(160 * HOUR)
  })
})
