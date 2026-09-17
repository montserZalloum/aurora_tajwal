import { describe, expect, it } from 'vitest'
import {
  HOUR,
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row `rest-12h-monthly-available-is-pattern.spec.ts` (gate.md:98):
 *
 *   > 168 + 80 = 248
 *
 * Sources, line by line:
 *   · spec.md:475 (§2.5) — «The 12 h monthly employee with المطلوب 168 over 14 pattern
 *     days: `available = 14`, not 26; at perfect attendance ratio 1 ⇒ `168 + 80 = 248` ⇒
 *     full salary».
 *   · PRD:1632 (§5.5.2 warning) — «a monthly-attendance-type employee on 12-hour shifts —
 *     §5.5.2's own worked example, المطلوب 168 over 14 pattern days inside 26 Sat–Thu days —
 *     scores 14 ÷ 26 = 0.538 at perfect attendance … With availability read from his own
 *     pattern he scores 14 ÷ 14 = 1, 168 + 80 = 248, full salary».
 *   · spec.md:461 (§2.5) — «available_days = the EMPLOYEE'S OWN pattern work days in that
 *     week, NOT the calendar».
 *   · **PD-366** — the weighted completion ratio is the law and there is ONE
 *     `entitled_seconds`; the `weeks` JSON stays `[{worked, available}]`.
 *
 * THE PATTERN, stated (`hoursPerDay: 12`, `restWeekdays: []`). The 14 pattern work days are
 * 3–7, 10–14 and 17–20 May; the other 17 dates are `restDates`:
 * 1, 2, 8, 9, 15, 16, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31 May.
 * Roster = 14 × 12 = **168 h**; `gap = 248 − 168 = 80 h`; perfect attendance ⇒ weighted
 * ratio 1 (Σworked 14 ÷ Σavailable 14) ⇒ `168 + 80 = 248` ⇒ 600.0000.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Pattern + attendance are the SUBJECT; the basic line and the
 *   `weeks` JSON are the run's OUTCOME.
 * - **Golden not from the SUT.** Full salary 600.0000 follows from `basic + rest = 248`
 *   (spec.md:475, PRD:1632); the 248 identity is PRD:1603.
 * - **Negative control is reachable.** The available-day total is asserted to be the
 *   PATTERN's 14, never 26 — the 14 ÷ 26 reading pays 85.1 % (PRD:1632).
 * - **Pins sourced.** `available_days` from the pattern — spec.md:461 / PRD:1624; the
 *   rest dates are named above and are a fixture fact (`restDates`, p2/index.ts:735).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-rest-12h',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-rest-12h',
}

/** The 17 rest dates that leave 3–7, 10–14 and 17–20 May as the 14 pattern work days. */
const REST_DATES_14_DAY_PATTERN = [
  '2026-05-01',
  '2026-05-02',
  '2026-05-08',
  '2026-05-09',
  '2026-05-15',
  '2026-05-16',
  '2026-05-21',
  '2026-05-22',
  '2026-05-23',
  '2026-05-24',
  '2026-05-25',
  '2026-05-26',
  '2026-05-27',
  '2026-05-28',
  '2026-05-29',
  '2026-05-30',
  '2026-05-31',
]

describe('rest-12h-monthly-available-is-pattern · available is the pattern, not the calendar', () => {
  it('12 h monthly, 14 pattern days: available = 14 (not 26), gap 80, basic + rest = 248 ⇒ 600.0000', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 12,
      restWeekdays: [],
      restDates: REST_DATES_14_DAY_PATTERN,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: owedBy('PayrollRunService', 'P5-T05').
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('rest-12h: the run produced no payslip')
    const lines = await payslipLines(slipId)
    const basic = lines.find((line) => line.line_type === 'basic')
    expect(basic?.amount, 'PRD:1632 — full salary when the pattern asked and he answered').toBe(
      '600.0000',
    )
    expect(basic?.quantity_seconds, '14 pattern days × 12 h').toBe(168 * HOUR)

    const { rows: rest } = await ownerPool().query<{
      roster_seconds: number
      gap_seconds: number
      entitled_seconds: number
      weeks: { worked: number; available: number }[]
    }>(
      `SELECT roster_seconds, gap_seconds, entitled_seconds, weeks FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.roster_seconds, 'INV-22 — PH-inclusive pattern hours: 14 × 12 h').toBe(168 * HOUR)
    expect(rest[0]?.gap_seconds, 'PRD:1632 — 248 − 168 = 80 h').toBe(80 * HOUR)
    const availableTotal = (rest[0]?.weeks ?? []).reduce((sum, week) => sum + week.available, 0)
    expect(availableTotal, 'PRD:1632 — the pattern’s own work days, never the calendar').toBe(14)
    expect(availableTotal, 'PRD:1632 — 14 ÷ 26 would pay 85.1 %').not.toBe(26)
  })
})
