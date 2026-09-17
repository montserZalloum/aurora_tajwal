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
 * Case E11 — `gate.md` §2.2 row `e11-cementra-denial-cutoff-3.spec.ts` (gate.md:40):
 *
 *   > 1–2 attended days ⇒ whole allowance denied; 3 ⇒ paid; default 0 elsewhere
 *
 * Sources, line by line:
 *   · requirements.md:532 (case E11) — «Cementra denied the whole 48h lump at 1–2 attended
 *     days (no proration) | unwritten denial cutoff (س52) | Cementra 5».
 *   · BR-22, requirements.md:328 — «The unwritten denial cutoff becomes a
 *     **minimum-attended-days** threshold, default 0 …; Cementra's site profile sets it to 3
 *     to reproduce its observed practice of denying the whole 48h at 1–2 attended days».
 *   · spec.md:482 (§2.6) — `attended_days_in_window ≥ denial_cutoff`; the parameter
 *     `denial_cutoff` defaults 0 (holiday_allowance.ts:29-30); PRD:1696 repeats E11.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The pattern, the PH block and which PH days were worked are the
 *   SUBJECT; `holiday_allowance` is the run's OUTCOME.
 * - **Golden not from the SUT.** The cutoff and its two profiles are requirements.md:328 /
 *   spec.md:482 (Cementra 3; everyone else 0).
 * - **Negative control is reachable.** All three runs satisfy continuity (there is
 *   attendance before the block and after it); only the attended-days count inside the block
 *   differs, so the cutoff is the single variable.
 * - **Pins sourced.** `denial_cutoff` — holiday_allowance.ts:29-30; Cementra 3 —
 *   requirements.md:328.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-e11',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-e11-denial-cutoff',
}

/**
 * Attendance outside the PH block. `attended_days_in_window` (spec §2.6, BR-22) counts the
 * period's attended NON-PH days — the T07 calculator's reading, ruled with it (P5-T07 review):
 * E11's «1–2 attended days ⇒ the whole allowance denied» is a count of the month's attended
 * days, and the PH days themselves never count (an unworked PH is the allowance's subject,
 * a worked one is holiday_work). One day before the block and one after keep continuity
 * (BR-8) while staying under the cutoff.
 */
const TWO_ATTENDED = [22, 31]
const THREE_ATTENDED = [21, 22, 31]

async function runWith(parameters: Record<string, unknown>, workedDays: number[]): Promise<number | undefined> {
  await seedPayrollRuleLayer({ parameters: { holiday_allowance: parameters } })
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    restWeekdays: [5],
    publicHolidays: EID_2026_WITH_25TH,
    workedDays,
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
  return Number(lines.find((line) => line.line_type === 'holiday_allowance')?.quantity_seconds ?? 0)
}

describe('E11 · the denial cutoff, by site profile', () => {
  it('Cementra denial_cutoff = 3, two attended days in the window ⇒ allowance 0', async () => {
    const allowance = await runWith(
      { source: 'roster_hours_of_day', denial_cutoff: 3, requires_continuity: true },
      TWO_ATTENDED,
    )
    expect(allowance, 'requirements.md:532/328 — the whole allowance is denied at 2 days').toBe(0)
  })

  it('Cementra denial_cutoff = 3, three attended days in the window ⇒ allowance paid', async () => {
    const allowance = await runWith(
      { source: 'roster_hours_of_day', denial_cutoff: 3, requires_continuity: true },
      THREE_ATTENDED,
    )
    expect(allowance, 'requirements.md:532/328 — 3 attended days meet the cutoff').toBeGreaterThan(0)
  })

  it('the system default denial_cutoff = 0 pays at one attended day', async () => {
    const allowance = await runWith(
      { source: 'roster_hours_of_day', denial_cutoff: 0, requires_continuity: true },
      TWO_ATTENDED,
    )
    expect(allowance, 'requirements.md:328 — default 0, the confirmed continuity rule alone governs').toBe(
      // May 2026 on a Friday-rest pattern: the block 25–30 has five pattern days (25–28 and
      // 30; 29 is a rest Friday — PD-66), all UNWORKED (the fixture's typed-zero records),
      // at 8 h each. A worked PH day would earn holiday_work hours, not the allowance (E2).
      5 * 8 * HOUR,
    )
  })
})
