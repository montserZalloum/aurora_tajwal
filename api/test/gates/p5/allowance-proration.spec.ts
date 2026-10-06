import { describe, expect, it } from 'vitest'
import { Dec, truncate } from '@tajwal/contracts'
import type { EvaluatedLine } from '../../../src/money/payroll/index.js'
import { createAllowanceCalculator } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'

/**
 * `gates/p5/allowance-proration.spec.ts` — `gate.md:100` (§2.3):
 *
 *   > `allowance-proration.spec.ts` (with the `144` case `xfail` pending DD-14) ·
 *   > `personal-allowance-never-prorated.spec.ts` · … | DD-14 shipped pair; DD-9
 *
 * `docs/PRD.md:1736-1741` (§5.5.5) is the whole case in four lines:
 *
 *   ```
 *   general_allowance = amount × (days_with_basic>0 ÷ pattern_days)   # live cell = 144.00 exactly
 *                                                                    # ⚠ 150 ÷ 26 × 25 = 144.23, NOT 144.
 *                                                                    # 144 fits 150 ÷ 25 × 24 exactly, so the
 *                                                                    # denominator is NOT evidenced by this cell.
 *                                                                    # DD-14: confirm (denominator, numerator) at
 *                                                                    # configuration; ships as pattern_days.
 *   ```
 *
 * `spec.md:510` states the shipped pair and the xfail: «the live cell is `144.00` where
 * `150 ÷ 26 × 25 = 144.23` and `150 ÷ 25 × 24 = 144`; ships `(pattern_days, worked_days)`,
 * tagged `unconfirmed`; the case test asserting `144` is `xfail` until the owner confirms the
 * pair». `docs/phases/DECISIONS.md:24` (DD-14) is the decision. `requirements.md:221`
 * (FR-PAY-1) is the live example: «150÷26×25=144».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAllowanceCalculator()` throws
 *   `owedBy('AllowanceCalculator', 'P5-T09')`.
 * - **Reaches the writer.** The month's pattern and the attendance are the SUBJECT; the
 *   `allowance_general` line is the calculator's output.
 * - **Golden not from the SUT.** 144.23 is PRD §5.5.5's own arithmetic; 150 ÷ 26 × 25 is
 *   requirements.md:221.
 * - **Negative control is reachable.** The shipped case uses worked_days 25 (not 24), so the
 *   corpus's 144 pair and the shipped pair are distinguishable; the xfail case asserts the
 *   corpus number and is expected to fail until DD-14 flips the pair.
 * - **Pins sourced.** gate.md:100; PRD.md:1736-1741; requirements.md:221; spec.md:507-510;
 *   DD-14.
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 *
 * ## PD-371 (landed 0513)
 * The allowance AMOUNT now lives on `contract_allowance` — one effective-dated row per
 * (contract, allowance_type), with `scope` selecting the §2.8 formula
 * (`api/db/migrations/0513_contract_allowance_and_ss_enrolment.sql`). The spec seeds it with
 * `seedContractAllowanceFixture({ scope: 'general', amount: '150.0000' })`; the priced
 * `allowance_general` line is T09's outcome.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-allowance',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-allowance',
}

const AMOUNT_150 = '150.0000'

function generalLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'allowance_general')
  if (!line) throw new Error(`no allowance_general line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

async function mayMonth(workedDays: readonly number[]) {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    // Default rest day = Friday ⇒ 26 pattern days in May 2026.
    workedDays,
    classify: false,
  })
  // The AMOUNT the formula multiplies (0513, PD-371) — the SUBJECT of the priced line.
  await seedContractAllowanceFixture({
    contractId: month.contract.id,
    allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
    scope: 'general',
    amount: AMOUNT_150,
  })
  return month
}

describe('gate p5 · allowance-proration: 150 over 26 pattern days × 25 worked = 144.23 (DD-14)', () => {
  it('the shipped pair (pattern_days, worked_days) yields 150 × 25/26 = 144.2307', async () => {
    // 25 scheduled work dates. Excluding Fridays keeps the intended numerator at 25
    // basic days; Friday attendance belongs to the rest-day bucket and is excluded below.
    const month = await mayMonth([2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30])

    // RED HERE: `AllowanceCalculator is not implemented yet — P5-T09 owes it`.
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: month.contract.id, personId: month.person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const line = generalLine(lines)
    // 150.0000 × 25 ÷ 26 = 144.230769… ⇒ 144.2307 at the line's 4 dp; 144.23 at 2 dp.
    expect(truncate(new Dec(line.exactAmount), 4).toString()).toBe('144.2307')
    expect(truncate(new Dec(line.exactAmount), 2).toString()).toBe('144.23')
    expect(AMOUNT_150, 'the prorated amount is the contract’s 150.00').toBe('150.0000')
  })

  // P5-FIX-08 (b), spec.md:503 «days_with_basic > 0»: a WORKED REST DAY carries its seconds in
  // the rest bucket (basic 0) and is not a worked day of the ratio — maint's BA is
  // basic_days ÷ pattern_days (15/21 against the engine's 16/21, T27-C2). The support's
  // header had read «a worked Friday counts — presence, not bucket»; the file says otherwise.
  it('a worked Friday (rest day, basic 0) does not count: 21 pattern days + 1 May ⇒ 150 × 21/26 = 121.1538', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      // 1 May 2026 is a Friday (the default rest day) and is WORKED; 2–25 May minus the
      // Fridays 8, 15, 22 are 21 pattern work days.
      workedDays: [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25],
      classify: true,
    })
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
      scope: 'general',
      amount: AMOUNT_150,
    })
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: month.contract.id, personId: month.person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const line = generalLine(lines)
    // 21 basic days of 26 pattern days: the worked Friday is a rest_day_work premium, not a
    // pattern day worked. A presence count (22/26 = 126.9230) fails here.
    expect(truncate(new Dec(line.exactAmount), 4).toString()).toBe('121.1538')
  })

  // DD-14 xfail: the corpus cell is 144.00, which fits 150 ÷ 25 × 24 — a denominator pair
  // the shipped configuration deliberately does NOT use until the owner confirms it.
  it.fails('DD-14 xfail: the corpus cell 144.00 (150 ÷ 25 × 24) is not reproduced yet', async () => {
    const month = await mayMonth(Array.from({ length: 24 }, (_, index) => index + 1))
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: month.contract.id, personId: month.person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    // The corpus value, pending DD-14: 150 ÷ 25 × 24 = 144.0000.
    const line = generalLine(lines)
    expect(truncate(new Dec(line.exactAmount), 4).toString()).toBe('144.0000')
  })
})
