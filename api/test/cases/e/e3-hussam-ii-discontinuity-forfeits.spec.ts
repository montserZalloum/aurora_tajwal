import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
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
 * Case E3 — `gate.md` §2.2 row `e3-hussam-ii-discontinuity-forfeits.spec.ts` (gate.md:32):
 *
 *   > broke off pre-Eid ⇒ allowance **0**, ratios 13.33
 *
 * Sources, line by line:
 *   · requirements.md:524 (case E3) — «Hussam II: broke off pre-Eid ⇒ allowance 0
 *     (ratios 13.33) | discontinuity forfeits | Maint».
 *   · spec.md:480-485 (§2.6) — `if attendance_type = monthly and attended before the PH
 *     block and ≥ 1 day after it … else 0 — discontinuity forfeits ALL`.
 *   · PRD §5.5.3, docs/PRD.md:1662-1669 — the same predicate.
 *   · FR-FRI-7, requirements.md:200 — «discontinuity around the block forfeits the whole
 *     allowance (Hussam II: 0 …)».
 *   · **PD-366** — the weighted completion ratio is the law and there is ONE
 *     `entitled_seconds`; the file's 13.33 h per-slot figure is its own scale
 *     (bucket (c)), never a per-week money column.
 *
 * THE PATTERN is E2's Maint «M» shape (21 pattern work days, 168 h PH-inclusive,
 * spec §6.5), with attendance stopping on 24 May. The six Eid days keep their default
 * zero-second records (`phZeroRecords`, the corpus grid's typed zero, INV-7).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** Subject-only fixture; the allowance and rest rows are the
 *   run's OUTCOME.
 * - **Golden not from the SUT.** 0 and 13.33 are requirements.md:524; the fixture makes
 *   the forbidden path reachable exactly as E2's negative control.
 * - **Negative control is reachable.** Attendance runs 4–24 May and stops before the
 *   25–30 block, so the post-block predicate is genuinely false; the PH days carry the
 *   fixture's typed zeros.
 * - **Pins sourced.** `requires_continuity = true` is the §2.6 / holiday_allowance
 *   default (holiday_allowance.ts:32); the 0 is requirements.md:524.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e3',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e3-hussam-ii',
}

/** The Maint «M» pattern's rest dates, as E2 (spec §6.5). */
const MAINT_REST_DATES = [
  '2026-05-01',
  '2026-05-02',
  '2026-05-03',
  '2026-05-08',
  '2026-05-09',
  '2026-05-10',
  '2026-05-15',
  '2026-05-16',
  '2026-05-17',
  '2026-05-22',
]

/** The non-PH work days up to 24 May: attendance stops before the block. */
const WORK_DAYS_TO_24 = [4, 5, 6, 7, 11, 12, 13, 14, 18, 19, 20, 21, 23, 24]

describe('E3 · Hussam II — discontinuity before the Eid block forfeits the whole allowance', () => {
  it('no attendance after 24 May ⇒ holiday_allowance 0; the missing week lowers the ratio', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        holiday_allowance: { source: 'roster_hours_of_day', denial_cutoff: 0, requires_continuity: true },
      },
    })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1000.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      restDates: MAINT_REST_DATES,
      publicHolidays: EID_2026_WITH_25TH,
      workedDays: WORK_DAYS_TO_24,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    // RED HERE: P5-T05 owes the run lifecycle.
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slipId = slips[0]?.id
    if (!slipId) throw new Error('E3: the run produced no payslip for the subject')
    const lines = await payslipLines(slipId)
    const allowance = lines.find((line) => line.line_type === 'holiday_allowance')
    expect(
      allowance?.quantity_seconds,
      'requirements.md:524 — a single line at 0, never an absent-therefore-passed line',
    ).toBe(0)

    const { rows: rest } = await ownerPool().query<{ gap_seconds: number; entitled_seconds: number }>(
      `SELECT gap_seconds, entitled_seconds FROM rest_entitlement WHERE payslip_id = $1`,
      [slipId],
    )
    expect(rest[0]?.gap_seconds, 'BR-6a — 248 − 168 = 80 h, unchanged by the discontinuity').toBe(
      80 * HOUR,
    )
    // requirements.md:524 — the missing week lowers the file's ratio to 13.33. Under PD-366
    // the stored quantity is the weighted `entitled_seconds`, strictly below the gap because
    // the week after the block was not worked; no per-week money column exists.
    expect(rest[0]?.entitled_seconds, 'PD-366 — the missing week lowers the weighted ratio').toBeLessThan(
      rest[0]?.gap_seconds ?? 0,
    )
  })
})
