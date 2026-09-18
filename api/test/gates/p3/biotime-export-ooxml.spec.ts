import type { ImportRerunResult } from '@tajwal/contracts'
import type { Agent } from 'supertest'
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
import { BIOTIME_COLUMNS } from '../../../src/operations/attendance/ingestion/biotime-export.parser.js'

/**
 * P3-T35 — the `biotime_export` OOXML reader (PD-444). The orchestrator's falsifier, written
 * FIRST (ORCHESTRATION §1: tests before briefs).
 *
 * ## Why this file exists
 *
 * `gate.md` §3 item 1 says «T-5: upload `Transaction_July_2026.xlsx`», and `spec.md` §2.2 says the
 * importer «parses the exact schema observed in `Transaction_July_2026.xlsx`» — a WORKBOOK. The
 * P3-T22 gate run (13 Sep 2026) found that the landed `biotime_export` path is text-only:
 * `parseImportFile()` decodes the upload as UTF-8 and the OOXML zip bytes read as «row 2: a punch
 * before any employee header», 0 rows inserted. Only a hand-converted text file passed. PD-444
 * rules that the workbook IS the customer's format: an `.xlsx` upload under `source_kind =
 * biotime_export` is read with the SheetJS CE dependency P3-T23 already landed (PD-340), each
 * worksheet row becoming the line the text parser already understands, so cleaning, pairing and
 * every count downstream are the ONE landed pipeline — no second parser.
 *
 * ## The checks of ORCHESTRATION §2.5 A
 *
 * RED FOR THE RIGHT REASON: today `POST /imports` with these bytes answers a batch whose status
 * is `failed` (the text parser's `batch_error` on the zip's first line) — CASE 1 asserts
 * `completed` and the counts, so it is red on the writer's verdict, never on a fixture error.
 *
 * REACHES THE WRITER: the workbook crosses the real multipart route, then `POST /imports/{id}/rerun
 * {reparse: true}` re-reads the stored object through the batch's OWN source_kind parser
 * (PD-318, PD-341). No batch, punch or warning is fixture-written; the device, person, contract
 * and identifier are the SUBJECTS.
 *
 * GOLDEN INDEPENDENT OF THE SUT: every number below is arithmetic over the workbook this file
 * builds — 10 used rows (title, window, header A, columns, 2 punches, blank, header B, columns,
 * 1 punch = 10; see `fabricatedRows`), 3 punches, 2 badges — and the corpus's own
 * `extract.py:225-300` reading, which this reader must reproduce (the July workbook: 1,708 used
 * rows, 1,560 punches, 37 badges — `TRANSACTION_JULY.expected`, PD-130). Not the parser.
 *
 * NEGATIVE CONTROLS: CASE 2 is the PD-105 trap — employee B's header reads `Position:
 * Position[1]` (the real workbook's row 140); a reader that fed the section header through a CSV
 * splitter would lose the badge on the comma inside the name and a reader that ported
 * `biotime_analysis.py`'s regex would fold B's punch into A's stream. Either way `raw_badge`
 * distinct count is 1, not 2. CASE 3 is an eleventh used column on every data row: the landed L9
 * refusal must fire through the workbook path too (a reader that only serialised the first ten
 * columns would silently drop it). CASE 4 is a workbook whose A1 is not `Transaction`: loud, no punches (`extract.py:239`). CASE 5 is the text-path control.
 *
 * TENANCY: no new route. `POST /imports` and `/rerun` keep their landed probes
 * (`import-rerun.spec.ts`, `tenancy-probe.spec.ts`).
 *
 * BOUNDARY (PD-162/PD-340): the workbook is fabricated in memory; the raw customer workbook is
 * never read here. The gate walk (§3 item 1) is where the real file is uploaded, by hand.
 */

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-05'
const DEVICE_SERIAL = 'T35-OOXML-DEV-01'
const DEVICE_NAME = 'Karaj'
const BADGE_A = '3510'
const BADGE_B = '3513'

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
    warnings?: Array<{ code: string; source_row_no?: number | null }>
  }
}

/** One punch row in `BIOTIME_COLUMNS` order — the export's own ten cells. */
function punch(date: string, time: string, state: 'Check In' | 'Check Out'): string[] {
  return [date, time, state, 'N/A', 'N/A', '', '', DEVICE_SERIAL, DEVICE_NAME, 'Device']
}

/**
 * The export's shape, verbatim from the July workbook's first rows (`spec.md` §2.2): the title,
 * the window line with its `00:00:00`/`23:59:59` clocks, a section header in column A ONLY, the
 * ten column headers, punches in DESCENDING date order, a blank spacer row, the next section.
 * Employee B's header is the `Position: Position[1]` variant (PD-105). Ten used rows.
 */
