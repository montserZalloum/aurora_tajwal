import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { SameActor, createPaymentInstructionService } from '../../src/money/disbursement/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import { seedReasonCode, seedUser } from '../fixtures/p0/index.js'
import { seedPersonFixture } from '../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-14. `gate.md` §2.1 row 7:
 *
 *   > `release` by the holder is rejected by the CHECK and by the guard; a different
 *   > actor succeeds and is audited
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPaymentInstructionService()` throws
 *   `owedBy('PaymentInstructionService','P5-T13')` — the guard that raises `409
 *   SameActor` and the success path do not exist yet. The CHECK half is GREEN today
 *   (migration 0510's `payment_instruction_hold_release_segregated`).
 * - **Reaches the writer.** The release, the audit row and the `SameActor` halt are
 *   T13's outputs; the fixture seeds only the held instruction (subject). The CHECK
 *   case ATTEMPTS the forbidden UPDATE.
 * - **Golden not from the SUT.** No money. `SameActor` is a contracts error
 *   (`packages/contracts/src/errors.ts`, re-exported at
 *   `api/src/money/disbursement/index.ts:47`); the constraint name is
 *   `0510:150-151`.
 * - **Negative control is reachable.** The held instruction really exists with
 *   `held_by = U1`, so `released_by = held_by` is a genuine collision and the
 *   second-actor path is genuinely open.
 * - **Pins sourced.** `payment_instruction_hold_release_segregated` and `23514`:
 *   `0510:150`. `SameActor` 409: `spec.md:678`, CONVENTIONS §4 (`errors.ts`).
 *   Segregation of duties: FR-PAY-17(d) (`requirements.md:227`).
 * - **Tenancy probe: N/A.** Service + schema only.
 */

function ctxFor(actorId: string): WriteContext {
  return {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff',
    requestId: `p5-inv14-${actorId.slice(-6)}`,
    reason: 'release a held payment as a second actor',
  }
}

async function seedHeldByU1(): Promise<{ heldId: string; u1: string; u2: string }> {
  const u1 = (await seedUser({ id: 'INV14-U1', login: 'inv14-holder' })).id
  const u2 = (await seedUser({ id: 'INV14-U2', login: 'inv14-releaser' })).id
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'INV14HOLD' })
  const person = await seedPersonFixture({ n: 8614, nameAr: 'شخص INV-14' })
  const settlement = await seedSettlementFixture({
    personId: person.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: ['P5-INV14-SLIP'],
    gross: '568.3300',
    deductions: '0.0000',
    net: '568.3300',
    settled: true,
  })
  const held = await seedPaymentInstructionFixture({
    settlementId: settlement.id,
    personId: person.id,
    channel: 'cash',
    channelData: { voucher_no: 'INV14-HELD' },
    status: 'موقف',
    heldBy: u1,
    heldReasonCodeId: reasonCodeId,
  })
  return { heldId: held.id, u1, u2 }
}

describe('INV-14 · the holder may not release their own hold', () => {
  it('refuses the holder and lets a second actor release, audited (RED: P5-T13 owes the guard)', async () => {
    const { heldId, u1, u2 } = await seedHeldByU1()

    // RED HERE: `createPaymentInstructionService()` throws
    // `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const instructions = createPaymentInstructionService()

    await expect(
      instructions.release(heldId, ctxFor(u1)),
      'a 403/409 leak would hide the segregation guard; SameActor is the named halt',
    ).rejects.toBeInstanceOf(SameActor)

    const released = await instructions.release(heldId, ctxFor(u2))
    expect(released.status).toBe('normal')

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_event WHERE entity_id = $1`,
      [heldId],
    )
    expect(Number(rows[0]?.n ?? '0'), 'the release is audited').toBeGreaterThan(0)
  })

  it('refuses released_by = held_by at the schema (green anchor)', async () => {
    const { heldId, u1 } = await seedHeldByU1()
    expect(u1).toBeTruthy()

    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `UPDATE payment_instruction SET released_by = held_by, released_at = now() WHERE id = $1`,
          [heldId],
        ),
        'INV-14: the holder is never the releaser (0510:150-151)',
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'payment_instruction_hold_release_segregated',
      })
    } finally {
      await pool.end()
    }
  })
})
