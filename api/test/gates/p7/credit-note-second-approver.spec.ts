import { describe, expect, it } from 'vitest'
import { SecondApproverRequired, createCreditNoteService } from '../../../src/money/billing/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  insertRow,
  nextDocId,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/credit-note-second-approver.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:23` (owed by P7-T10):
 *
 *   > `approved_by = prepared_by` is rejected by the `CHECK` and by the API (422
 *   > `SecondApproverRequired`); issue without approval → 409
 *
 * Two halves, two rails (spec §1.2, §6.6 B-6):
 *   · the DDL `credit_note_second_approver` CHECK (0704:238-239) — a schema fact, GREEN
 *     today and SABOTAGE-PROVEN (drop the constraint in a transaction and the forbidden row
 *     lands);
 *   · the API — `createCreditNoteService().approve` raises `SecondApproverRequired` (422)
 *     before it writes; and `issue` on an unapproved note is a 409. Both RED at
 *     `owedBy('CreditNoteService','P7-T10')`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The API half calls the seam; the owedBy throw names P7-T10.
 * - **Reaches the writer.** The credit note row the API half acts on is the SUBJECT (seeded);
 *   the refusal and the state transition are the SERVICE's output.
 * - **Pins sourced.** gate.md:23, spec §1.2 (`credit_note_second_approver`), §6.6 B-6,
 *   `errors.ts:793` (422).
 */

async function seedDraftCreditNote(world: DocumentsWorld): Promise<string> {
  const invoiceId = nextDocId('INVC')
  await insertRow('invoice', {
    id: invoiceId,
    client_id: world.org.clientId,
    commercial_contract_id: world.org.commercialContractId,
    work_package_id: world.org.workPackageId,
    period: DOC_PERIOD,
    status: 'draft',
  })
  const reasonId = await seedBillingReason('SECOND')
  const creditNoteId = nextDocId('CRNT')
  await insertRow('credit_note', {
    id: creditNoteId,
    invoice_id: invoiceId,
    reason_code_id: reasonId,
    prepared_by: world.readerUserId,
    status: 'draft',
  })
  return creditNoteId
}

describe('credit-note-second-approver — the CHECK and the API (gate.md:23)', () => {
  it('the CHECK rejects approved_by = prepared_by and accepts a different approver (GREEN)', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const invoiceId = nextDocId('INVC')
    await insertRow('invoice', {
      id: invoiceId,
      client_id: world.org.clientId,
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
      status: 'draft',
    })
    const reasonId = await seedBillingReason('SECOND')
    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `INSERT INTO credit_note
             (id, invoice_id, reason_code_id, prepared_by, approved_by, approved_at)
           VALUES ($1, $2, $3, $4, $4, now())`,
          [nextDocId('CRNT'), invoiceId, reasonId, world.readerUserId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        pool.query(
          `INSERT INTO credit_note
             (id, invoice_id, reason_code_id, prepared_by, approved_by, approved_at)
           VALUES ($1, $2, $3, $4, $5, now())`,
          [nextDocId('CRNT'), invoiceId, reasonId, world.readerUserId, world.approverUserId],
        ),
      ).resolves.toBeDefined()
    } finally {
      await pool.end()
    }
  })

  it('the API rejects an approval by the preparer with 422 SecondApproverRequired (RED — P7-T10)', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const creditNoteId = await seedDraftCreditNote(world)

    await expect(
      createCreditNoteService().approve(
        creditNoteId,
        {},
        writeContext(world.readerUserId, 'approve as preparer'),
      ),
    ).rejects.toBeInstanceOf(SecondApproverRequired)
  })

  it('issues only after a second approval: an unapproved note cannot issue (409) (RED — P7-T10)', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const creditNoteId = await seedDraftCreditNote(world)

    await expect(
      createCreditNoteService().issue(creditNoteId, {}, writeContext(world.readerUserId)),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('the second-approver rail is load-bearing — dropped in a transaction, the forbidden row lands', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const invoiceId = nextDocId('INVC')
    await insertRow('invoice', {
      id: invoiceId,
      client_id: world.org.clientId,
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
      status: 'draft',
    })
    const reasonId = await seedBillingReason('SECOND')
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('ALTER TABLE credit_note DROP CONSTRAINT credit_note_second_approver')
      const inserted = await client.query(
        `INSERT INTO credit_note
           (id, invoice_id, reason_code_id, prepared_by, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $4, now())`,
        [nextDocId('CRNT'), invoiceId, reasonId, world.readerUserId],
      )
      expect(inserted.rowCount).toBe(1)
    } finally {
      await client.query('ROLLBACK').catch(() => undefined)
      client.release()
    }
    // Restored: the same row is refused again.
    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `INSERT INTO credit_note
             (id, invoice_id, reason_code_id, prepared_by, approved_by, approved_at)
           VALUES ($1, $2, $3, $4, $4, now())`,
          [nextDocId('CRNT'), invoiceId, reasonId, world.readerUserId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
    } finally {
      await pool.end()
    }
  })
})
