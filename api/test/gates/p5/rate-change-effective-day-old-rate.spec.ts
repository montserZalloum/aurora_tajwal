import { describe, expect, it } from 'vitest'
import type { EvaluatedLine } from '../../../src/money/payroll/index.js'
import { createRateChangeSplitter } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceMonthFixture } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY } from '../../fixtures/p5/index.js'

/**
 * `gates/p5/rate-change-effective-day-old-rate.spec.ts` — `gate.md:100` (§2.3):
 *
 *   > `allowance-proration.spec.ts` … · `settlement-components-typed.spec.ts` ·
 *   > **`rate-change-effective-day-old-rate.spec.ts`** | DD-14 shipped pair; **DD-9**
 *
 * `docs/PRD.md:1818` (§5.5.7): «**Mid-cycle rate/title change (`FR-PAY-11`):** hours before
 * the effective date at the old rate, after at the new. Today this is done with twin rows
 * carrying a `"1"` name suffix; in both dated corpus cases **the effective day itself was
 * paid at the OLD rate**». `requirements.md:233` (FR-PAY-11) records the same convention.
 * `docs/phases/DECISIONS.md:19` (DD-9) makes it the shipped default: «effective day at the
 * **old** rate». `spec.md:571`: «the run splits the contract-period at the effective date …
 * **the effective day itself at the OLD rate** … No twin rows with a `"1"` suffix — the
 * contract's effective-dated rate history is the source».
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createRateChangeSplitter()` throws
 *   `owedBy('RateChangeSplitter', 'P5-T09')`.
 * - **Reaches the writer.** The two effective-dated contracts and the month's records are the
 *   SUBJECT; the split lines are the splitter's output.
 * - **Golden not from the SUT.** 500 → 560 and the 2026-05-16 effective date come from the
 *   case; the «effective day at the old rate» convention is PRD.md:1818 / DD-9.
 * - **Negative control is reachable.** Day 16 is a WORKED day on the new contract, so the old
 *   rate on it is a positive choice, not the absence of a new rate.
 * - **Pins sourced.** gate.md:100; PRD.md:1818; requirements.md:233; DD-9; spec.md:571.
 * - **Tenancy probe: N/A.** In-process splitter, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-rate-change',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-rate-change',
}

function segments(lines: readonly EvaluatedLine[]): EvaluatedLine[] {
  return lines.filter((line) => line.lineType === 'basic')
}

describe('gate p5 · rate-change-effective-day-old-rate: split at 2026-05-16, the day itself at the OLD rate (DD-9)', () => {
  it('the contract-period splits into two basic segments and there is no twin row', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'تغيير سعر' })

    // The old rate, live until the day before the change.
    const oldContract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-05-15',
    })
    // The new rate, effective 2026-05-16.
    const newContract = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '560.0000',
      effectiveFrom: '2026-05-16',
      supersedesContractId: oldContract.id,
    })
    await seedRosterCoverFixture({ contractIds: [oldContract.id, newContract.id], period: P5_PERIOD_MAY, hours: 8 })
    // Every working day, including the effective day itself.
    await seedAttendanceMonthFixture({
      contractIds: [oldContract.id],
      period: P5_PERIOD_MAY,
      secondsPerDay: 8 * 3600,
      days: Array.from({ length: 15 }, (_, index) => index + 1),
    })
    await seedAttendanceMonthFixture({
      contractIds: [newContract.id],
      period: P5_PERIOD_MAY,
      secondsPerDay: 8 * 3600,
      days: Array.from({ length: 16 }, (_, index) => index + 16),
    })

    // RED HERE: `RateChangeSplitter is not implemented yet — P5-T09` owes it.
    const lines = await createRateChangeSplitter().split(
      { employmentContractId: newContract.id, personId: person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const basic = segments(lines)
    // Two rate segments: before the change, and after it.
    expect(basic.length, 'one split, not two twin rows').toBe(2)

    // Day 16 — the effective day — is priced at the OLD rate (DD-9).
    const oldRateLines = basic.filter((line) => line.unitRate === '500.0000')
    expect(oldRateLines.length, 'a segment carries the old rate').toBe(1)
    // DD-9's CONTENT (orchestrator kill pass, P5-T09 review): the effective day itself —
    // 16 May, the successor's effective_from, attended on the NEW contract — is priced at the
    // OLD rate. Old segment = 1–16 May = 16 days × 8 h; new segment = 17–31 May = 15 days × 8 h.
    // A splitter that put the effective day on the new rate (15 / 16 days) passed the two
    // assertions above unchanged; these two are what make it red.
    expect(oldRateLines[0]?.quantitySeconds, 'old segment 1–16 May at 500').toBe(16 * 8 * 3600)
    const newRateLines = basic.filter((line) => line.unitRate === '560.0000')
    expect(newRateLines[0]?.quantitySeconds, 'new segment 17–31 May at 560').toBe(15 * 8 * 3600)
    // No line carries a "1"-suffixed twin reference: the contract history is the source.
    expect(
      lines.some((line) => (line.ruleId ?? '').includes('1-') || (line.ruleId ?? '').endsWith('"1"')),
      'no twin row with a "1" suffix (spec §2.13)',
    ).toBe(false)
  })
})
