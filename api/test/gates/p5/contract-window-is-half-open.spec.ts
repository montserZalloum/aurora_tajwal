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
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row `contract-window-is-half-open.spec.ts` — PD-436 / P5-FIX-22.
 *
 * `employment_contract.effective_to` is PD-39's `[from, to)`: the FIRST DAY THE CONTRACT
 * IS NOT LIVE. `0103_identity.sql:183` stores it that way
 * (`daterange(effective_from, effective_to, '[)')`), the rostering walk clips at
 * `effective_to - 1` (`0204:111`), `run/service.ts:124` and the leave services read
 * `effective_to > $date` — and `contract.service.ts:457/554` say it in words («ONE date
 * on both rows: effective_to is the first day NOT covered»). The run still read it
 * inclusively in five places; this file pins the two behavioural consequences PD-436
 * names:
 *
 *  (a) a contract with `effective_to = 2026-05-16` has 15 employed days in May
 *      (`rest_entitlement.employed_days`, 0505 carries it);
 *  (b) the classified 16th is not priced as a basic day — the basic line's quantity is
 *      the 15 employed days' seconds;
 *  (c) a second contract on the same person whose `effective_to` equals the period's
 *      FIRST day (`2026-05-01`) is not in the run (no payslip);
 *  (d) the SS assessment for May does not count that second contract
 *      (`ss/assessment.service.ts:172`'s `readLiveContracts`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** On HEAD the run reads `effective_to` inclusively:
 *   `employed_days` is 16, the second contract is in the run, and its daily attendance
 *   type reaches `ss_assessment.employment_types`.
 * - **Reaches the writer.** The contract (its dates) and the attendance records are the
 *   SUBJECT; `rest_entitlement`, `payslip_line`, `payslip` and `ss_assessment` are the
 *   run's OUTCOME.
 * - **Golden not from the SUT.** The arithmetic is hand-stated: 1–15 May = 15 live days ×
 *   8 h = 120 h of basic.
 * - **Negative control is reachable.** Without fix (c)/(d) the second contract yields a
 *   payslip and its `يوميات` type lands in `employment_types`.
 * - **Pins sourced.** PD-436 (DECISIONS.md); `0103_identity.sql:183`; `0204:111`;
 *   `spec.md:452`; `spec.md:241-246`.
 * - **Tenancy probe: N/A.** In-process run, no route.
 *
 * PD-147: each `it()` builds its world (tables truncate per TEST).
 */

const CTX: WriteContext = {
  actorId: 'p5-half-open',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-half-open-window',
}

describe('PD-436 · the payroll run reads employment_contract.effective_to as [from, to)', () => {
  it('effective_to 2026-05-16 is 15 employed days, the 16th is not basic, and a 2026-05-01 close is out', async () => {
    await seedPayrollRuleLayer()
    // The first contract is live 1–15 May (effective_to 2026-05-16 is the first day NOT
    // covered). Every day 1..16 has a record — the 16th included.
    const first = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [],
      contractFrom: '2026-01-01',
      contractTo: '2026-05-16',
      workedDays: Array.from({ length: 16 }, (_, i) => i + 1),
      // May 16 is outside the contract's effective [from, to) window. It remains in this
      // legacy pricing witness to prove payroll excludes it; the live acceptance path
      // correctly refuses work outside an effective contract, so seed its old acceptance.
      acceptOutOfRosterDays: [16],
      ssEnrolled: true,
      ssRegisteredWage: '600.0000',
      primary: true,
    })

    // A second contract on the SAME person and department, closed the first day of the
    // period: `effective_to = 2026-05-01` is exactly the period start, so it is NOT live
    // in May. A different job title keeps the no-same-post overlap constraint (0103:178)
    // satisfied.
    const second = await seedContractFixture({
      n: 2,
      personId: first.person.id,
      siteId: first.org.siteId,
      departmentId: first.department.id,
      jobTitleId: first.lookups.jobTitleIds[1],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '20.0000',
      effectiveFrom: '2026-04-01',
      effectiveTo: '2026-05-01',
    })

    const period = await seedAccountingPeriodFixture({
      departmentId: first.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    // (a) 15 employed days: 1–15 May inclusive.
    const { rows: rest } = await ownerPool().query<{ employed_days: number }>(
      `SELECT re.employed_days FROM rest_entitlement re
         JOIN payslip p ON p.id = re.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2`,
      [started.run_id, first.contract.id],
    )
    expect(rest[0]?.employed_days, 'effective_to is the first day NOT covered (PD-39/PD-436)').toBe(15)

    // (b) the basic line prices the 15 live days' seconds, not 16.
    const { rows: slipRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, first.contract.id],
    )
    const slipId = slipRows[0]?.id
    if (!slipId) throw new Error('contract-window: the run produced no payslip for the live contract')
    const lines = await payslipLines(slipId)
    const basic = lines.find((line) => line.line_type === 'basic')
    expect(Number(basic?.quantity_seconds), '15 live days × 8 h').toBe(15 * 8 * HOUR)

    // (b2) the 16th's hours are not priced through any OTHER channel either. Day 16 is
    // `roster_day_kind = 'unassigned'` (the contract is not live to compare it against a
    // roster), so `roster_comparison.ts`'s «roster = null, no standard day ⇒ restDay := A»
    // puts its 8 worked hours in `rest_day_seconds` — `readRollup` must drop a classified
    // day the contract is not employed on before it ever reaches a premium line.
    expect(
      lines.some((line) => line.line_type === 'rest_day_work'),
      'PD-436: a day past effective_to is never priced — not as basic, not as a rest_day_work premium',
    ).toBe(false)

    // (c) the contract closed AT the period start is not in the run.
    const { rows: secondSlips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, second.id],
    )
    expect(
      secondSlips,
      'effective_to = the period first day ⇒ the contract is not live in the run (PD-436)',
    ).toHaveLength(0)

    // (d) the SS assessment does not count the closed contract either —
    // `readLiveContracts` (assessment.service.ts:172) filters the person's live contracts.
    const { rows: assessment } = await ownerPool().query<{ employment_types: string[] }>(
      `SELECT employment_types FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
      [first.person.id, P5_PERIOD_MAY],
    )
    expect(
      assessment[0]?.employment_types,
      'the 2026-05-01 close is not a May contract (ss/assessment.service.ts:172)',
    ).toEqual(['شهري'])
  })
})
