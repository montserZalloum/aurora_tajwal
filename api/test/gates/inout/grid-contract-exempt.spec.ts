import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GridResponse } from '@tajwal/contracts'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { dayOf, postDeviceImport, seedAttendanceRuleLayer, seedInoutWorld } from '../../fixtures/inout/index.js'
import { createTestApp } from '../../support/app.js'
import { fixedPayExemptVerdicts } from '../../../src/operations/attendance/facts/fixed-pay-exempt.js'
import type { TestApp } from '../../support/app.js'

/**
 * `gates/inout/grid-contract-exempt.spec.ts` — WS-E's ADDITIVE grid read, pinned.
 *
 * ## Why this file exists
 * T-2, T-3 and T-10 all need to render «معفى من البصمة» on a fixed-pay exempt contract-day
 * (PD-673 R9, study §14/§20). The grid carried `segments`, `segment_count` and
 * `has_open_evidence`, but **nothing** that says the contract itself is exempt — so the field
 * was added additively to `GridCell` rather than inferred by any screen.
 *
 * ## The rule under test, and the three ways inference gets it wrong
 * §12.0's predicate is PER CONTRACT ON THE DATE. It is not derivable from anything else on the
 * cell, and each of these is a real screen a reader could have written:
 *
 *   - NOT from `segments`: the exempt carve-out deliberately never PAIRS a fixed-pay exempt
 *     man's stray punches, so an exempt day may carry segments and a non-exempt day may carry
 *     none. (The first case here is exactly that.)
 *   - NOT from `kind`: a work day and an exempt day are both `عمل` in the roster's vocabulary.
 *   - NOT from `hours`: a legacy totals-only exempt contract still has payable seconds.
 *
 * ## The sharp end
 * The predicate is per CONTRACT, not per PERSON. A man holding a `شهري` contract under the
 * exempt policy AND a `يوميات` contract that is not exempt must get `true` on one row and
 * `false` on the other — a rule implemented per person would grey out the wrong row, and a
 * rule implemented per department would grey out everything.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 12)

const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

describe('PD-673 R9 · GET /attendance/grid projects contract_exempt per contract-day (WS-E)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  async function grid(departmentId: string): Promise<GridResponse> {
    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/attendance/grid')
      .query({ department: departmentId, period: PERIOD })
    expect(response.status, response.text).toBe(200)
    return response.body as GridResponse
  }

  it('reads an exempt contract-day as true even when stray punches left segments on the cell', async () => {
    // A flagged person on a `شهري`/monthly contract — the only world that CAN pass §12.0's
    // three-clause predicate (flagged ∧ pay_rate_kind = monthly ∧ policy fixed on the date).
    const world = await seedInoutWorld({
      period: PERIOD, fingerprintExempt: true, attendanceType: 'شهري', payRateKind: 'monthly', n: 31,
    })
    // §12.0's policy is a PAYROLL rule, not an attendance one: `judge` reads
    // `exemptPolicyOnDate`, and seeding the attendance layer alone leaves the policy
    // `missing` on the date — so the verdict is false for a reason that has nothing to do
    // with the grid projection this file is pinning.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
    // A real IN→OUT pair on the exempt contract's day. §12.0's exempt carve-out is about
    // CONFLICTS and holds, not about deleting evidence, so the cell carries real segments —
    // which is the whole point: `contract_exempt` must be true DESPITE them, and a screen
    // that branched on `segments.length` would get this row exactly backwards.
    const { agent } = await app.asStaff()
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device file must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    // The grid nests CONTRACT rows under PERSON groups (`groups[].rows`), so a reader that
    // forgets the level sees `undefined` rather than an empty grid — hence `rowsOf`.
    const rowsOf = (b: GridResponse) => b.groups.flatMap((group) => group.rows)
    const body = await grid(world.departmentId)
    const cell = rowsOf(body)
      .flatMap((row) => row.cells)
      .find((candidate) => candidate.date === ENTRY_DATE && candidate.segments.length > 0)
    // The negative control first: if no cell carries segments, this test cannot distinguish
    // «true because exempt» from «true because I read segments», and it must say so loudly.
    expect(
      cell,
      'no cell on this grid carries segments, so the exempt flag is unobservable here — the ' +
        'witness needs a day with device evidence on an exempt contract',
    ).toBeDefined()
    const exemptRow = rowsOf(body).find((row) =>
      row.cells.some((candidate) => candidate.date === ENTRY_DATE && candidate.segments.length > 0),
    )
    const exemptCell = exemptRow!.cells.find(
      (candidate) => candidate.date === ENTRY_DATE && candidate.segments.length > 0,
    )!
    expect(
      exemptCell.contract_exempt,
      'the §12.0 predicate did not resolve true for a fingerprint-exempt person under the ' +
        'fixed_salary_no_premiums policy — T-2/T-3/T-10 would offer him a clock pair he cannot claim',
    ).toBe(true)
  })

  it('reads a non-exempt contract-day as false, so an ordinary day is never greyed out', async () => {
    const world = await seedInoutWorld({ period: PERIOD, n: 32 })
    // §12.0's policy is a PAYROLL rule, not an attendance one: `judge` reads
    // `exemptPolicyOnDate`, and seeding the attendance layer alone leaves the policy
    // `missing` on the date — so the verdict is false for a reason that has nothing to do
    // with the grid projection this file is pinning.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
    const body = await grid(world.departmentId)
    const cells = body.groups.flatMap((group) => group.rows).flatMap((row) => row.cells)
    expect(cells.length, 'the grid answered with no cells at all').toBeGreaterThan(0)
    for (const cell of cells) {
      expect(
        cell.contract_exempt,
        `a contract with no exemption resolved ${cell.contract_exempt} on ${cell.date} — ` +
          'false, not null: the grid is dense and the render path should never branch on presence',
      ).toBe(false)
    }
  })

  it('decides PER CONTRACT: one person holding a monthly and a daily contract gets two verdicts', async () => {
    const world = await seedInoutWorld({
      period: PERIOD, fingerprintExempt: true, attendanceType: 'شهري', payRateKind: 'monthly', n: 33,
    })
    // §12.0's policy is a PAYROLL rule, not an attendance one: `judge` reads
    // `exemptPolicyOnDate`, and seeding the attendance layer alone leaves the policy
    // `missing` on the date — a false verdict for a reason unrelated to this projection.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
    // A SECOND contract for the SAME person on a daily pay kind, which §12.0 leaves
    // attendance-based. A DIFFERENT `n` from the world's: `seedContractFixture` derives the
    // contract id from it, and reusing the world's `n` collides on `employment_contract_pkey`.
    const second = await seedContractFixture({
      n: 34,
      personId: world.personId,
      departmentId: world.departmentId,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })

    // Asserted against the BATCHED READER the grid calls, rather than through the grid itself:
    // a second contract with no roster cover of its own is not a row the department grid
    // renders, so asserting through the grid would silently test nothing. The predicate is the
    // thing under test, and this is the reader the grid projection depends on.
    const verdicts = await fixedPayExemptVerdicts(
      [world.contractId, second.id],
      ENTRY_DATE,
      ENTRY_DATE,
    )
    expect(
      verdicts.get(`${world.contractId}|${ENTRY_DATE}`)?.exempt,
      'the monthly contract under the exempt policy must resolve exempt',
    ).toBe(true)
    expect(
      verdicts.get(`${second.id}|${ENTRY_DATE}`)?.exempt,
      'a daily-pay second contract for the SAME person must NOT inherit the exemption — ' +
        '§12.0 is per contract on the date, not per person, and a per-person rule would grey ' +
        'out a real attendance worker\'s row on T-2/T-3/T-10',
    ).toBe(false)
  })
})
