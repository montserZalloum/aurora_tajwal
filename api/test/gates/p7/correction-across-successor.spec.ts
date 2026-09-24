import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCorrectionDetector, createInvoiceService } from '../../../src/money/billing/index.js'
import { today } from '../../../src/platform/time.js'
import { addPhase4Day, reopenDay, seedDocumentsWorld, writeContext } from '../../fixtures/p7/documents-world.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * R-42 (`P7-RULINGS.md:771-777`) closes the two A.4 failures in
 * `runs/walk3/RUN-REPORT.md:102-109`: after A-1 creates a dated contract successor, a
 * correction uses the contract version in force when detection runs, and a next-period
 * adjustment targets a draft for the version in force at the target period's start. The
 * source invoice and its billing lines remain the historical record; the correction keeps
 * the original work month.
 *
 * Each successor below is created through the real `POST /commercial-contracts/{id}/successor`
 * route. September source and successor drafts both have independent work, so the routing
 * assertion cannot pass by claiming an empty draft. The future-dated case puts detection
 * before the successor's effective day and pins the source version's policy.
 *
 * RED before R-42: the detector reads the billed source contract's policy. When that is
 * `next_period_adjustment`, it selects the September source draft after the source contract
 * has closed at September 1; regeneration then returns 404. When the source policy is
 * `credit_note`, it routes to the wrong document despite the successor's policy.
 */

const HOUR = 3600
const WORK_PERIOD = '2026-08'
const TARGET_PERIOD = '2026-09'

type Succession = {
  predecessor: { id: string }
  successor: { id: string }
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

async function addPricedDay(
  world: Awaited<ReturnType<typeof seedDocumentsWorld>>,
  entryDate: string,
): Promise<string> {
  const person = world.people[0]
  if (!person) throw new Error('correction-across-successor: no fixture person')
  const day = await addPhase4Day(world, person.id, entryDate, [
    { kind: 'basic', seconds: 8 * HOUR },
  ])
  // These cases exercise contract-level invoices (the walk's scope has no work package).
  // The source lines are still draft fixture subjects and are normalised before invoicing.
  await ownerPool().query(
    'UPDATE billing_line SET work_package_id = NULL WHERE attendance_record_id = $1',
    [day.recordId],
  )
  return day.recordId
}

async function createContractInvoice(
  contractId: string,
  period: string,
  actorId: string,
  issue: boolean,
) {
  const service = createInvoiceService()
  const context = writeContext(actorId)
  const draft = await service.createDraft(
    { commercial_contract_id: contractId, work_package_id: null, period },
    context,
  )
  return issue ? service.issue(draft.invoice.id, {}, context) : draft
}

async function createSuccessor(
  contractId: string,
  effectiveFrom: string,
  correctionPolicy: 'credit_note' | 'next_period_adjustment',
  idempotencyKey: string,
): Promise<Succession> {
  const { agent } = await app.asStaff()
  const response = await agent
    .post(`/api/commercial-contracts/${contractId}/successor`)
    .set('Idempotency-Key', idempotencyKey)
    .send({ effective_from: effectiveFrom, correction_policy: correctionPolicy })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as Succession
}

async function originals(invoiceId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ row: string }>(
    'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
    [invoiceId],
  )
  return rows.map((row) => row.row)
}

async function prepareAugustInvoice(
  sourcePolicy: 'credit_note' | 'next_period_adjustment',
) {
  const world = await seedDocumentsWorld({
    names: ['ماهر كفنيّ'],
    correctionPolicy: sourcePolicy,
  })
  const person = world.people[0]
  if (!person) throw new Error('correction-across-successor: no fixture person')
  await seedRosterCoverFixture({ contractIds: [person.contractId], period: WORK_PERIOD })
  await seedRosterCoverFixture({ contractIds: [person.contractId], period: TARGET_PERIOD })
  const recordId = await addPricedDay(world, `${WORK_PERIOD}-03`)
  const issued = await createContractInvoice(
    world.org.commercialContractId,
    WORK_PERIOD,
    world.readerUserId,
    true,
  )
  const originalRows = await originals(issued.invoice.id)
  return { world, person, recordId, invoiceId: issued.invoice.id, originalRows }
}

async function reopenAugustDay(
  world: Awaited<ReturnType<typeof seedDocumentsWorld>>,
  personId: string,
): Promise<void> {
  await reopenDay(
    world,
    personId,
    `${WORK_PERIOD}-03`,
    [
      { kind: 'basic', seconds: 6 * HOUR },
      { kind: 'authorised_overtime', seconds: 4 * HOUR },
    ],
    writeContext(world.readerUserId, 'reopen August work after contract succession'),
  )
}

