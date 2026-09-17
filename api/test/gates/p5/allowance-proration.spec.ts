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
    const month = await mayMonth(Array.from({ length: 25 }, (_, index) => index + 1))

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
