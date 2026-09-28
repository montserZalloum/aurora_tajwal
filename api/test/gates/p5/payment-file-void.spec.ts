import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { objectStoreRoot } from '../../../src/platform/object-store/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p5/payment-file-void.spec.ts` — E2E-R02-011, owner ruling 28 Sep 2026.
 *
 *   > Edits to an instruction inside a generated file are REFUSED until the file is voided;
 *   > voiding the file frees its instructions for edit and regeneration.
 *
 * The defect: P-10 accepted `PUT /payments/:id/channel-data` on an instruction whose
 * `payment_file_id` named a `generated` file. The stored bytes and their sha256 then no
 * longer described the live instruction the operator saw — the file stopped being evidence.
 * The only refusal in `setChannelData` was against making a filed instruction INCOMPLETE;
 * a change that stayed valid slipped through.
 *
 * This spec drives the real routes, so it is red against the old code for the right reason
 * (the edit is accepted, the void route does not exist) rather than failing to compile.
 *
 *   · edit refused while generated (the exact Arabic sentence, and the hold path too);
 *   · void frees the instruction → the corrected edit lands → regeneration carries it;
 *   · void refused on a transmitted file (recall is the path) and on a voided file;
 *   · void requires a reason (422) and the act is audited with the reason code;
 *   · download of a voided file is refused (a voided file is not a live file);
 *   · void is refused without the file-generate permission.
 */

const GENERATE = 'disbursement.file.generate'
const TRANSMIT = 'disbursement.file.transmit'
const CHANNEL_WRITE = 'disbursement.channel_data.write'
const HOLD = 'disbursement.instruction.hold'

const IBAN = 'JO94CBJO0010000000000131000302'
const NET = '568.3300'

let objectRoot: string
let previousRoot: string | undefined
let personSeq = 0

beforeAll(async () => {
  previousRoot = process.env['TAJWAL_OBJECT_ROOT']
  objectRoot = await mkdtemp(join(tmpdir(), 'tajwal-payment-void-'))
  process.env['TAJWAL_OBJECT_ROOT'] = objectRoot
})

afterAll(async () => {
  if (previousRoot === undefined) delete process.env['TAJWAL_OBJECT_ROOT']
  else process.env['TAJWAL_OBJECT_ROOT'] = previousRoot
  await rm(objectRoot, { recursive: true, force: true })
})

async function seedBankInstruction(accountName = 'WORKER') {
  personSeq += 1
  const person = await seedPersonFixture({ n: 9200 + personSeq })
  const { id: settlementId } = await seedSettlementFixture({
    personId: person.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: [`GATE-VOID-${personSeq}`],
    gross: NET,
    deductions: '0.0000',
    net: NET,
    settled: true,
  })
  const { id: instructionId } = await seedPaymentInstructionFixture({
    settlementId,
    personId: person.id,
    channel: 'bank',
    channelData: { bank_id: 'V-BANK', iban: IBAN, account_name: accountName },
    status: 'normal',
  })
  return { personId: person.id, settlementId, instructionId }
}

async function filedFileId(instructionId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ payment_file_id: string | null }>(
    'SELECT payment_file_id FROM payment_instruction WHERE id = $1',
    [instructionId],
  )
  return rows[0]?.payment_file_id ?? null
}

async function fileRow(id: string): Promise<{ storage_key: string }> {
  const { rows } = await ownerPool().query<{ storage_key: string }>(
    'SELECT storage_key FROM payment_file WHERE id = $1',
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`no payment_file ${id}`)
  return row
}

