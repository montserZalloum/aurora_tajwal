import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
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
 * Case E12 — `gate.md` §2.2 row `e12-gas-no-eid-lump-rule-conformant.spec.ts` (gate.md:41):
 *
 *   > a site with zero monthly staff produces no allowance and no warning
 *
 * Sources, line by line:
 *   · requirements.md:533 (case E12) — «GAS: no Eid lump at all — **rule-conformant** (site
 *     has zero monthly staff) | resolved internally; lump is monthly-only | GAS; adjudication».
 *   · spec.md:450 (§2.5) — rest/allowance scope: «attendance_type = monthly ONLY (BR-6,
 *     BR-23: shifts, daily, lump-sum receive none — 4× live)»; spec.md:480-482 (§2.6) —
 *     `if attendance_type = monthly … else 0`.
 *   · BR-6, requirements.md:297 — «paid weekly rest is a monthly-staff-only entitlement
 *     (confirmed 4× live: shifts / daily / lump-sum receive none)».
 *   · PRD:1655 — «Entitlement scope (`BR-6`, `BR-23`): monthly staff only».
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The two non-monthly contracts and their attendance are the
 *   SUBJECT; the absence of a line and the absence of a queue item are the run's OUTCOME.
 * - **Golden not from the SUT.** The scope is requirements.md:533 / BR-6; the absence of a
 *   warning is the same row («no warning/queue item»).
 * - **Negative control is reachable.** The same pattern with the Eid block and attendance
 *   gives a monthly contract a non-zero allowance (E2), so a run that pays everyone would
 *   fail here while passing E2.
 * - **Pins sourced.** The PH block is EID_2026_WITH_25TH (fixtures/p5/index.ts:74) and
 *   month-only scope is spec.md:450.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e12',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e12-gas',
}

async function noAllowanceFor(attendanceType: 'شفتات' | 'يوميات', payRateKind: 'monthly' | 'daily', hoursPerDay: number, payRate: string): Promise<void> {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType,
    payRateKind,
    payRate,
    hoursPerDay,
    restWeekdays: [],
    publicHolidays: EID_2026_WITH_25TH,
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
  if (!slipId) throw new Error(`E12: the run produced no payslip for the ${attendanceType} subject`)
  const lines = await payslipLines(slipId)
  expect(
    lines.find((line) => line.line_type === 'holiday_allowance'),
    `requirements.md:533 — ${attendanceType} receives no holiday allowance`,
  ).toBeUndefined()
  expect(
    lines.find((line) => line.line_type === 'rest_entitlement'),
    `BR-6 — ${attendanceType} receives no rest entitlement either`,
  ).toBeUndefined()

  const { rows: queue } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM review_queue_item WHERE subject_ref ->> 'person_id' = $1`,
    [month.person.id],
  )
  expect(queue[0]?.n, 'requirements.md:533 — rule-conformant, so no warning or queue item').toBe('0')
}

describe('E12 · GAS has zero monthly staff — no Eid lump, and no warning', () => {
  it('a shifts contract receives no holiday_allowance and raises nothing', async () => {
    await noAllowanceFor('شفتات', 'monthly', 12, '2400.0000')
  })

  it('a daily-wage contract receives no holiday_allowance and raises nothing', async () => {
    await noAllowanceFor('يوميات', 'daily', 8, '14.0000')
  })
})

/** The queue subject column is `subject_ref` (api/db/migrations/0302_review_queue.sql:59). */
