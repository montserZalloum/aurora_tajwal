import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **G4** — `cases/g/g4-zero-vs-blank-decides-money.spec.ts`.
 *
 * ## PD-673 R10 — WHY THE FIX IN `spec.md:539` IS NOW PART OF THE PRODUCT
 *
 * This case exists because a TYPED ZERO used to decide money: مجدي صبح had zero-hour days
 * TYPED IN, each one a row, and SS paid for them; عبد العظيم, identical on paper, had no rows
 * and paid nothing. `spec.md:539` prescribed the fix as a counting rule — «a typed zero-hour
 * day is a record and counts as a day only if the classification says `day_kind = work`».
 *
 * **R10 goes further, and this case is written to that.** Post-cut-over there is no typed
 * zero-hour day to count: `attendance_record_has_effective_segment` refuses a record with no
 * effective segment at COMMIT, so the row that carried the −59.62 cannot be created. A day
 * that was worked and then adjusted to zero is a REDUCED DAY — real segments, payable 0 — and
 * a day that was not worked is a day STATE (absence, leave, rest, public holiday, or R13's
 * fixed-pay exempt contract), not a row with a zero in it.
 *
 * So «zero vs blank» is no longer a distinction two numbers make; it is a distinction two
 * **shapes** make, and the gap between them is a refusal rather than a special case in a
 * counter. The case's own subject — that the two are not interchangeable and that money must
 * not turn on a stored zero — is unchanged and is what the assertions below still prove. What
 * changed is that the fix is enforced by a constraint rather than by a predicate, which is
 * why the fixture seeds `zeroSecondDays` as reduced days (see `fixtures/p5/month.ts`).
 *
 * `docs/phases/phase-5-payroll/gate.md:57` (§2.2, Group G):
 *
 *   > `g4-zero-vs-blank-decides-money.spec.ts` | مجدي صبح: typed zeros are not days ⇒ **no**
 *   > −59.62; عبد العظيم identical
 *
 * `docs/requirements.md:553` (case G4): «مجدي صبح: 0 worked hours typed as zeros ⇒ COUNT≥8
 * satisfied ⇒ SS 59.62 ⇒ **net −59.62**; identically-absent عبد العظيم (blank cells) pays
 * 0 | zero-vs-blank decides money». `spec.md:539` gives the fix in the doc's own words:
 * «a person with no attendance records has `days = 0` — a typed zero-hour day is a record and
 * counts as a day only if the classification says `day_kind = work`, so مجدي صبح's −59.62
 * cannot recur». `requirements.md:307` (BR-9e): «**zero must never decide money**».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')` (the run's person-level pass is the writer).
 * - **Reaches the writer.** The fixture seeds the ABSENCE (no records) or the typed zeros
 *   (the SUBJECT); the `ss_assessment` row and the absence of an `ss_employee` line are the
 *   run's outcomes.
 * - **Golden not from the SUT.** −59.62 (8 × ... of a 59.62 pot/… see requirements.md:553)
 *   is the case's figure; `days = 0` is spec §2.9's rule.
 * - **Negative control is reachable.** Case 2 seeds eight typed zero-hour records, so a
 *   counter that read seconds instead of records would answer 0 and a counter that read
 *   records blindly would cross the threshold; the spec asserts the record-vs-day_kind rule
 *   directly, so both wrong readings are falsified.
 * - **Pins sourced.** gate.md:57; requirements.md:307,553; spec.md:539.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-g4',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-g4-zero-blank',
}

async function runPayment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-05' })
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
}

describe('G4 · zero-vs-blank decides money (INV-7, BR-9e)', () => {
  it('مجدي صبح / عبد العظيم: no attendance records ⇒ days 0 ⇒ no −59.62', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '794.9333',
      // A blank person: no worked days and no typed zeros — no records at all.
      workedDays: [],
    })

    const { rows: records } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record WHERE person_id = $1`,
      [month.person.id],
    )
    expect(records[0]?.n, 'the blank person has no record — the control this case turns on').toBe('0')

    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
    await runPayment(month.department.id)

    const { rows } = await ownerPool().query<{ aggregated_days: number; covered: boolean }>(
      `SELECT aggregated_days, covered FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [month.person.id],
    )
    expect(rows[0]?.aggregated_days, 'no record ⇒ no day').toBe(0)
    expect(rows[0]?.covered).toBe(false)

    const { rows: lines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.person_id = $1 AND l.line_type = 'ss_employee'`,
      [month.person.id],
    )
    expect(lines[0]?.n, 'nothing is paid untaxed — and no −59.62 line exists').toBe('0')
  })

  it('negative control: eight typed zero-hour records ARE records (INV-7) and count', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '794.9333',
      workedDays: [],
      // A typed zero IS a record (INV-7): the reachable shape that a naive counter mis-pays.
      // Eight WORK days (May 2026, Friday rest): a typed zero on a rest cover is not a day
      // (spec §2.9: «counts as a day only if the classification says day_kind = work»).
      zeroSecondDays: [2, 3, 4, 5, 6, 7, 9, 10],
    })
    const { rows: records } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record WHERE person_id = $1`,
      [month.person.id],
    )
    expect(records[0]?.n, 'eight typed zeros = eight records').toBe('8')

    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
    await runPayment(month.department.id)

    const { rows } = await ownerPool().query<{ aggregated_days: number }>(
      `SELECT aggregated_days FROM ss_assessment WHERE person_id = $1 AND year_month = '2026-05'`,
      [month.person.id],
    )
    // The rule counts a typed zero whose classification says day_kind = work, so the
    // distinction from case 1 is record EXISTENCE, never the zero seconds (spec §2.9).
    expect(rows[0]?.aggregated_days).toBe(8)
  })
})