function fabricatedRows(): string[][] {
  return [
    ['Transaction'],
    ['From  2026-08-01 00:00:00  To  2026-09-01 23:59:59'],
    [`Employee: Fixture A Alpha,,Male [${BADGE_A}]  Position: [] Department: قسم الاختبار[1]`],
    [...BIOTIME_COLUMNS],
    punch(ENTRY_DATE, '15:05', 'Check Out'),
    punch(ENTRY_DATE, '07:02', 'Check In'),
    [],
    [`Employee: Fixture B Beta,,Male [${BADGE_B}]  Position: Position[1] Department: قسم الاختبار[1]`],
    [...BIOTIME_COLUMNS],
    punch(ENTRY_DATE, '07:10', 'Check In'),
  ]
}

function workbookBytes(rows: string[][]): Buffer {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  XLSX.utils.book_append_sheet(workbook, sheet, '20260804')
  return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }))
}

/** The ten rows, as `extract.py` would count them: `ws.max_row` of the used range. */
const FABRICATED_USED_ROWS = 10
const FABRICATED_PUNCHES = 3

async function seedWorld() {
  const org = await seedOrgFixture()
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  const a = await seedPersonFixture({ n: 35, nameAr: 'عامل ملف إكسل أ' })
  const b = await seedPersonFixture({ n: 36, nameAr: 'عامل ملف إكسل ب' })
  const contracts = await Promise.all([
    seedContractFixture({ n: 35, personId: a.id, siteId: org.siteId, departmentId: org.openDepartmentId }),
    seedContractFixture({ n: 36, personId: b.id, siteId: org.siteId, departmentId: org.openDepartmentId }),
  ])
  await seedRosterCoverFixture({ contractIds: contracts.map((c) => c.id), period: PERIOD, hours: 8 })
  await seedIdentifierFixture({ n: 35, personId: a.id, kind: 'biotime_id', value: BADGE_A, scopeSiteId: org.siteId, scopeDeviceSerial: null })
  await seedIdentifierFixture({ n: 36, personId: b.id, kind: 'biotime_id', value: BADGE_B, scopeSiteId: org.siteId, scopeDeviceSerial: null })
  return { org, device, contractA: contracts[0], contractB: contracts[1] }
}

async function upload(agent: Agent, deviceId: string, bytes: Buffer, filename: string) {
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'biotime_export')
    .field('device_id', deviceId)
    .attach('file', bytes, filename)
  return { response, body: response.body as ImportPostBody }
}

async function punchesOf(batchId: string) {
  const { rows } = await ownerPool().query<{
    raw_badge: string
    source_row_no: number
    punch_state: string
    punched_at_local: string
    device_serial: string
  }>(
    `SELECT raw_badge, source_row_no, punch_state, device_serial,
            to_char(punched_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM-DD"T"HH24:MI') AS punched_at_local
       FROM punch_event
      WHERE import_batch_id = $1
      ORDER BY punched_at, punch_state`,
    [batchId],
  )
  return rows
}

