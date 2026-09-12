import type { ImportRerunResult } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import {
  FILO_HEADER,
  FILO_SHEET_NAME,
} from '../../../src/operations/attendance/ingestion/filo-xls.parser.js'

/**
 * The fabricated-byte end-to-end falsifier P3-T34 requires, written by the orchestrator
 * before implementation (tasks.md P3-T34; PD-341).
 *
 * RED FOR THE RIGHT REASON: the landed `upload()` still throws its explicit “no parser yet”
 * error for `source_kind = 'filo_xls'`; after that seam is wired, the same case reaches the
 * landed PD-321 `reparse` 422 and forces that stale refusal to be settled too.
 *
 * REACHES THE WRITER: no import batch or punch is fixture-written. The BIFF8 bytes cross the
 * real multipart `POST /imports`, then `POST /imports/{id}/rerun` re-reads the stored object.
 * The selected device and identity/roster subjects are fixtures; every asserted batch/punch
 * column is written by those two production calls.
 *
 * GOLDEN INDEPENDENT OF THE SUT: the workbook below contains exactly two physical worksheet
 * rows (one header plus one data row). That one data row has both sides, so it is one parsed
 * source row and two punch events: physical_rows 2, row_count 1, inserted_count 2. The
 * expected clocks, states, source row number and device serial are literals from the input.
 *
 * NEGATIVE CONTROL: the three counts are deliberately all different. Counting punches as
 * physical rows yields 2/1/2 only by accident on physical_rows; counting data rows only yields
 * 1, and counting the header as a parsed row yields row_count 2. Reparse must preserve all
 * three and must not grow inserted_count because the natural keys already exist.
 *
 * BOUNDARY: this test fabricates a tiny workbook in memory. It never reads or copies the raw
 * customer workbook (PD-162/PD-340).
 */

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-05'
const BADGE = 'T34-910'
const DEVICE_SERIAL = 'T34-FILO-DEVICE-01'

type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    id?: string
    source_kind?: string
    status?: string
    error?: string | null
    row_count?: number
    physical_rows?: number
    inserted_count?: number
  }
}

function fabricatedFiloWorkbook(): Buffer {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    [...FILO_HEADER],
    [BADGE, 'عامل', 'فيلو', 'T34-D', 'قسم الاختبار', ENTRY_DATE, 'Wednesday', '07:02', '15:05', '08:03'],
  ])
  XLSX.utils.book_append_sheet(workbook, sheet, FILO_SHEET_NAME)
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'biff8' }))
}

async function seedWorld() {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: 34, nameAr: 'عامل ملف فيلو' })
  const contract = await seedContractFixture({
    n: 34,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, {
    siteId: org.siteId,
    connection: 'client_device',
  })
  await seedIdentifierFixture({
    n: 34,
    personId: person.id,
    kind: 'client_badge',
    value: BADGE,
    scopeDeviceSerial: DEVICE_SERIAL,
    scopeSiteId: null,
  })
  return { device }
}

describe('FILO BIFF8 production upload and reparse — P3-T34 (PD-341)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('uploads fabricated BIFF8 bytes with the selected device and reparses the stored file without conflating physical rows, source rows, and punches', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const bytes = fabricatedFiloWorkbook()

    const upload = await agent
      .post('/api/imports')
      .field('source_kind', 'filo_xls')
      .field('device_id', world.device.id)
      .attach('file', bytes, 't34-fabricated.xls')
    expect(upload.status, upload.text).toBe(201)
    const created = upload.body as ImportPostBody
    expect(created.result).toBe('accepted')
    expect(created.batch?.source_kind).toBe('filo_xls')
    expect(created.batch?.status, created.batch?.error ?? '').toMatch(/^completed/)
    expect(created.batch?.physical_rows, 'header + one used data row').toBe(2)
    expect(created.batch?.row_count, 'one source data row, although it has two sides').toBe(1)
    expect(created.batch?.inserted_count, 'the both-sided row emits two punches').toBe(2)
    const batchId = created.batch?.id
    if (!batchId) throw new Error('FILO upload returned no batch id')

    const { rows: punches } = await ownerPool().query<{
      device_serial: string
      source_row_no: number
      punch_state: string
      punched_at_local: string
      data_source: string
    }>(
      `SELECT device_serial, source_row_no, punch_state,
              to_char(punched_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI') AS punched_at_local,
              data_source
         FROM punch_event
        WHERE import_batch_id = $1
        ORDER BY punched_at, punch_state`,
      [batchId],
    )
    expect(punches).toEqual([
      {
        device_serial: DEVICE_SERIAL,
        source_row_no: 2,
        punch_state: 'check_in',
        punched_at_local: `${ENTRY_DATE}T07:02`,
        data_source: 'filo',
      },
      {
        device_serial: DEVICE_SERIAL,
        source_row_no: 2,
        punch_state: 'check_out',
        punched_at_local: `${ENTRY_DATE}T15:05`,
        data_source: 'filo',
      },
    ])

    const rerun = await agent
      .post(`/api/imports/${batchId}/rerun`)
      .send({ reason: 'إعادة تحليل ملف فيلو بعد تثبيت القارئ', reparse: true })
    expect(rerun.status, rerun.text).toBe(200)
    const reparsed = rerun.body as ImportRerunResult
    expect(reparsed.reparsed).toBe(true)
    expect(reparsed.batch.id).toBe(batchId)
    expect(reparsed.batch.status, reparsed.batch.error ?? '').toMatch(/^completed/)
    expect(reparsed.batch.physical_rows).toBe(2)
    expect(reparsed.batch.row_count).toBe(1)
    expect(reparsed.batch.inserted_count, 'natural-key no-op on the two existing punches').toBe(2)

    const { rows: after } = await ownerPool().query<{ count: string; serials: string[] }>(
      `SELECT count(*)::text AS count, array_agg(DISTINCT device_serial ORDER BY device_serial) AS serials
         FROM punch_event WHERE import_batch_id = $1`,
      [batchId],
    )
    expect(after[0]).toEqual({ count: '2', serials: [DEVICE_SERIAL] })
  })
})
