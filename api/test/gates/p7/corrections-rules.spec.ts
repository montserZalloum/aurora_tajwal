import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createCorrectionDetector,
  createCorrectionService,
  createCreditNoteService,
  createInvoiceService,
} from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_NEXT_PERIOD,
  DOC_PERIOD,
  addPhase4Day,
  seedDocumentsWorld,
  personNamed,
  reopenDay,
  scopeContext,
  seedBillingReason,
  seedCorrectionsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedSecondLegalEntity } from '../../support/app.js'

/**
 * R-27 / gate rows 20–24 / spec §2.7: focused lifecycle guards for the correction ledger,
 * draft routing, and credit-note hands. This file only adds regression coverage; the owed
 * gate specs remain the source of the primary fixture goldens.
 */

const HOUR = 3600

async function issueJuly(world: DocumentsWorld) {
  const service = createInvoiceService()
  const draft = await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    },
    writeContext(world.readerUserId),
  )
  return service.issue(draft.invoice.id, {}, writeContext(world.readerUserId))
}

async function flipAhmed(world: DocumentsWorld, overtimeSeconds: number): Promise<void> {
  await reopenDay(
    world,
    personNamed(world, 'أحمد علي').id,
    '2026-07-10',
    [
      { kind: 'basic', seconds: 8 * HOUR },
      { kind: 'authorised_overtime', seconds: overtimeSeconds },
    ],
    writeContext(world.readerUserId, 'correction lifecycle test'),
  )
}