async function correctionRow(id: string) {
  const { rows } = await ownerPool().query<{
    policy_applied: string | null
    period_of_work: string
    original_billing_line_id: string
    target_invoice_id: string | null
    target_credit_note_id: string | null
  }>(
    `SELECT policy_applied, period_of_work, original_billing_line_id,
            target_invoice_id, target_credit_note_id
       FROM billing_correction WHERE id = $1`,
    [id],
  )
  return rows[0]
}

describe('correction-across-successor — R-42 contract lineage routing', () => {
  it('uses a successor credit_note policy and leaves the August source invoice unchanged', async () => {
    const { world, person, invoiceId, originalRows } = await prepareAugustInvoice('next_period_adjustment')
    const staleSourceDraft = await addPricedDay(world, `${TARGET_PERIOD}-03`)
    const sourceTarget = await createContractInvoice(
      world.org.commercialContractId,
      TARGET_PERIOD,
      world.readerUserId,
      false,
    )
    expect(sourceTarget.lines.length).toBeGreaterThan(0)
    void staleSourceDraft

    const { successor } = await createSuccessor(
      world.org.commercialContractId,
      '2026-09-01',
      'credit_note',
      'p7-successor-credit-note',
    )
    await reopenAugustDay(world, person.id)

    const detected = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'reopen August work after contract succession'),
    )
    expect(detected.correction_ids).toHaveLength(1)
    const row = await correctionRow(detected.correction_ids[0]!)
    expect(row?.policy_applied).toBe('credit_note')
    expect(row?.period_of_work).toBe(WORK_PERIOD)
    expect(row?.target_invoice_id).toBeNull()
    expect(row?.target_credit_note_id).not.toBeNull()
    expect(await originals(invoiceId), 'INV-19: original invoice lines stay byte-identical').toEqual(
      originalRows,
    )
    expect(successor.id).not.toBe(world.org.commercialContractId)
  })

  it('routes next_period_adjustment to the September draft for the successor version', async () => {
    const { world, person, invoiceId, originalRows } = await prepareAugustInvoice('credit_note')
    await addPricedDay(world, `${TARGET_PERIOD}-03`)
    const sourceDraft = await createContractInvoice(
      world.org.commercialContractId,
      TARGET_PERIOD,
      world.readerUserId,
      false,
    )

    const { successor } = await createSuccessor(
      world.org.commercialContractId,
      '2026-09-01',
      'next_period_adjustment',
      'p7-successor-next-period',
    )
    world.org.commercialContractId = successor.id
    await addPricedDay(world, `${TARGET_PERIOD}-04`)
    const successorDraft = await createContractInvoice(
      successor.id,
      TARGET_PERIOD,
      world.readerUserId,
      false,
    )
    expect(sourceDraft.invoice.id).not.toBe(successorDraft.invoice.id)
    await reopenAugustDay(world, person.id)

    const detected = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'reopen August work after contract succession'),
    )
    expect(detected.correction_ids).toHaveLength(1)
    const row = await correctionRow(detected.correction_ids[0]!)
    expect(row?.policy_applied).toBe('next_period_adjustment')
    expect(row?.period_of_work).toBe(WORK_PERIOD)
    expect(row?.original_billing_line_id).not.toBeNull()
    expect(row?.target_invoice_id).toBe(successorDraft.invoice.id)
    expect(row?.target_credit_note_id).toBeNull()
    const { rows: target } = await ownerPool().query<{ commercial_contract_id: string; period: string }>(
      'SELECT commercial_contract_id, period FROM invoice WHERE id = $1',
      [row?.target_invoice_id],
    )
    expect(target[0]).toEqual({ commercial_contract_id: successor.id, period: TARGET_PERIOD })
    expect(await originals(invoiceId), 'INV-19: original invoice lines stay byte-identical').toEqual(
      originalRows,
    )
  })

  it('keeps the source policy when detection precedes the successor effective date', async () => {
    const { world, person } = await prepareAugustInvoice('next_period_adjustment')
    await addPricedDay(world, `${TARGET_PERIOD}-03`)
    const sourceDraft = await createContractInvoice(
      world.org.commercialContractId,
      TARGET_PERIOD,
      world.readerUserId,
      false,
    )
    const effectiveFrom = new Date(`${today()}T00:00:00.000Z`)
    effectiveFrom.setUTCDate(effectiveFrom.getUTCDate() + 1)
    await createSuccessor(
      world.org.commercialContractId,
      effectiveFrom.toISOString().slice(0, 10),
      'credit_note',
      'p7-successor-future-policy',
    )
    await reopenAugustDay(world, person.id)

    const detected = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'reopen August work before successor takes effect'),
    )
    expect(detected.correction_ids).toHaveLength(1)
    const row = await correctionRow(detected.correction_ids[0]!)
    expect(row?.policy_applied).toBe('next_period_adjustment')
    expect(row?.period_of_work).toBe(WORK_PERIOD)
    expect(row?.target_invoice_id).toBe(sourceDraft.invoice.id)
    expect(row?.target_credit_note_id).toBeNull()
  })
})
