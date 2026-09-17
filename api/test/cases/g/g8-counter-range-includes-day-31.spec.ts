import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G8** — `cases/g/g8-counter-range-includes-day-31.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:61` (§2.2, Group G):
 *
 *   > `g8-counter-range-includes-day-31.spec.ts` | day 31 is counted; the F:AI/F:AJ split is
 *   > not reproducible
 *
 * `docs/requirements.md:557` (case G8): «Golden/Phosphate day counters exclude day 31
 * (F:AI) beside 31-day counters — divergent in 22/40 rows | counter-range parameter».
 * `requirements.md:613` (case L5) records the file's own off-by-one: «Golden day-31 excluded
 * from SS counters». `spec.md:539` fixes the system's reading: coverage is evaluated on the
 * **calendar month's** distinct days, so day 31 is inside the counter.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The fixture seeds the attendance records (the SUBJECT); the
 *   `aggregated_days` column is produced by the run.
 * - **Golden not from the SUT.** 16 and 15 are BR-9a's threshold (`requirements.md:303`); the
 *   May 2026 calendar (31 days) is a fact of the period.
 * - **Negative control is reachable.** Case 2 seeds 15 days with day 31 absent, so a counter
 *   that stopped at 30 would also read 15 — but case 1's 16 days INCLUDE 31, so the two cases
 *   differ only by whether 31 is counted.
 * - **Pins sourced.** gate.md:61; requirements.md:303,557,613; spec.md:539.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g8',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g8-day-31',
}

async function runAndCountDays(workedDays: readonly number[]): Promise<{ days: number | undefined; covered: boolean | undefined }> {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '20.0000',
    hoursPerDay: 8,
    workedDays,
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
  const started = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  await createPayrollComputeJobHandler().handle({
    run_id: started.run_id,
    actor_id: CTX.actorId,
    actor_role: CTX.actorRole,
    realm: 'staff',
    request_id: CTX.requestId,
  })
  const { rows } = await ownerPool().query<{ aggregated_days: number; covered: boolean }>(
    `SELECT aggregated_days, covered FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
    [month.person.id, P5_PERIOD_MAY],
  )
  return { days: rows[0]?.aggregated_days, covered: rows[0]?.covered }
}

describe('G8 · the SS day counter includes day 31 of a 31-day month', () => {
  it('16 days where one of them is day 31 ⇒ aggregated_days 16 and covered', async () => {
    const days = [...Array.from({ length: 15 }, (_, index) => index + 1), 31]
    const result = await runAndCountDays(days)
    expect(result.days, 'day 31 is inside the calendar-month counter').toBe(16)
    expect(result.covered).toBe(true)
  })

  it('negative control: 15 days, none on the 31st, is below the 16-day threshold', async () => {
    const days = Array.from({ length: 15 }, (_, index) => index + 1)
    const result = await runAndCountDays(days)
    expect(result.days).toBe(15)
    expect(result.covered).toBe(false)
  })
})
