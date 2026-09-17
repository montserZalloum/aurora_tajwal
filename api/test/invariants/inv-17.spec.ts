import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createAdvanceService } from '../../src/money/payroll/index.js'
import { appRolePool } from '../setup.js'
import { seedPersonFixture } from '../fixtures/p1/index.js'
import { seedAdvanceFixture } from '../fixtures/p5/index.js'

/**
 * PRD-INV-17. `gate.md` §2.1 row 9:
 *
 *   > an advance without `person_id` or with an empty `voucher_no` cannot be
 *   > persisted; H4's 16 numberless vouchers are unrepresentable
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createAdvanceService()` throws
 *   `owedBy('AdvanceService','P5-T11')` — the service path that would refuse a blank
 *   voucher with a 422 does not exist yet. The three schema cases are GREEN today
 *   (migration 0507's `NOT NULL` and two CHECKs).
 * - **Reaches the writer.** The schema cases ATTEMPT the violation as the app role;
 *   the writer case reaches the service through the barrel.
 * - **Golden not from the SUT.** No money arithmetic. The `H4` count 16 is
 *   `requirements.md:566` (case H4, «16/206 vouchers without employee numbers»);
 *   the constraint names are `0507:79-84`.
 * - **Negative control is reachable.** A valid advance with a person and a voucher IS
 *   accepted first (the fixture's own INSERT), so the three refusals are genuine
 *   invalid shapes rather than the only shape the table accepts.
 * - **Pins sourced.** `23502` / `23514` and `advance_voucher_not_blank`,
 *   `advance_voucher_has_key`: `0507:79-84`. 422 for a Zod refusal: CONVENTIONS §4,
 *   PD-178. Spec §1.5 (`spec.md:206-209`).
 * - **Tenancy probe: N/A.** Service + schema only.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv17',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv17-voucher',
}

describe('INV-17 · every voucher carries a person key and a non-empty number', () => {
  it('refuses a missing person_id, a blank voucher and a disbursed advance with no voucher (green schema anchor)', async () => {
    const person = await seedPersonFixture({ n: 8617, nameAr: 'شخص INV-17' })
    const pool = appRolePool()
    try {
      // The control: a valid requested advance with a person and no voucher lands.
      await pool.query(
        `INSERT INTO advance (id, person_id, requested_amount, status)
         VALUES ('INV17-VALID', $1, 100.0000, 'requested')`,
        [person.id],
      )

      await expect(
        pool.query(
          `INSERT INTO advance (id, requested_amount, status)
           VALUES ('INV17-NOPERSON', 100.0000, 'requested')`,
        ),
        'person_id NOT NULL — a voucher to nobody cannot exist (0507:53)',
      ).rejects.toMatchObject({ code: '23502' })

      await expect(
        pool.query(
          `INSERT INTO advance (id, person_id, requested_amount, voucher_no, status)
           VALUES ('INV17-BLANK', $1, 100.0000, '', 'requested')`,
          [person.id],
        ),
        'an empty string is never storable, at any status (0507:84)',
      ).rejects.toMatchObject({ code: '23514', constraint: 'advance_voucher_not_blank' })

      await expect(
        pool.query(
          `INSERT INTO advance (id, person_id, requested_amount, status)
           VALUES ('INV17-DISBURSED', $1, 100.0000, 'disbursed')`,
          [person.id],
        ),
        'a disbursed advance names a non-empty voucher (0507:79-81)',
      ).rejects.toMatchObject({ code: '23514', constraint: 'advance_voucher_has_key' })
    } finally {
      await pool.end()
    }
  })

  it("refuses H4's sixteen numberless vouchers one by one (green schema anchor)", async () => {
    const pool = appRolePool()
    try {
      for (let i = 0; i < 16; i++) {
        await expect(
          pool.query(
            `INSERT INTO advance (id, requested_amount, voucher_no, status)
             VALUES ($1, 100.0000, $2, 'requested')`,
            [`INV17-H4-${i}`, `V-${i}`],
          ),
          `H4 voucher ${i} has no person key and must not persist`,
        ).rejects.toMatchObject({ code: '23502' })
      }
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM advance WHERE id LIKE 'INV17-H4-%'`,
      )
      expect(rows[0]?.n, 'none of the sixteen landed').toBe('0')
    } finally {
      await pool.end()
    }
  })

  it('refuses a blank voucher through the service with a 422', async () => {
    const person = await seedPersonFixture({ n: 8618, nameAr: 'شخص INV-17 ب' })
    const { id } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '200.0000',
      approvedAmount: '200.0000',
      status: 'approved',
    })
    const advances = createAdvanceService()
    await expect(
      advances.voucher(id, { voucher_no: '', statement_ref: null }, CTX),
      'INV-17: a voucher number is non-empty — the service throws the 422 the route would',
    ).rejects.toMatchObject({ status: 422, code: 'ValidationFailed' })
    // The positive control: a real number lands and names the person.
    const vouched = await advances.voucher(id, { voucher_no: 'INV17-V-1', statement_ref: null }, CTX)
    expect(vouched.advance.voucher_no).toBe('INV17-V-1')
    expect(vouched.advance.person_id).toBe(person.id)
  })
})