describe('biotime_export accepts the OOXML workbook — P3-T35 (PD-444; spec §2.2; gate §3 item 1)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('CASE 1 — an .xlsx upload is parsed row for row like the text export: the window, both sections, every punch, physical_rows = the used rows; reparse re-reads the stored workbook', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()

    const { response, body } = await upload(agent, world.device.id, workbookBytes(fabricatedRows()), 'Transaction_Fixture.xlsx')
    expect(response.status, response.text).toBe(201)
    expect(body.result).toBe('accepted')
    expect(body.batch?.source_kind).toBe('biotime_export')
    expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
    expect(body.batch?.physical_rows, 'the used worksheet rows, blank spacer included (PD-130/PD-341)').toBe(FABRICATED_USED_ROWS)
    expect(body.batch?.row_count, 'three punch rows').toBe(FABRICATED_PUNCHES)
    expect(body.batch?.inserted_count).toBe(FABRICATED_PUNCHES)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')

    const { rows: batch } = await ownerPool().query<{ window_start: string | null; window_end: string | null }>(
      `SELECT window_start::text AS window_start, window_end::text AS window_end FROM import_batch WHERE id = $1`,
      [batchId],
    )
    expect(batch[0], 'the row-2 window line is read off the workbook').toEqual({ window_start: '2026-08-01', window_end: '2026-09-01' })

    const punches = await punchesOf(batchId)
    expect(punches).toEqual([
      { raw_badge: BADGE_A, source_row_no: 6, punch_state: 'check_in', punched_at_local: `${ENTRY_DATE}T07:02`, device_serial: DEVICE_SERIAL },
      { raw_badge: BADGE_B, source_row_no: 10, punch_state: 'check_in', punched_at_local: `${ENTRY_DATE}T07:10`, device_serial: DEVICE_SERIAL },
      { raw_badge: BADGE_A, source_row_no: 5, punch_state: 'check_out', punched_at_local: `${ENTRY_DATE}T15:05`, device_serial: DEVICE_SERIAL },
    ])

    // The one pipeline: A's descending in/out paired and attributed on the entry day.
    const { rows: records } = await ownerPool().query<{ device_seconds: number }>(
      `SELECT device_seconds FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractA.id, ENTRY_DATE],
    )
    expect(records[0]?.device_seconds, '07:02 → 15:05 from the workbook cells').toBe((15 * 60 + 5 - (7 * 60 + 2)) * 60)

    // Reparse: the stored bytes are the workbook, and the batch's own source_kind reads them again.
    const rerun = await agent
      .post(`/api/imports/${batchId}/rerun`)
      .send({ reason: 'إعادة تحليل ملف بايوتايم بصيغة إكسل', reparse: true })
    expect(rerun.status, rerun.text).toBe(200)
    const reparsed = rerun.body as ImportRerunResult
    expect(reparsed.reparsed).toBe(true)
    expect(reparsed.batch.status, reparsed.batch.error ?? '').toMatch(/^completed/)
    expect(reparsed.batch.physical_rows).toBe(FABRICATED_USED_ROWS)
    expect(reparsed.batch.row_count).toBe(FABRICATED_PUNCHES)
    expect(reparsed.batch.inserted_count, 'natural-key no-op on the three existing punches').toBe(FABRICATED_PUNCHES)
    expect((await punchesOf(batchId)).length).toBe(FABRICATED_PUNCHES)
  })

  it('CASE 2 — the PD-105 trap: a `Position: Position[1]` header with a comma inside the name still opens its OWN section, so the batch carries two distinct badges', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const { response, body } = await upload(agent, world.device.id, workbookBytes(fabricatedRows()), 'Transaction_Fixture.xlsx')
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    const { rows } = await ownerPool().query<{ raw_badge: string; n: string }>(
      `SELECT raw_badge, count(*)::text AS n FROM punch_event WHERE import_batch_id = $1 GROUP BY raw_badge ORDER BY raw_badge`,
      [batchId],
    )
    expect(rows, 'B is not folded into A (PD-105); A keeps both sides').toEqual([
      { raw_badge: BADGE_A, n: '2' },
      { raw_badge: BADGE_B, n: '1' },
    ])
  })

  it('CASE 3 — an eleventh used column on every punch row is the L9 refusal through the workbook path: the batch fails naming the column, nothing is inserted', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const rows = fabricatedRows().map((row) => (row.length === BIOTIME_COLUMNS.length && row[0] !== 'Date' ? [...row, '6.3'] : row))
    const { response, body } = await upload(agent, world.device.id, workbookBytes(rows), 'Transaction_Wide.xlsx')
    expect(response.status, response.text).toBe(201)
    expect(body.batch?.status).toBe('failed')
    expect(body.batch?.error ?? '', 'the L9 message names the undeclared value').toContain('6.3')
    expect(body.batch?.inserted_count ?? 0).toBe(0)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    expect((await punchesOf(batchId)).length).toBe(0)
  })

  it('CASE 4 — a workbook whose A1 is not `Transaction` (an empty sheet, a wrong export) fails loudly naming the title check, with no punches — never a silent empty success', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    // `extract.py:239` checks the title row before anything else; the reader keeps that gate.
    const wrong = workbookBytes([['Attendance Summary'], ['nothing the importer knows']])
    const { response, body } = await upload(agent, world.device.id, wrong, 'Not_A_Transaction.xlsx')
    expect(response.status, response.text).toBe(201)
    expect(body.batch?.status).toBe('failed')
    expect(body.batch?.error ?? '', 'the refusal names what row 1 had to be').toContain('Transaction')
    expect(body.batch?.inserted_count ?? 0).toBe(0)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    expect((await punchesOf(batchId)).length).toBe(0)
  })

  it('CASE 5 — control: the SAME rows as UTF-8 text under biotime_export still take the text path (the byte sniff is a dispatch, not a replacement)', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const text = fabricatedRows()
      .map((row) => (row.length <= 1 ? (row[0] ?? '') : row.join(',')))
      .join('\n')
    const { response, body } = await upload(agent, world.device.id, Buffer.from(text, 'utf8'), 'Transaction_Fixture.txt')
    expect(response.status, response.text).toBe(201)
    expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
    expect(body.batch?.physical_rows).toBe(FABRICATED_USED_ROWS)
    expect(body.batch?.row_count).toBe(FABRICATED_PUNCHES)
    expect(body.batch?.inserted_count).toBe(FABRICATED_PUNCHES)
  })
})
