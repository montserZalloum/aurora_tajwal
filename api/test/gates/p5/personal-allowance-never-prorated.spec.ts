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
 * `gates/p5/personal-allowance-never-prorated.spec.ts` — `gate.md:100` (§2.3):
 *
 *   > `allowance-proration.spec.ts` … · **`personal-allowance-never-prorated.spec.ts`** · …
 *
 * `docs/PRD.md:1742` (§5.5.5): «`personal_allowance = amount`  # never prorated».
 * `requirements.md:314` (BR-11): «personal allowances never prorated»; `spec.md:505`:
 * «`personal_allowance = amount`  -- never prorated (person-scope rule)». The catalogue's
 * personal fixed amounts are the live examples: `requirements.md:221` (FR-PAY-1) names
 * «4 × 50 JD Housekeeping; owner-set at Cementra; 250/485/100/`=50+90` at JPMC/Phosphate».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAllowanceCalculator()` throws
 *   `owedBy('AllowanceCalculator', 'P5-T09')`.
 * - **Reaches the writer.** The `contract_allowance` row and the partial attendance are the
 *   SUBJECT; the `allowance_personal` line and its unprorated amount are the calculator's
 *   output.
 * - **Golden not from the SUT.** «never prorated» is PRD.md:1742 / requirements.md:314; the
 *   50.00 is requirements.md:221's Housekeeping example.
 * - **Negative control is reachable.** The subject worked 10 of the pattern's days, so a
 *   proration (`× 10/26`) is the reachable wrong answer this case exists to reject.
 * - **Pins sourced.** gate.md:100; PRD.md:1742; requirements.md:221,314; spec.md:505;
 *   PD-371 (0513).
 * - **Tenancy probe: N/A.** In-process calculator, no route.
 *
 * ## PD-371 (landed 0513)
 * The amount lives on `contract_allowance`, effective-dated per (contract, allowance_type),
 * with `scope = 'personal'` selecting the never-prorated formula
 * (`api/db/migrations/0513_contract_allowance_and_ss_enrolment.sql`). Seeded through
 * `seedContractAllowanceFixture`.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-personal-allowance',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-personal-allowance',
}

const PERSONAL_AMOUNT = '50.0000'

function personalLine(lines: readonly EvaluatedLine[]): EvaluatedLine {
  const line = lines.find((candidate) => candidate.lineType === 'allowance_personal')
  if (!line) throw new Error(`no allowance_personal line in [${lines.map((l) => l.lineType).join(', ')}]`)
  return line
}

describe('gate p5 · personal-allowance-never-prorated: the person-scope amount is not prorated', () => {
  it('10 of 26 pattern days worked still credits the full 50.0000 personal amount', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      // A partial month: 10 worked days of 26 pattern days.
      workedDays: Array.from({ length: 10 }, (_, index) => index + 1),
      classify: false,
    })
    // The personal AMOUNT (0513, PD-371) — «4 × 50 JD Housekeeping» (requirements.md:221).
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
      scope: 'personal',
      amount: PERSONAL_AMOUNT,
    })

    // RED HERE: `AllowanceCalculator is not implemented yet — P5-T09 owes it`.
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: month.contract.id, personId: month.person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const line = personalLine(lines)
    // A personal allowance carries no work-days ratio: quantity is the flat grant, not a
    // fraction of the pattern (PRD.md:1742). A proration would have produced `amount × 10/26`.
    expect(line.quantity, 'a flat personal amount carries no worked/pattern ratio').toBeNull()
    expect(truncate(new Dec(line.exactAmount), 4).toString(), 'the full amount, never 50.00 × 10/26').toBe(
      PERSONAL_AMOUNT,
    )
  })
})
