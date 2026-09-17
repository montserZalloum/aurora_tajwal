import { describe, expect, it } from 'vitest'
import {
  HOUR,
  MAY_2026_WEEKS_SAT_THU,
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
 * `gate.md` §2.3 row `rest-weighted-may-2026.spec.ts` (gate.md:98):
 *
 *   > 576.9230 from [6,6,6,6,2]; …
 *
 * Pins, verbatim from PRD §4.5 (docs/PRD.md:1091-1142), lines cited:
 *   · :1092 — «May 2026 begins on a FRIDAY, so its Sat–Thu weeks are [6, 6, 6, 6, 2] = 26
 *     available days ⇒ pattern 8h × 26 = 208 roster hours».
 *   · :1108-1120 — basic 200 h (25 × 8), rest 38.4615 (gap 40 × 25/26), weeks
 *     `[{6,6},{6,6},{6,6},{6,6},{1,2}]`.
 *   · :1125-1127 — `600 ÷ (8 × 31) × (200 + 40 × 25/26 + 0) = 576.9230`.
 *   · :1128 — net_payable 576.92; :1137 — the unweighted form gave **577.42** if the
 *     absence fell in a full week and **570.97** if it fell in the two-day stub; the
 *     weighted form gives ONE amount.
 *   · :1140 — perfect attendance `208 + 40 + 0 = 248 ⇒ 600.0000`.
 *   · spec.md:475 (§2.5) repeats the example.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')` in every `it()`.
 * - **Reaches the writer.** Rule layer, pattern and attendance are the SUBJECT; the basic
 *   line, `weeks` and the settlement are the run's OUTCOME.
 * - **Golden not from the SUT.** Every literal is quoted from PRD:1091-1142 above.
 * - **Negative control is reachable.** The two absences are in different weeks and the spec
 *   asserts they give the SAME amount; the unweighted 577.42 / 570.97 are asserted absent.
 * - **Pins sourced.** `[6,6,6,6,2]` — PRD:1092 / `MAY_2026_WEEKS_SAT_THU`
 *   (fixtures/p5/index.ts:81); the weighted ratio — PRD:1116-1120.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-rest-weighted',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-rest-weighted',
}

const MAY_WORK_DAYS_SAT_THU = [
  2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30, 31,
]

async function basicAmountFor(absenceDay: number | null): Promise<string | undefined> {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    restWeekdays: [5],
    workedDays:
      absenceDay === null ? MAY_WORK_DAYS_SAT_THU : MAY_WORK_DAYS_SAT_THU.filter((d) => d !== absenceDay),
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
  if (!slipId) return undefined
  const lines = await payslipLines(slipId)
  return lines.find((line) => line.line_type === 'basic')?.amount as string | undefined
}

describe('rest-weighted-may-2026 · the weighted ratio gives one amount (PRD §4.5)', () => {
  it('absence in week 1 ⇒ 576.9230, never the unweighted 577.42', async () => {
    const amount = await basicAmountFor(3)
    expect(amount, 'PRD:1125-1127').toBe('576.9230')
    expect(amount, 'PRD:1137 — the unweighted full-week figure').not.toBe('577.42')
  })

  it('absence in the 2-day stub week 5 ⇒ the SAME 576.9230, never the unweighted 570.97', async () => {
    const amount = await basicAmountFor(30)
    expect(amount, 'PRD:1137 — same amount wherever the absence fell').toBe('576.9230')
    expect(amount, 'PRD:1137 — the unweighted stub figure').not.toBe('570.97')
  })

  it('perfect attendance ⇒ 600.0000 and the weeks are [6,6,6,6,2]', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      workedDays: MAY_WORK_DAYS_SAT_THU,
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
    if (!slipId) throw new Error('rest-weighted: the run produced no payslip')
    const lines = await payslipLines(slipId)
    expect(lines.find((line) => line.line_type === 'basic')?.amount, 'PRD:1140').toBe('600.0000')

    const { rows: rest } = await ownerPool().query<{ gap_seconds: number; weeks: unknown }>(
      `SELECT gap_seconds, weeks FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.gap_seconds, 'PRD:1114 — 8 × 31 − 208 = 40 h').toBe(40 * HOUR)
    expect(rest[0]?.weeks, 'PRD:1092 — [6,6,6,6,2]').toEqual(
      MAY_2026_WEEKS_SAT_THU.map((available) => ({ worked: available, available })),
    )
  })
})
