import { describe, expect, it } from 'vitest'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case H7 — `gate.md` §2.2 row `h7-cancelled-advance-as-override.spec.ts` (gate.md:71):
 *
 *   > −100 for سعيد جمعة as a reasoned override → ledger
 *
 * Sources, line by line:
 *   · requirements.md:569 (case H7) — «Cementra: one documented advance manually cancelled
 *     (−100 for سعيد جمعة)».
 *   · spec.md:566 (§2.12) — «H5 … and H7 (one cancelled advance) enter the corpus run as
 *     flagged overrides».
 *   · spec.md:616-617 (§2.18) — the override path writes the line as `is_override = true` and
 *     the phase-0 trigger writes the immutable `exception_ledger_entry`.
 *
 * The arithmetic (inputs sourced: requirements.md:569): a cancelled 100.0000 advance is a
 * −100.0000 annual deduction, representable only as a reasoned override.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollOverrideService().propose` throws
 *   `owedBy('PayrollOverrideService', 'P5-T16')`.
 * - **Reaches the writer.** The cancelled advance is the SUBJECT (`seedAdvanceFixture` is
 *   permitted for advance specs); the override and the `exception_ledger_entry` are the
 *   service/trigger's outcome, read back through `ownerPool` only after it returns.
 * - **Golden not from the SUT.** −100 is requirements.md:569.
 * - **Negative control is reachable.** A cancelled advance is a real, reachable state
 *   (`advance.status = 'cancelled'`, 0507:63) with no voucher, so the only way to record the
 *   deduction is the override path.
 * - **Pins sourced.** gate.md:71; requirements.md:569; spec.md:566,616-617.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-h7',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-h7-cementra-cancelled',
}

describe('H7 · a cancelled advance (−100 for سعيد جمعة) is a reasoned override → ledger', () => {
  it('the override is proposed with a reason and the ledger records it', async () => {
    const person = await seedPersonFixture({ n: 701, nameAr: 'سعيد جمعة' })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'H7CANCELLED' })
    const { id } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'cancelled',
      channel: null,
    })

    // RED HERE: `PayrollOverrideService is not implemented yet — P5-T16 owes it`.
    const proposed = await createPayrollOverrideService().propose(
      {
        subject: { advance_id: id },
        applied_value: '-100.0000',
        reason_code_id: reasonCodeId,
        note: 'سلفة ملغاة يدوياً — Cementra 5',
      },
      CTX,
    )
    expect(proposed.id, 'the proposal exists before approval (spec.md:616)').toBeTruthy()
    const before = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM exception_ledger_entry WHERE subject_ref->>'advance_id' = $1`,
      [id],
    )
    expect(before.rows[0]?.n, 'a proposal alone reaches no ledger (BR-16: approve, then apply)').toBe('0')

    // A DIFFERENT actor approves (§7.3), then the apply is what the 0009 trigger records.
    const overrides = createPayrollOverrideService()
    await overrides.approve(proposed.id, { ...CTX, actorId: 'p5-h7-approver' })
    await overrides.apply(proposed.id, CTX)

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM exception_ledger_entry WHERE subject_ref->>'advance_id' = $1`,
      [id],
    )
    expect(rows[0]?.n, 'the trigger writes the immutable exception ledger entry (spec.md:617)').toBe('1')
  })
})
