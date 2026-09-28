import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import { objectStoreRoot } from '../../../src/platform/object-store/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_JULY,
  P5_PERIOD_MAY,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p5/payment-file-download.spec.ts` — P-10's «تصدير (تنزيل)», end to end.
 *
 * The defect this pins (QA Run 02, E2E-R02-010): `GET /payments/files/{id}/export`
 * answered `{storageKey, sha256, originalFilename}` as JSON, so the operator holding the
 * generated payment file could read a hash and never the CSV itself. The screen had no
 * file to hand the browser — only a row that said a file existed.
 *
 * Three properties, each with its own test:
 *   1. the route serves the EXACT stored bytes, as `attachment`, `text/csv`, under the
 *      name the store recorded;
 *   2. the digest is verified on read — the bytes' sha256 IS `payment_file.sha256` — and a
 *      missing or altered object is a typed 409, never bytes borrowed from somewhere else;
 *   3. `generate()` is scoped to the file's own month: a May file holds May's instructions
 *      and nothing from July (`payment_file.scope_ref` used to be recorded without ever
 *      narrowing the query).
 *
 * The bytes are produced by the REAL `generate()` against a real temp volume, so the file
 * row, the `stored_object` ledger and the bytes on disk are the three things the download
 * reassembles — a hand-written `stored_object` row would prove none of them refer to each
 * other.
 */

const CTX: WriteContext = {
  actorId: 'p5-payment-file-download',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-payment-file-download',
}

const GENERATE = 'disbursement.file.generate'
const READ = 'disbursement.instruction.read'

const IBAN = 'JO94CBJO0010000000000131000302'
const NET = '568.3300'

let objectRoot: string
let previousRoot: string | undefined
let personSeq = 0

beforeAll(async () => {
  previousRoot = process.env['TAJWAL_OBJECT_ROOT']
  objectRoot = await mkdtemp(join(tmpdir(), 'tajwal-payment-files-'))
  process.env['TAJWAL_OBJECT_ROOT'] = objectRoot
})

afterAll(async () => {
  if (previousRoot === undefined) delete process.env['TAJWAL_OBJECT_ROOT']
  else process.env['TAJWAL_OBJECT_ROOT'] = previousRoot
  await rm(objectRoot, { recursive: true, force: true })
})

/** The one normal bank instruction as the file writes it, byte for byte. */
function expectedBankCsv(accountName: string): Buffer {
  return Buffer.from(
    `bank_id,iban,account_name,amount\n"GATE-BANK","${IBAN}","${accountName}","568.33"\n`,
  )
}

async function seedBankInstruction(periodRef: string, accountName: string) {
  personSeq += 1
  const person = await seedPersonFixture({ n: 9100 + personSeq })
  const { id: settlementId } = await seedSettlementFixture({
    personId: person.id,
    periodRef,
    payslipIds: [`GATE-DOWNLOAD-${periodRef}`],
    gross: NET,
    deductions: '0.0000',
    net: NET,
    settled: true,
  })
  const { id: instructionId } = await seedPaymentInstructionFixture({
    settlementId,
    personId: person.id,
    channel: 'bank',
    channelData: { bank_id: 'GATE-BANK', iban: IBAN, account_name: accountName },
    status: 'normal',
  })
  return { personId: person.id, settlementId, instructionId }
}

async function fileRow(id: string): Promise<{ storage_key: string; sha256: string }> {
  const { rows } = await ownerPool().query<{ storage_key: string; sha256: string }>(
    'SELECT storage_key, sha256 FROM payment_file WHERE id = $1',
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`no payment_file ${id}`)
  return row
}

describe('gate p5 · the payment-file download serves verified bytes', () => {
  let app: TestApp
  let hr: Agent
  let fileId: string

  beforeEach(async () => {
    await seedBankInstruction(P5_PERIOD_MAY, 'WORKER')
    const file = await createPaymentFileService().generate(
      { scope: P5_PERIOD_MAY, channel: 'bank' },
      CTX,
    )
    fileId = file.id
    app = await createTestApp()
    hr = (await app.asStaffWith([GENERATE])).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('serves the exact stored bytes, as text/csv and an attachment under the stored name', async () => {
    const row = await fileRow(fileId)
    const response = await hr.get(`/api/payments/files/${fileId}/export`).responseType('blob')

    expect(response.status, response.text).toBe(200)
    const bytes = Buffer.from(response.body as Buffer)
    expect(bytes.equals(expectedBankCsv('WORKER')), 'the served bytes are not the file').toBe(true)
    // The digest the row records is the digest of what was served — the whole point of
    // verifying on read (the file is evidence of what a bank would receive).
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.sha256)

    expect(response.headers['content-type']).toContain('text/csv')
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    const disposition = response.headers['content-disposition'] as string
    expect(disposition).toContain('attachment;')
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(`payment-file-${fileId}.csv`)}`)
  })

  it('refuses the download to an account without the file-generate permission', async () => {
    const { agent } = await app.asStaffWith([READ])
    const response = await agent.get(`/api/payments/files/${fileId}/export`)
    expect(response.status, response.text).toBe(403)
    expect(response.body.code).toBe('PermissionDenied')
  })

  it('answers a typed 409 when the stored object is missing, never regenerating the CSV', async () => {
    const row = await fileRow(fileId)
    await ownerPool().query('DELETE FROM stored_object WHERE key = $1', [row.storage_key])

    const response = await hr.get(`/api/payments/files/${fileId}/export`)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PaymentFileUnavailable')
    expect(response.body.details.reason).toBe('missing')
  })

  it('answers a typed 409 when the stored bytes no longer match the recorded hash', async () => {
    const row = await fileRow(fileId)
    // Tamper the VOLUME, not the row: the bytes are what drifted, and the download must
    // notice rather than serve a file whose hash no longer describes it.
    await writeFile(join(objectStoreRoot(), row.storage_key), Buffer.from('tampered\n'))

    const response = await hr.get(`/api/payments/files/${fileId}/export`)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PaymentFileUnavailable')
    expect(response.body.details.reason).toBe('hash_mismatch')
  })
})

describe('gate p5 · a payment file holds only its own scope month', () => {
  it('generating a May file files May instructions and leaves July untouched', async () => {
    const may = await seedBankInstruction(P5_PERIOD_MAY, 'MAY-WORKER')
    const july = await seedBankInstruction(P5_PERIOD_JULY, 'JULY-WORKER')

    const file = await createPaymentFileService().generate(
      { scope: P5_PERIOD_MAY, channel: 'bank' },
      CTX,
    )

    expect(file.instruction_count, 'the July instruction leaked into the May file').toBe(1)
    const { rows } = await ownerPool().query<{ id: string; payment_file_id: string | null }>(
      'SELECT id, payment_file_id FROM payment_instruction WHERE id = ANY($1::text[])',
      [[may.instructionId, july.instructionId]],
    )
    const filed = new Map(rows.map((row) => [row.id, row.payment_file_id]))
    expect(filed.get(may.instructionId), 'the May instruction is not in the file').toBe(file.id)
    expect(filed.get(july.instructionId), 'the July instruction was filed into a May file').toBe(null)

    const downloaded = await readFile(join(objectStoreRoot(), (await fileRow(file.id)).storage_key))
    const text = downloaded.toString('utf8')
    expect(text).toContain('MAY-WORKER')
    expect(text, 'the July instruction leaked into the May file contents').not.toContain('JULY-WORKER')
  })
})
