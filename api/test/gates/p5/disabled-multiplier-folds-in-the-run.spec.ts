import { describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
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
 * `P5-FIX-08` (a) — a `ph_multiplier` / `rest_day_multiplier` rule with `enabled: false`
 * is NO rule: the run hands the evaluator a null multiplier and PD-407's fold prices the
 * worked hours as basic (T27-C2 finding A).
 *
 * Sources, line by line:
 *   · `ph_multiplier.ts` / `rest_day_multiplier` templates — `enabled: templateEnabled`
 *     is the switch every template carries; the kernel resolver merges the template's
 *     defaults, so a disabled rule still carries `multiplier: '1.5000'`.
 *   · `run/compute.ts` `buildEvaluatorInput` read `parameters['multiplier']` without
 *     looking at `enabled`. The historical 05/gas يوميات repro priced 60 Eid hours as
 *     `holiday_work` × 1.5 instead of basic (الحسين AV 84 file vs 14 system); G-64 later
 *     aligned daily wages with BR-2, which excludes them from PH marking entirely.
 *   · PD-407 — worked hours no rule prices as a premium are basic hours.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix an enabled multiplier incorrectly caused
 *   `holiday_work` to price while `enabled: false`; the regression asserts the worked PH
 *   folds into basic under the monthly pay model.
 * - **Reaches the writer.** The run + job are the writers; the fixture seeds the grid, the
 *   PH calendar and the rule layer only.
 * - **Golden not from the SUT.** Monthly salary 434.0000 ÷ (8 × 31 calendar days) =
 *   1.7500 JOD/h. The 26 Sat–Thu pattern days are 208 h; 5 Fridays leave a 40 h rest gap,
 *   and this PH adds an 8 h allowance. Disabled: 208 basic + 40 rest + 8 PH allowance =
 *   256 h, so 434 × 256 ÷ 248 = 448.0000. Enabled: 200 basic + 40 rest + 8 PH allowance
 *   = 248 h, so 434 × 248 ÷ 248 = 434.0000; the PH line is 8 × (434 ÷ 248) × 1.5 =
 *   21.0000. The daily control is 26 × 14 = 364.0000.
 * - **Negative control is reachable.** The monthly multiplier ENABLED prices the 8 h as
 *   `holiday_work`; the daily-wage control has no PH premium in either multiplier state.
 * - **Pins sourced.** PD-407; spec.md:423, :798.
 * - **G-64 fixture change.** requirements §4.4:186 and BR-2:296 («daily-wage outside PH
 *   marking entirely») require a monthly multiplier fixture; daily wages remain a no-PH control.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-disabled-multiplier',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-disabled-multiplier',
}

// All 26 Sat–Thu pattern days are worked; 26 May is the sole PH, and Fridays are rest days.
const WORKED = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30, 31]
const MAY_PH = ['2026-05-26']

async function runMay(phMultiplier: Record<string, unknown>, payModel: 'monthly' | 'daily' = 'monthly') {
  await seedPayrollRuleLayer({ parameters: { ph_multiplier: phMultiplier } })
  const dailyWage = payModel === 'daily'
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: dailyWage ? 'يوميات' : 'شهري',
    payRateKind: dailyWage ? 'daily' : 'monthly',
    payRate: dailyWage ? '14.0000' : '434.0000',
    hoursPerDay: 8,
    workedDays: WORKED,
    publicHolidays: MAY_PH,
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
  it('monthly: ph_multiplier enabled:false — no holiday_work; basic = 208 h and 448.0000', async () => {
    const lines = await runMay({ enabled: false })
    expect(lines.find((line) => line['line_type'] === 'holiday_work'), 'no rule prices the premium').toBeUndefined()
    const basic = lines.find((line) => line['line_type'] === 'basic')
    expect(basic?.['quantity_seconds'], 'all 26 pattern days, including the PH, are basic hours').toBe(208 * HOUR)
    expect(basic?.['amount']).toBe('448.0000')
  })

  it('monthly negative control — enabled (×1.5): holiday_work = 8 × (434 ÷ 248) × 1.5 = 21.0000', async () => {
    const lines = await runMay({ enabled: true, multiplier: '1.5000' })
    const holiday = lines.find((line) => line['line_type'] === 'holiday_work')
    expect(holiday?.['quantity_seconds']).toBe(8 * HOUR)
    expect(holiday?.['amount']).toBe('21.0000')
    const basic = lines.find((line) => line['line_type'] === 'basic')
    expect(basic?.['quantity_seconds']).toBe(200 * HOUR)
    expect(basic?.['amount']).toBe('434.0000')
  })

  it.each([
    { label: 'disabled', parameters: { enabled: false } },
    { label: 'enabled', parameters: { enabled: true, multiplier: '1.5000' } },
  ])('daily-wage control ($label): PH work stays ordinary with no holiday_work line', async ({ parameters }) => {
    const lines = await runMay(parameters, 'daily')
    expect(lines.find((line) => line['line_type'] === 'holiday_work')).toBeUndefined()
    const basic = lines.find((line) => line['line_type'] === 'basic')
    expect(basic?.['quantity_seconds']).toBe(208 * HOUR)
    expect(basic?.['amount']).toBe('364.0000')
  })
})
