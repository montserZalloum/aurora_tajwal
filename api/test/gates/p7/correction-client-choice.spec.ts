import { describe, expect, it } from 'vitest'
import {
  createCorrectionDetector,
  createCorrectionService,
  createInvoiceService,
} from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  reopenDay,
  seedCorrectionsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/correction-client-choice.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:22` (owed by P7-T10):
 *
 *   > `client_choice` → `billing_correction.status = awaiting_choice` + a queue item;
 *   > choosing routes it as one of the two above; no line is created before the choice.
 *
 * The policy is `commercial_contract.correction_policy = 'client_choice'` (0705, R-11);
 * spec §2.7: `A.adjusting_billing_line_id` stays NULL until the commercial owner chooses,
 * and a `billing_correction_choice` queue item is raised for that owner. E2 (0705) is the
 * schema fact: a `routed`/`applied` correction MUST name its adjusting line, an
 * `awaiting_choice` one must not.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Issue + detect go through the seam: the arrange issue is
 *   `owedBy('InvoiceService','P7-T07')`, then `createCorrectionDetector().detect(…)` and
 *   `createCorrectionService().choose(…)` are P7-T10's.
 * - **Reaches the writer.** The re-open is a `day_classification` UPDATE (the phase-4
 *   subject, R-1); the awaiting_choice correction and the queue item are the DETECTOR's.
 * - **Negative control is reachable.** «No line is created before the choice» is asserted as
 *   a ZERO adjustment-line count on a world where the flip DID change a day — so the
 *   forbidden path is reachable, and the assertion can fail.
 * - **SEAM-GAP.** `billing_correction_choice` is absent from `QUEUE_KINDS`
 *   (`packages/contracts/src/attendance/enums.ts:211-238`) and from 0302's
 *   `review_queue_item.kind` CHECK (`api/db/migrations/0302_review_queue.sql:38-54`). The
 *   PK7-T04β review ruling keeps the assertion: the orchestrator adds the kind (contracts +
 *   migration + `queue_sla` default) before wave 1.
 * - **Pins sourced.** gate.md:22, spec §2.7 (spec.md:313-330), 0705 E2, R-11.
 */

const HOUR = 3600

async function issueJulyInvoice(world: DocumentsWorld) {
  const service = createInvoiceService()
  const ctx = writeContext(world.readerUserId)
  const draft = await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    },
    ctx,
  )
  return service.issue(draft.invoice.id, {}, ctx)
}

/** The re-open is upstream of billing (R-1): the day changes in `day_classification` and
 *  billing's output is re-derived through T06's writer. */
async function applyFlip(world: DocumentsWorld): Promise<void> {
  const ahmed = world.people.find((p) => p.nameAr === 'أحمد علي')
  if (!ahmed) throw new Error('correction-client-choice: the fixture seeded no أحمد علي')
  await reopenDay(
    world,
    ahmed.id,
    '2026-07-10',
    [
      { kind: 'basic', seconds: 8 * HOUR },
      { kind: 'authorised_overtime', seconds: 4 * HOUR },
    ],
    writeContext(world.readerUserId, 'flip re-opened a day'),
  )
}

async function detectCorrection(world: DocumentsWorld): Promise<string> {
  const { correction_ids } = await createCorrectionDetector().detect(
    writeContext(world.readerUserId, 'flip re-opened a day'),
  )
  const id = correction_ids[0]
  if (!id) throw new Error('correction-client-choice: the detector posted no correction')
  return id
}

describe('correction-client-choice — awaiting_choice, no line, then routing (gate.md:22)', () => {
  it('leaves the correction awaiting_choice with NO adjusting line before the choice', async () => {
    const world = await seedCorrectionsWorld('client_choice')
    await issueJulyInvoice(world)
    await applyFlip(world)

    const correctionId = await detectCorrection(world)

    const { rows: corrections } = await ownerPool().query<{
      status: string
      policy_applied: string
      adjusting_billing_line_id: string | null
      target_credit_note_id: string | null
      target_invoice_id: string | null
    }>(
      `SELECT status, policy_applied, adjusting_billing_line_id, target_credit_note_id,
              target_invoice_id
         FROM billing_correction WHERE id = $1`,
      [correctionId],
    )
    expect(corrections[0]?.status).toBe('awaiting_choice')
    expect(corrections[0]?.policy_applied).toBe('client_choice')
    expect(corrections[0]?.adjusting_billing_line_id, 'E2: no line before the choice').toBeNull()
    expect(corrections[0]?.target_credit_note_id).toBeNull()
    expect(corrections[0]?.target_invoice_id).toBeNull()

    const { rows: count } = await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM billing_line WHERE source_kind = 'adjustment'",
    )
    expect(count[0]?.count, 'no line is created before the choice').toBe('0')
  })

  it('raises a billing_correction_choice queue item for the commercial owner', async () => {
    const world = await seedCorrectionsWorld('client_choice')
    await issueJulyInvoice(world)
    await applyFlip(world)
    await detectCorrection(world)

    // SEAM-GAP: the kind is absent from QUEUE_KINDS and 0302's CHECK; specified here.
    const { rows } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item
        WHERE kind = 'billing_correction_choice' AND status <> 'resolved'`,
    )
    expect(rows.length, 'one open choice item for the correction').toBe(1)
    expect(rows[0]?.status).toBe('open')
  })

  it('choosing credit_note routes it: the adjusting line is created and targets a credit note', async () => {
    const world = await seedCorrectionsWorld('client_choice')
    await issueJulyInvoice(world)
    await applyFlip(world)
    const correctionId = await detectCorrection(world)

    const result = await createCorrectionService().choose(
      correctionId,
      { policy: 'credit_note' },
      writeContext(world.readerUserId, 'client chose a credit note'),
    )

    expect(result.correction.status).toBe('routed')
    expect(result.correction.adjusting_billing_line_id).not.toBeNull()
    expect(result.correction.target_credit_note_id).not.toBeNull()
    const { rows } = await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM billing_line WHERE source_kind = 'adjustment'",
    )
    expect(rows[0]?.count, 'the choice creates exactly the adjusting line').toBe('1')
  })
})
