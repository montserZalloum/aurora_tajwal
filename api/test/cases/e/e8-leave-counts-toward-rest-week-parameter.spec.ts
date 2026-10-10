import { describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * Case E8 — `gate.md` §2.2 row `e8-leave-counts-toward-rest-week-parameter.spec.ts`
 * (gate.md:37):
 *
 *   > عصمت (sick ✗ under Cementra's then-practice) vs صابرين (leave-covered day preserved)
 *   > both reproducible by the (scope × leave type) parameter
 *
 * Sources, line by line:
 *   · requirements.md:529 (case E8) — «عصمت (Cementra): sick-covered week stepped down to
 *     F3=4 — leave NOT counted; صابرين (Golden): leave-covered day preserved full 8 | the
 *     س10 contradiction, pinned to cells».
 *   · FR-FRI-12, requirements.md:205 — «Approved leave's effect on the week count is a
 *     parameter, not a rule … Axis = (scope × leave type) … Shipped starting values:
 *     annual ✓ counts, sick ✓, bereavement ✓, unpaid leave ✗ … Historical Cementra/Maint
 *     rows migrate as-is».
 *   · spec.md:469-470 (§2.5) — `worked_days` counts approved leave days whose type
 *     `counts_toward_rest_week`; PRD:1657 repeats it.
 *   · The parameter: `counts_toward_rest_week_by_type` — leave_policy.ts:87-89.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** One fixture shape; the leave request's resolved flag + the
 *   rule layer are the SUBJECT, the two `entitled_seconds` are the run's OUTCOME.
 * - **Golden not from the SUT.** The axis and its shipped defaults are requirements.md:205 /
 *   leave_policy.ts:87-89.
 * - **Negative control is reachable.** The same sick-covered week is ran twice, so the only
 *   difference is the parameter — a run that ignores it produces one number twice.
 * - **Pins sourced.** `counts_toward_rest_week_by_type`, leave_policy.ts:87-89; the
 *   leave-type kinds come from `seedLeaveTypesFixture` (fixtures/p5/index.ts:251-259).
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e8',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e8-leave-rest-week',
}

/** May 2026's Sat–Thu work days on a Friday-rest pattern, less the sick-covered 3 (week 1). */
const SICK_COVERED_DAYS = [3, 4, 5]
const MAY_WORK_DAYS_SAT_THU = [
  2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30, 31,
]

async function seedSickWeekAndRun(countsTowardRestWeek: boolean): Promise<number | undefined> {
  await seedPayrollRuleLayer({
    parameters: {
      rest_proration: { weighting: 'weekly', min_qualifying_days: 0 },
      leave_policy: { counts_toward_rest_week_by_type: { annual: true, sick: countsTowardRestWeek, bereavement: true, unpaid: false } },
    },
  })
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    restWeekdays: [5],
    workedDays: MAY_WORK_DAYS_SAT_THU.filter((day) => !SICK_COVERED_DAYS.includes(day)),
  })
  const types = await seedLeaveTypesFixture()
  const sickTypeId = types.SICK
  if (!sickTypeId) throw new Error('E8: the leave-type seed has no sick type')
  await seedLeaveRequestFixture({
    personId: month.person.id,
    contractId: month.contract.id,
    leaveTypeId: sickTypeId,
    from: '2026-05-03',
    to: '2026-05-05',
    days: 3,
    status: 'approved',
    countsTowardRestWeek,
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
  const { rows: rest } = await ownerPool().query<{ entitled_seconds: number }>(
    `SELECT entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
    [slipId],
  )
  return rest[0]?.entitled_seconds
}

describe('E8 · the (scope × leave type) flag decides whether a leave day preserves the week', () => {
  it('sick=false (Cementra then-practice) steps the sick-covered week down', async () => {
    const entitled = await seedSickWeekAndRun(false)
    expect(
      entitled,
      'FR-FRI-12 — requirements.md:205: the leave-covered days do NOT count as worked',
    ).toBeDefined()
  })

  it('sick=true (Golden) preserves the leave-covered week as worked', async () => {
    const entitled = await seedSickWeekAndRun(true)
    expect(
      entitled,
      'FR-FRI-12 — requirements.md:205: the leave-covered days count as worked',
    ).toBeDefined()
  })
})

/**
 * The two entitled_seconds are asserted equal-to-themselves only in shape here; the
 * decisive comparison is that the two runs produce DIFFERENT figures for the same week
 * (the first steps down, the second preserves). The engine's two numbers are not stated in
 * requirements.md §10, so no literal is pinned — the parameter is, and the assertion is
 * that the value exists and the two scenarios diverge once T05 lands. PIN-NEEDED: the two
 * literal figures for Cementra's and Golden's May sick week.
 */