async function noteFor(invoiceId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM credit_note WHERE invoice_id = $1 AND purpose = 'correction'`,
    [invoiceId],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('corrections-rules: no correction credit note')
  return id
}

describe('corrections-rules — R-27 lifecycle invariants', () => {
  it('does not repost an unchanged basis and supports A→B→A without a unique violation', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    await issueJuly(world)

    await flipAhmed(world, 4 * HOUR)
    const first = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const unchanged = await createCorrectionDetector().detect(writeContext(world.readerUserId))

    await flipAhmed(world, 2 * HOUR)
    const second = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    await flipAhmed(world, 4 * HOUR)
    const third = await createCorrectionDetector().detect(writeContext(world.readerUserId))

    expect(first.correction_ids).toHaveLength(1)
    expect(unchanged.correction_ids).toEqual([])
    expect(second.correction_ids).toHaveLength(1)
    expect(third.correction_ids).toHaveLength(1)
    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM billing_correction',
    )
    expect(rows[0]?.count).toBe('3')
  })

  it('claims waiting corrections, releases them on cancel, and lets the next draft claim them again', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    await createCorrectionDetector().detect(writeContext(world.readerUserId))

    const firstDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    const claimed = await ownerPool().query<{ target_invoice_id: string | null }>(
      'SELECT target_invoice_id FROM billing_correction',
    )
    expect(claimed.rows[0]?.target_invoice_id).toBe(firstDraft.invoice.id)

    const reason = await seedBillingReason('CANCEL_CORRECTION_DRAFT')
    await createInvoiceService().cancel(
      firstDraft.invoice.id,
      { reason_code_id: reason },
      writeContext(world.readerUserId, 'release correction draft'),
    )
    const released = await ownerPool().query<{
      target_invoice_id: string | null
      policy_applied: string
      invoice_id: string | null
      decided_by: string | null
    }>(
      `SELECT bc.target_invoice_id, bc.policy_applied, bl.invoice_id
              , bc.decided_by
         FROM billing_correction bc
         JOIN billing_line bl ON bl.billing_correction_id = bc.id`,
    )
    expect(released.rows[0]?.target_invoice_id).toBeNull()
    expect(released.rows[0]?.policy_applied).toBe('next_period_adjustment')
    expect(released.rows[0]?.invoice_id).toBeNull()
    expect(released.rows[0]?.decided_by).toBe(world.readerUserId)

    const nextDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    expect(nextDraft.invoice.id).not.toBe(firstDraft.invoice.id)
    const reclaimed = await ownerPool().query<{ target_invoice_id: string | null }>(
      'SELECT target_invoice_id FROM billing_correction',
    )
    expect(reclaimed.rows[0]?.target_invoice_id).toBe(nextDraft.invoice.id)
  })

  it('runs the correction credit-note hands and leaves the invoice issued', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const noteId = await noteFor(issued.invoice.id)

    await createCreditNoteService().approve(
      noteId,
      {},
      writeContext(world.approverUserId, 'approve correction credit note'),
    )
    const result = await createCreditNoteService().issue(
      noteId,
      {},
      writeContext(world.approverUserId, 'issue correction credit note'),
    )
    expect(result.credit_note.status).toBe('issued')
    expect(result.credit_note.number).toMatch(/^CN-/)

    const { rows } = await ownerPool().query<{ invoice_status: string; correction_status: string }>(
      `SELECT i.status AS invoice_status, bc.status AS correction_status
         FROM invoice i
         JOIN billing_correction bc ON bc.target_credit_note_id = $1
        WHERE i.id = $2`,
      [noteId, issued.invoice.id],
    )
    expect(rows[0]?.invoice_status).toBe('issued')
    expect(rows[0]?.correction_status).toBe('applied')
  })

  it('voids a draft note and permits the next detection to post the same delta again', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    const first = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const noteId = await noteFor(issued.invoice.id)

    await createCreditNoteService().void(
      noteId,
      {},
      writeContext(world.readerUserId, 'withdraw correction credit note'),
    )
    const { rows: reversal } = await ownerPool().query<{ kind: string }>(
      `SELECT e.kind
         FROM exception_ledger_entry e
         JOIN "override" o ON o.id = e.override_id
        WHERE o.subject_ref->>'billing_correction_id' = $1
        ORDER BY e.at, e.id`,
      [first.correction_ids[0]],
    )
    expect(reversal.map((row) => row.kind)).toEqual(['applied', 'reversal'])
    const second = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(first.correction_ids).toHaveLength(1)
    expect(second.correction_ids).toHaveLength(1)
    expect(second.correction_ids[0]).not.toBe(first.correction_ids[0])
  })

  it('lists corrections and credit notes through the house envelope', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const scope = scopeContext(world.org)
    const corrections = await createCorrectionService().list(scope, { page: 1, limit: 50 })
    const notes = await createCreditNoteService().list(scope, { page: 1, limit: 50, invoice: issued.invoice.id })
    expect(corrections.total_row_count).toBe(1)
    expect(notes.total_row_count).toBe(1)
    expect(corrections.totals.by_status).toMatchObject({ routed: 1 })
    expect(notes.totals.by_status).toMatchObject({ draft: 1 })
  })

  it('creates a manual signed credit line with the requested quantity and rate', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    const reasonCodeId = await seedBillingReason('MANUAL_CREDIT_NOTE')
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND source_kind = 'attendance'
          AND adjusts_billing_line_id IS NULL
        ORDER BY id LIMIT 1`,
      [issued.invoice.id],
    )
    const lineId = rows[0]?.id
    if (!lineId) throw new Error('corrections-rules: no invoiced billing line for manual note')

    const note = await createCreditNoteService().create(
      issued.invoice.id,
      {
        lines: [{ billing_line_id: lineId, quantity: '4.0000', unit_rate: '4.0000' }],
        reason_code_id: reasonCodeId,
      },
      writeContext(world.readerUserId, 'manual correction credit note'),
    )
    expect(note.credit_note.status).toBe('draft')
    expect(note.credit_note.total).toBe('-16.0000')
    expect(note.lines[0]?.quantity_seconds).toBe(-14400)
    expect(new Dec(note.lines[0]?.unit_rate ?? '0').eq(new Dec('4'))).toBe(true)
  })

  it('gates each manual credit-note attendance line on the current completed cycle', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    const person = personNamed(world, 'أحمد علي')
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND employment_contract_id = $2
          AND entry_date = '2026-07-10'::date AND source_kind = 'attendance'
          AND adjusts_billing_line_id IS NULL
        ORDER BY id LIMIT 1`,
      [issued.invoice.id, person.contractId],
    )
    const lineId = rows[0]?.id
    if (!lineId) throw new Error('corrections-rules: no attendance source line for manual gate')
    await reopenDay(
      world,
      person.id,
      '2026-07-10',
      [
        { kind: 'basic', seconds: 8 * HOUR },
        { kind: 'authorised_overtime', seconds: 4 * HOUR },
      ],
      writeContext(world.readerUserId, 'manual credit-note approval gate'),
      { completeApproval: false },
    )
    const reasonCodeId = await seedBillingReason('MANUAL_CREDIT_NOTE_GATE')
    await expect(
      createCreditNoteService().create(
        issued.invoice.id,
        { lines: [{ billing_line_id: lineId, quantity: '4.0000' }], reason_code_id: reasonCodeId },
        writeContext(world.readerUserId, 'manual correction credit note'),
      ),
    ).rejects.toMatchObject({
      code: 'ApprovalChainIncomplete',
      details: { count: 1, reason_counts: { returned: 1 } },
    })
  })

  it('uses a carried correction rate when a previously added class disappears', async () => {
    const world = await seedDocumentsWorld({
      names: ['ماهر كفنيّ'],
      correctionPolicy: 'credit_note',
      withDayClassifications: true,
    })
    const person = world.people[0]
    if (!person) throw new Error('corrections-rules: no simple person')
    await addPhase4Day(world, person.id, '2026-07-10', [{ kind: 'basic', seconds: 8 * HOUR }])
    await issueJuly(world)

    await reopenDay(
      world,
      person.id,
      '2026-07-10',
      [
        { kind: 'basic', seconds: 6 * HOUR },
        { kind: 'authorised_overtime', seconds: 2 * HOUR },
      ],
      writeContext(world.readerUserId, 'add overtime class'),
    )
    const first = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    await reopenDay(
      world,
      person.id,
      '2026-07-10',
      [{ kind: 'basic', seconds: 8 * HOUR }],
      writeContext(world.readerUserId, 'remove overtime class'),
    )
    const second = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(first.correction_ids).toHaveLength(1)
    expect(second.correction_ids).toHaveLength(1)

    const { rows } = await ownerPool().query<{
      cause: string
      hour_class: string
      quantity_seconds: number
      amount: string
    }>(
      `SELECT bc.cause, bl.hour_class, bl.quantity_seconds, bl.amount
         FROM billing_correction bc
         JOIN billing_line bl ON bl.billing_correction_id = bc.id
        WHERE bc.id = $1
        ORDER BY bl.hour_class`,
      [second.correction_ids[0]],
    )
    const overtime = rows.find((row) => row.hour_class === 'overtime')
    expect(overtime?.quantity_seconds).toBe(-2 * HOUR)
    expect(overtime?.amount).toBe('-7.5000')
    expect(rows.every((row) => row.cause !== 'manual')).toBe(true)
  })

  it('closes a 420-second to 840-second correction without residual money', async () => {
    const world = await seedDocumentsWorld({
      names: ['ماهر كفنيّ'],
      correctionPolicy: 'credit_note',
      withDayClassifications: true,
    })
    const person = world.people[0]
    if (!person) throw new Error('corrections-rules: no simple person')
    await addPhase4Day(world, person.id, '2026-07-10', [{ kind: 'basic', seconds: 420 }])
    await issueJuly(world)
    await reopenDay(
      world,
      person.id,
      '2026-07-10',
      [{ kind: 'basic', seconds: 840 }],
      writeContext(world.readerUserId, 'precise seconds correction'),
    )

    const first = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const second = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(first.correction_ids).toHaveLength(1)
    expect(second.correction_ids).toEqual([])
    const { rows } = await ownerPool().query<{ exact_amount: string; amount: string }>(
      `SELECT bl.exact_amount, bl.amount
         FROM billing_line bl
        WHERE bl.billing_correction_id = $1`,
      [first.correction_ids[0]],
    )
    expect(rows).toHaveLength(1)
    expect(new Dec(rows[0]?.exact_amount ?? '0').eq(new Dec('0.2917'))).toBe(true)
    expect(new Dec(rows[0]?.amount ?? '0').eq(new Dec('0.2917'))).toBe(true)
  })

  it('does not let a next-period draft claim supersede re-bill lines', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    const issued = await issueJuly(world)
    const reason = await seedBillingReason('RULE_SUPERSEDE_REBILL')
    await createInvoiceService().supersede(
      issued.invoice.id,
      { reason_code_id: reason },
      writeContext(world.readerUserId, 'request supersede'),
    )
    const result = await createInvoiceService().approveSupersede(
      issued.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve supersede'),
    )
    const replacement = result.replacement_invoice
    if (!replacement) throw new Error('corrections-rules: no supersede replacement')

    // Keep the positive supersede copy unissued while a correction from the next
    // work month waits for the following draft. The replacement itself is July,
    // so it cannot claim an August correction.
    await addPhase4Day(world, personNamed(world, 'أحمد علي').id, '2026-08-03', [
      { kind: 'basic', seconds: 8 * HOUR },
    ])
    const august = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    await createInvoiceService().issue(
      august.invoice.id,
      {},
      writeContext(world.readerUserId, 'issue August source invoice'),
    )
    await reopenDay(
      world,
      personNamed(world, 'أحمد علي').id,
      '2026-08-03',
      [{ kind: 'basic', seconds: 10 * HOUR }],
      writeContext(world.readerUserId, 'create August correction'),
    )
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(detected.correction_ids).toHaveLength(1)
    const waiting = await ownerPool().query<{ target_invoice_id: string | null }>(
      'SELECT target_invoice_id FROM billing_correction WHERE id = $1',
      [detected.correction_ids[0]],
    )
    expect(waiting.rows[0]?.target_invoice_id).toBeNull()

    const { rows: reBillLinesBefore } = await ownerPool().query<{
      invoice_id: string | null
      billing_correction_id: string | null
      carried_correction_id: string | null
      amount: string
    }>(
      `SELECT bl.invoice_id, bl.billing_correction_id, bl.carried_correction_id, bl.amount
         FROM billing_line bl
         JOIN billing_line adjusted ON adjusted.id = bl.adjusts_billing_line_id
        WHERE bl.source_kind = 'adjustment'
          AND bl.credit_note_id IS NULL
          AND adjusted.invoice_id = $1
          AND bl.status <> 'void'`,
      [issued.invoice.id],
    )
    expect(reBillLinesBefore.length).toBeGreaterThan(0)
    expect(reBillLinesBefore.every((row) => row.invoice_id === null)).toBe(true)

    const correctionLine = await ownerPool().query<{ amount: string }>(
      'SELECT amount FROM billing_line WHERE billing_correction_id = $1',
      [detected.correction_ids[0]],
    )
    const correctionAmount = correctionLine.rows[0]?.amount
    if (!correctionAmount) throw new Error('corrections-rules: no waiting correction line')

    const nextDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: '2026-09',
      },
      writeContext(world.readerUserId),
    )
    expect(replacement.status).toBe('draft')
    expect(new Dec(nextDraft.invoice.subtotal_adjustments).eq(new Dec(correctionAmount))).toBe(true)
    expect(nextDraft.invoice.subtotal_labor).toBe('0.0000')
    expect(nextDraft.lines.every((line) => line.amount !== reBillLinesBefore[0]?.amount)).toBe(true)

    const claimed = await ownerPool().query<{
      target_invoice_id: string | null
      invoice_id: string | null
    }>(
      `SELECT bc.target_invoice_id, bl.invoice_id
         FROM billing_correction bc
         JOIN billing_line bl ON bl.billing_correction_id = bc.id
        WHERE bc.id = $1`,
      [detected.correction_ids[0]],
    )
    expect(claimed.rows[0]).toMatchObject({
      target_invoice_id: nextDraft.invoice.id,
      invoice_id: nextDraft.invoice.id,
    })
    expect(nextDraft.invoice.line_row_count).toBe(1)
    expect(nextDraft.lines[0]?.source_line_count).toBe(1)
  })

  it('refuses cancelling a replacement draft', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    const issued = await issueJuly(world)
    const supersedeReason = await seedBillingReason('RULE_REPLACEMENT_CANCEL')
    const cancelReason = supersedeReason
    await createInvoiceService().supersede(
      issued.invoice.id,
      { reason_code_id: supersedeReason },
      writeContext(world.readerUserId, 'request replacement'),
    )
    const superseded = await createInvoiceService().approveSupersede(
      issued.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve replacement'),
    )
    const replacement = superseded.replacement_invoice
    if (!replacement) throw new Error('corrections-rules: no replacement draft to cancel')

    await expect(
      createInvoiceService().cancel(
        replacement.id,
        { reason_code_id: cancelReason },
        writeContext(world.readerUserId, 'cancel replacement draft'),
      ),
    ).rejects.toMatchObject({
      status: 409,
      details: { reason: 'replacement_draft_cannot_be_cancelled' },
    })
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM invoice WHERE id = $1',
      [replacement.id],
    )
    expect(rows[0]?.status).toBe('draft')
  })

  it('carries an applied next-period correction through two successive supersedes', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const correctionId = detected.correction_ids[0]
    if (!correctionId) throw new Error('corrections-rules: no next-period correction')

    const augustDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    const august = await createInvoiceService().issue(
      augustDraft.invoice.id,
      {},
      writeContext(world.readerUserId, 'issue correction target'),
    )
    const correctionAmount = august.invoice.subtotal_adjustments
    expect(new Dec(correctionAmount).isZero()).toBe(false)

    const invoiceService = createInvoiceService()
    const firstReason = await seedBillingReason('CARRY1')
    await invoiceService.supersede(
      august.invoice.id,
      { reason_code_id: firstReason },
      writeContext(world.readerUserId, 'request first correction-target supersede'),
    )
    const first = await invoiceService.approveSupersede(
      august.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve first correction-target supersede'),
    )
    const firstReplacement = first.replacement_invoice
    if (!firstReplacement) throw new Error('corrections-rules: no first carried replacement')
    expect(new Dec(firstReplacement.subtotal_adjustments).eq(new Dec(correctionAmount))).toBe(true)

    const { rows: firstCopies } = await ownerPool().query<{
      carried_correction_id: string | null
      credit_note_id: string | null
      invoice_id: string | null
      amount: string
    }>(
      `SELECT bl.carried_correction_id, bl.credit_note_id, bl.invoice_id, bl.amount
         FROM billing_line bl
         JOIN billing_line adjusted ON adjusted.id = bl.adjusts_billing_line_id
        WHERE adjusted.invoice_id = $1 AND bl.source_kind = 'adjustment'
        ORDER BY bl.credit_note_id NULLS LAST, bl.id`,
      [august.invoice.id],
    )
    expect(firstCopies.length).toBeGreaterThan(0)
    expect(firstCopies.every((row) => row.carried_correction_id === correctionId)).toBe(true)
    expect(firstCopies.some((row) => row.credit_note_id !== null)).toBe(true)
    expect(firstCopies.some((row) => row.credit_note_id === null && row.invoice_id === null)).toBe(true)

    const firstIssued = await invoiceService.issue(
      firstReplacement.id,
      {},
      writeContext(world.readerUserId, 'issue first carried replacement'),
    )
    const secondReason = await seedBillingReason('CARRY2')
    await invoiceService.supersede(
      firstIssued.invoice.id,
      { reason_code_id: secondReason },
      writeContext(world.readerUserId, 'request second carried supersede'),
    )
    const second = await invoiceService.approveSupersede(
      firstIssued.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve second carried supersede'),
    )
    const secondReplacement = second.replacement_invoice
    if (!secondReplacement) throw new Error('corrections-rules: no second carried replacement')
    expect(new Dec(secondReplacement.subtotal_adjustments).eq(new Dec(correctionAmount))).toBe(true)

    const { rows: status } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_correction WHERE id = $1',
      [correctionId],
    )
    expect(status[0]?.status).toBe('applied')
  })

  it('routes a correction to the live supersede replacement but refuses its stale approval basis', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    const issued = await issueJuly(world)
    const reason = await seedBillingReason('RULE_LIVE_REPLACEMENT')
    await createInvoiceService().supersede(
      issued.invoice.id,
      { reason_code_id: reason },
      writeContext(world.readerUserId, 'request supersede'),
    )
    const superseded = await createInvoiceService().approveSupersede(
      issued.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve supersede'),
    )
    const replacement = superseded.replacement_invoice
    if (!replacement) throw new Error('corrections-rules: no replacement draft')
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(detected.correction_ids).toHaveLength(1)

    const correctionId = detected.correction_ids[0]
    const { rows: routed } = await ownerPool().query<{
      target_invoice_id: string | null
      status: string
      line_invoice_id: string | null
    }>(
      `SELECT bc.target_invoice_id, bc.status, bl.invoice_id AS line_invoice_id
         FROM billing_correction bc
         JOIN billing_line bl ON bl.billing_correction_id = bc.id
        WHERE bc.id = $1`,
      [correctionId],
    )
    expect(routed[0]).toMatchObject({
      target_invoice_id: replacement.id,
      line_invoice_id: replacement.id,
      status: 'routed',
    })

    // The positive supersede copy was priced under the original approval. Once
    // the source day changes and completes a new cycle, PD-657 requires a fresh
    // billing basis; a correction routed to that replacement cannot make the
    // historical copy current by itself.
    await expect(createInvoiceService().issue(
      replacement.id,
      {},
      writeContext(world.readerUserId, 'issue stale-basis replacement'),
    )).rejects.toMatchObject({
      code: 'BillingApprovalBasisChanged',
      details: { reason: 'changed_since_billing_run', count: 1 },
    })
    const { rows: unchanged } = await ownerPool().query<{
      invoice_status: string
      correction_status: string
    }>(
      `SELECT i.status AS invoice_status, bc.status AS correction_status
         FROM invoice i
         JOIN billing_correction bc ON bc.id = $2
        WHERE i.id = $1`,
      [replacement.id, correctionId],
    )
    expect(unchanged[0]).toEqual({ invoice_status: 'draft', correction_status: 'routed' })
  })

  it('refuses a supersede request while a correction remains open on the invoice', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const reason = await seedBillingReason('RULE_OPEN_CORRECTION')
    await expect(
      createInvoiceService().supersede(
        issued.invoice.id,
        { reason_code_id: reason },
        writeContext(world.readerUserId, 'supersede with open correction'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('refuses supersede when an open correction targets the invoice directly', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await addPhase4Day(world, personNamed(world, 'أحمد علي').id, '2026-08-03', [
      { kind: 'basic', seconds: 8 * HOUR },
    ])
    const issued = await issueJuly(world)
    const augustDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    const august = await createInvoiceService().issue(
      augustDraft.invoice.id,
      {},
      writeContext(world.readerUserId, 'issue guard fixture'),
    )
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const correctionId = detected.correction_ids[0]
    if (!correctionId) throw new Error('corrections-rules: no correction for target-invoice guard')
    const { rows: augustLines } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND source_kind = 'attendance'
          AND adjusts_billing_line_id IS NULL
        ORDER BY id LIMIT 1`,
      [august.invoice.id],
    )
    await ownerPool().query(
      `UPDATE billing_correction
          SET original_billing_line_id = $2, target_invoice_id = $3
        WHERE id = $1`,
      [correctionId, augustLines[0]?.id, issued.invoice.id],
    )
    const reason = await seedBillingReason('RULE_TARGET_INVOICE_GUARD')
    await expect(
      createInvoiceService().supersede(
        issued.invoice.id,
        { reason_code_id: reason },
        writeContext(world.readerUserId, 'target-invoice correction guard'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('refuses supersede when an open correction targets a credit note on the invoice', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    await addPhase4Day(world, personNamed(world, 'أحمد علي').id, '2026-08-03', [
      { kind: 'basic', seconds: 8 * HOUR },
    ])
    const issued = await issueJuly(world)
    const augustDraft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_NEXT_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    const august = await createInvoiceService().issue(
      augustDraft.invoice.id,
      {},
      writeContext(world.readerUserId, 'issue credit-note guard fixture'),
    )
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const correctionId = detected.correction_ids[0]
    if (!correctionId) throw new Error('corrections-rules: no correction for target-note guard')
    const noteId = await noteFor(issued.invoice.id)
    const { rows: augustLines } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND source_kind = 'attendance'
          AND adjusts_billing_line_id IS NULL
        ORDER BY id LIMIT 1`,
      [august.invoice.id],
    )
    await ownerPool().query(
      `UPDATE billing_correction
          SET original_billing_line_id = $2, target_credit_note_id = $3, target_invoice_id = NULL
        WHERE id = $1`,
      [correctionId, augustLines[0]?.id, noteId],
    )
    await ownerPool().query(
      `UPDATE credit_note SET purpose = 'supersede' WHERE id = $1`,
      [noteId],
    )
    const reason = await seedBillingReason('RULE_TARGET_NOTE_GUARD')
    await expect(
      createInvoiceService().supersede(
        issued.invoice.id,
        { reason_code_id: reason },
        writeContext(world.readerUserId, 'target-credit-note correction guard'),
      ),
    ).rejects.toMatchObject({ status: 409 })
    const { rows: target } = await ownerPool().query<{ target_credit_note_id: string | null }>(
      'SELECT target_credit_note_id FROM billing_correction WHERE id = $1',
      [correctionId],
    )
    expect(target[0]?.target_credit_note_id).toBe(noteId)
  })

  it('does not turn a manual credit note into an automatic detector reversal', async () => {
    const world = await seedDocumentsWorld({
      names: ['ماهر كفنيّ'],
      correctionPolicy: 'credit_note',
      withDayClassifications: true,
    })
    const person = world.people[0]
    if (!person) throw new Error('corrections-rules: no simple person')
    await addPhase4Day(world, person.id, '2026-07-10', [{ kind: 'basic', seconds: 8 * HOUR }])
    const issued = await issueJuly(world)
    const { rows: source } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND source_kind = 'attendance'
        ORDER BY id LIMIT 1`,
      [issued.invoice.id],
    )
    const reason = await seedBillingReason('RULE_MANUAL_NOTE')
    await createCreditNoteService().create(
      issued.invoice.id,
      { reason_code_id: reason, lines: [{ billing_line_id: source[0]!.id, quantity: '1.0000' }] },
      writeContext(world.readerUserId, 'manual credit'),
    )
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    expect(detected.correction_ids).toEqual([])
    const { rows } = await ownerPool().query<{ cause: string; legal_entity_id: string }>(
      'SELECT cause, legal_entity_id FROM billing_correction',
    )
    const { rows: actor } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM user_account WHERE id = $1',
      [world.readerUserId],
    )
    expect(rows).toEqual([{ cause: 'manual', legal_entity_id: actor[0]?.legal_entity_id }])
  })

  it('does not let detection without an entity scan another legal entity', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    const secondEntity = await seedSecondLegalEntity()
    const foreignActor = await seedUser({ login: 'correction-foreign-entity' })
    await ownerPool().query('UPDATE user_account SET legal_entity_id = $2 WHERE id = $1', [
      foreignActor.id,
      secondEntity.id,
    ])
    try {
      const detected = await createCorrectionDetector().detect(
        writeContext(foreignActor.id, 'foreign-entity detection'),
      )
      expect(detected.correction_ids).toEqual([])
      expect(detected.blocked_count).toBe(0)
      const { rows } = await ownerPool().query<{ count: string }>(
        'SELECT count(*)::text AS count FROM billing_correction',
      )
      expect(rows[0]?.count).toBe('0')
    } finally {
      await secondEntity.cleanup()
    }
  })

  it('accepts a whole-entity scope context without requiring client or work-package scopes', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const noteId = await noteFor(issued.invoice.id)
    const base = scopeContext(world.org)
    const wholeEntity = {
      ...base,
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    } as typeof base
    const wholeEntityContext = {
      ...writeContext(world.approverUserId, 'whole entity approval'),
      scopeContext: wholeEntity,
    }
    const result = await createCreditNoteService().approve(
      noteId,
      {},
      wholeEntityContext,
    )
    expect(result.credit_note.status).toBe('approved')
  })

  it('refuses a client choice while the current record is held or unpriced', async () => {
    const world = await seedCorrectionsWorld('client_choice')
    await issueJuly(world)
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const correctionId = detected.correction_ids[0]
    if (!correctionId) throw new Error('corrections-rules: no held-choice correction')
    await ownerPool().query(
      `UPDATE price_list SET status = 'draft'
        WHERE commercial_contract_id = $1`,
      [world.org.commercialContractId],
    )
    await expect(
      createCorrectionService().choose(
        correctionId,
        { policy: 'credit_note' },
        writeContext(world.readerUserId, 'choose while held'),
      ),
    ).rejects.toMatchObject({
      status: 409,
      details: { reason: expect.stringMatching(/^(held|no_rate)$/) },
    })
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_correction WHERE id = $1',
      [correctionId],
    )
    expect(rows[0]?.status).toBe('awaiting_choice')
  })

  it('refuses a client correction choice until the source day completes its new approval cycle', async () => {
    const world = await seedCorrectionsWorld('client_choice')
    await issueJuly(world)
    const person = personNamed(world, 'أحمد علي')
    await flipAhmed(world, 4 * HOUR)
    const detected = await createCorrectionDetector().detect(writeContext(world.readerUserId))
    const correctionId = detected.correction_ids[0]
    if (!correctionId) throw new Error('corrections-rules: no client-choice correction')
    await reopenDay(
      world,
      person.id,
      '2026-07-10',
      [
        { kind: 'basic', seconds: 8 * HOUR },
        { kind: 'authorised_overtime', seconds: 5 * HOUR },
      ],
      writeContext(world.readerUserId, 'client choice approval gate'),
      { completeApproval: false },
    )
    await expect(
      createCorrectionService().choose(
        correctionId,
        { policy: 'credit_note' },
        writeContext(world.readerUserId, 'choose before approval completes'),
      ),
    ).rejects.toMatchObject({
      code: 'ApprovalChainIncomplete',
      details: { count: 1, reason_counts: { returned: 1 } },
    })
    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM billing_correction WHERE id = $1',
      [correctionId],
    )
    expect(rows[0]?.status).toBe('awaiting_choice')
  })

  it('returns a validation error for a manual hour quantity that is not whole seconds', async () => {
    const world = await seedDocumentsWorld({
      names: ['ماهر كفنيّ'],
      withDayClassifications: true,
    })
    const person = world.people[0]
    if (!person) throw new Error('corrections-rules: no simple person')
    await addPhase4Day(world, person.id, '2026-07-10', [{ kind: 'basic', seconds: 8 * HOUR }])
    const issued = await issueJuly(world)
    const { rows: source } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM billing_line
        WHERE invoice_id = $1 AND source_kind = 'attendance'
        ORDER BY id LIMIT 1`,
      [issued.invoice.id],
    )
    const reason = await seedBillingReason('RULE_FRACTIONAL_SECONDS')
    await expect(
      createCreditNoteService().create(
        issued.invoice.id,
        { reason_code_id: reason, lines: [{ billing_line_id: source[0]!.id, quantity: '0.0001' }] },
        writeContext(world.readerUserId, 'fractional manual quantity'),
      ),
    ).rejects.toMatchObject({ status: 422 })
  })
})