describe('gate p5 · E2E-R02-011, a filed instruction cannot change until its file is voided', () => {
  let app: TestApp
  let hr: Agent

  beforeEach(async () => {
    app = await createTestApp()
    hr = (await app.asStaffWith([GENERATE, TRANSMIT, CHANNEL_WRITE, HOLD])).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  async function generate(): Promise<string> {
    const response = await hr.post('/api/payments/files').send({ scope: P5_PERIOD_MAY, channel: 'bank' })
    expect(response.status, response.text).toBe(201)
    return response.body.id as string
  }

  it('refuses a channel-data edit while the instruction is in a generated file', async () => {
    const { instructionId } = await seedBankInstruction()
    const fileId = await generate()
    expect(await filedFileId(instructionId), 'the instruction was not filed').toBe(fileId)

    const response = await hr.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'bank',
      channel_data: { bank_id: 'V-BANK', iban: IBAN, account_name: 'EDITED-NAME' },
    })

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('BlockingItems')
    expect(response.body.message_ar).toContain('ألغِ ملف الدفع أولًا ثم عدّل')
    // The stored row is unchanged — the edit never reached the table.
    const { rows } = await ownerPool().query<{ channel_data: Record<string, unknown> }>(
      'SELECT channel_data FROM payment_instruction WHERE id = $1',
      [instructionId],
    )
    expect(rows[0]?.channel_data['account_name']).toBe('WORKER')
  })

  it('refuses holding an instruction inside a generated file, naming the void path', async () => {
    const { instructionId } = await seedBankInstruction()
    await generate()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'HOLDFILE' })

    const response = await hr.post(`/api/payments/${instructionId}/hold`).send({ reason_code_id: reasonCodeId })
    expect(response.status, response.text).toBe(409)
    expect(response.body.message_ar).toContain('ألغِ ملف الدفع أولًا')
  })

  it('voiding frees the instruction, the corrected edit lands, and regeneration includes it', async () => {
    const { instructionId } = await seedBankInstruction()
    const fileId = await generate()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'VOIDR01' })

    const voided = await hr.post(`/api/payments/files/${fileId}/void`).send({ reason_code_id: reasonCodeId })
    expect(voided.status, voided.text).toBe(201)
    expect(voided.body.file.status).toBe('voided')
    expect(voided.body.file.voided_at).toBeTruthy()
    expect(voided.body.file.void_reason_code_id).toBe(reasonCodeId)
    expect(await filedFileId(instructionId), 'void did not free the instruction').toBeNull()

    // The act is audited with the reason the operator chose.
    const { rows: audit } = await ownerPool().query<{ reason_code_id: string | null }>(
      `SELECT reason_code_id FROM audit_event
        WHERE entity_type = 'payment_file' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [fileId],
    )
    expect(audit[0]?.reason_code_id, 'the void audit lost its reason').toBe(reasonCodeId)

    const edit = await hr.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'bank',
      channel_data: { bank_id: 'V-BANK', iban: IBAN, account_name: 'CORRECTED-NAME' },
    })
    expect(edit.status, edit.text).toBe(200)

    const regeneratedId = await generate()
    expect(regeneratedId).not.toBe(fileId)
    const bytes = await readFile(join(objectStoreRoot(), (await fileRow(regeneratedId)).storage_key))
    expect(bytes.toString('utf8'), 'the regenerated file did not carry the corrected coordinate').toContain(
      'CORRECTED-NAME',
    )
  })

  it('refuses to void a transmitted file — recall is the path', async () => {
    const { instructionId } = await seedBankInstruction()
    const fileId = await generate()
    const transmitted = await hr.post(`/api/payments/files/${fileId}/transmit`)
    expect(transmitted.status, transmitted.text).toBe(201)

    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'VOIDTX01' })
    const refused = await hr.post(`/api/payments/files/${fileId}/void`).send({ reason_code_id: reasonCodeId })
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.code).toBe('BlockingItems')
    expect(refused.body.message_ar).toContain('الاستدعاء')
    // The transmitted file still holds its instruction.
    expect(await filedFileId(instructionId)).toBe(fileId)
  })

  it('requires a reason on void (422 before the service runs)', async () => {
    await seedBankInstruction()
    const fileId = await generate()
    const response = await hr.post(`/api/payments/files/${fileId}/void`).send({})
    expect(response.status, response.text).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
  })

  it('refuses to download a voided file (a voided file is not a live file)', async () => {
    await seedBankInstruction()
    const fileId = await generate()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'VOIDR02' })
    const voided = await hr.post(`/api/payments/files/${fileId}/void`).send({ reason_code_id: reasonCodeId })
    expect(voided.status, voided.text).toBe(201)

    const response = await hr.get(`/api/payments/files/${fileId}/export`)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PaymentFileUnavailable')
    expect(response.body.details.reason).toBe('voided')
  })

  it('refuses void to an account without the file-generate permission', async () => {
    await seedBankInstruction()
    const fileId = await generate()
    const { agent } = await app.asStaffWith([CHANNEL_WRITE])
    const response = await agent
      .post(`/api/payments/files/${fileId}/void`)
      .send({ reason_code_id: 'RC-NOT-NEEDED' })
    expect(response.status, response.text).toBe(403)
    expect(response.body.code).toBe('PermissionDenied')
  })
})
