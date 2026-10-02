import { beforeEach, describe, expect, it } from 'vitest'
import type { GridCell } from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createGridService } from '../../../src/operations/attendance/index.js'
import { P5_PERIOD_MAY, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { dayOf, seedAttendanceRuleLayer, seedInoutWorld } from '../../fixtures/inout/index.js'

/**
 * `GridCell.contract_exempt` — PD-673 R9 / study §12.1 and §14: the T-1 read says which
 * contract-days are exempt from device/fingerprint attendance, so the cell can render
 * «معفى من البصمة» with nothing to fill.
 *
 * ## What is under test
 * ONE thing: that the cell carries the answer of the ONE dated, per-contract predicate,
 * `isFixedPayExempt(contract, date)` (`src/operations/attendance/facts/fixed-pay-exempt.ts`).
 * The predicate's own clauses are proven in `gates/inout/exempt.spec.ts` and its data-quality
 * reporting in `exempt-payroll-correctness.spec.ts`; what can silently go wrong HERE is the
 * read — a grid that answered from the undated `person.fingerprint_exempt` flag, or from the
 * absence of hours, would render a correct-looking exemption on rows that must be
 * attendance-based. §12.0 is explicit that in dev 16 people carry that flag while their
 * resolved policy still pays from classified attendance, five of them on `يوميات` contracts.
 *
 * ## Why the tests are per-CONFIGURATION and not per-person
 * `§12.0`'s predicate is dated AND per contract, and a person may hold a monthly and a daily
 * engagement at once — so «is this man exempt?» has no single answer, and the field sits on a
 * CONTRACT row's cell for that reason (`grid.ts`, the field's own comment). The three cases
 * below are therefore three different worlds under ONE rule layer, so the only variable is
 * the configuration the predicate branches on.
 *
 * ## What a `true` cell is NOT allowed to look like
 * R9: «no segment, record or `times_unknown` is created to compensate for a missing punch».
 * The exempt arm therefore asserts the flag arrives on a day that is otherwise EMPTY — a cell
 * that could only be true because something was written to it would be a different product.
 */

const PERIOD = P5_PERIOD_MAY
const EXEMPT_DAY = dayOf(PERIOD, 12)

/** The policy that makes a flagged monthly contract exempt — §12.0's third clause. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

/**
 * A staff scope over the world's own legal entity. `seedInoutWorld({ n })` seeds
 * `seedOrgFixture({ n })` internally and the org fixture is deterministic by `n`, so the same
 * `n` returns the same legal entity rather than a second one.
 */
async function scopeFor(n: number): Promise<ScopeContext> {
  const org = await seedOrgFixture({ n })
  return {
    principal: {
      userAccountId: 'wse1-grid-exempt',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dayOf(PERIOD, 31),
  }
}

/** The one cell of one contract-day, read off the grid the T-1 screen actually calls. */
async function cellFor(
  ctx: ScopeContext,
  departmentId: string,
  contractId: string,
  date: string,
): Promise<GridCell> {
  const grid = await createGridService().grid(ctx, {
    department: departmentId,
    period: PERIOD,
    exceptions_only: false,
  })
  // `GridResponse` carries `groups`, and the CONTRACT rows live inside them — the same walk
  // `paste.service.ts` position matching reuses.
  const row = grid.groups.flatMap((group) => group.rows).find((r) => r.employment_contract_id === contractId)
  const cell = row?.cells.find((c) => c.date === date)
  if (!cell) throw new Error(`no cell for contract ${contractId} on ${date}`)
  return cell
}

describe('GridCell.contract_exempt — the T-1 read of the exempt predicate (PD-673 R9, study §14)', () => {
  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  it('is TRUE on every day of a flagged monthly contract under the fixed-salary policy', async () => {
    // ONE rule layer for all three tests, so the variable under test is the configuration the
    // predicate branches on and not the policy the fixture happened to seed.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 1,
    })
    const cell = await cellFor(await scopeFor(1), world.departmentId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 / §12.0 — the person is flagged, the contract pays a fixed monthly rate and ' +
        'the policy resolved for this date is `fixed_salary_no_premiums`, so T-1 must be able ' +
        'to render «معفى من البصمة» on this day and offer nothing to fill',
    ).toBe(true)

    // R9's other half, and the reason the flag cannot be inferred from a full cell: nothing is
    // created to compensate for a punch that was never required, so the day is genuinely empty
    // and the flag is the ONLY thing on it that is true.
    expect(cell.hours, 'R9 — no record is created to compensate for a missing punch').toBeNull()
    expect(cell.record_id).toBeNull()
    expect(cell.segments).toEqual([])
  })

  it('is FALSE on an attendance-based contract-day, and the whole month agrees', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // The same fixed policy, a person who is NOT flagged: the ordinary case, and the one a
    // default-true field would get wrong on 14,136 cells.
    const world = await seedInoutWorld({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 2,
    })
    const ctx = await scopeFor(2)
    const cell = await cellFor(ctx, world.departmentId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 — no exemption may be inferred. A grid that defaulted this to `true` would ' +
        'label every ordinary man exempt and stop T-1 offering a suggestion on his days',
    ).toBe(false)

    // Per DAY, because the resolved policy is dated: the rest of the month must carry the same
    // answer rather than only the day the fixture happened to read.
    const grid = await createGridService().grid(ctx, {
      department: world.departmentId,
      period: PERIOD,
      exceptions_only: false,
    })
    const row = grid.groups.flatMap((group) => group.rows).find((r) => r.employment_contract_id === world.contractId)
    expect(row?.cells.every((c) => c.contract_exempt === false)).toBe(true)
  })

  it('is FALSE for a FLAGGED person on a daily contract — the person flag alone is not the predicate', async () => {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
    // §12.0b's CONFIGURATION CONFLICT, and the sharp edge of this field: the person is flagged
    // and the policy is the fixed one, but a `يوميات` contract's pay IS attendance-based, so
    // the predicate fails on the pay-kind clause. A read from the flag — or a simplified
    // «flagged && fixed policy» — would mute a real attendance worker on T-1.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      n: 3,
    })
    const cell = await cellFor(await scopeFor(3), world.departmentId, world.contractId, EXEMPT_DAY)

    expect(
      cell.contract_exempt,
      'PD-673 R9 / §12.0 / §12.0b — the exemption is PER CONTRACT and the pay-kind clause is ' +
        'not optional. A flagged person on a يوميات contract is a configuration conflict and ' +
        'stays attendance-based until the data is corrected, so the cell must NOT be exempt',
    ).toBe(false)
  })
})
