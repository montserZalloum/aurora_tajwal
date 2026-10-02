import type { GridResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * THE FALSIFIER FOR P3-T24 + P3-T24b + P3-T24c (tasks.md rows 116, 128, 129; PD-179's shape —
 * red today for the right reason, green once the lane lands). Written by the orchestrator
 * BEFORE the lane dispatches (PD-191, ORCHESTRATION §2.5 A).
 *
 * ## What is dead today, with citations
 *
 *   · **PD-176 / STATUS.md:394 («present, green and dead»)**: `upload()`
 *     (`ingestion/import.service.ts`) returns from `ingest()` at STATION A and never calls
 *     `resolve()` → `clean()` → `pair()`. Every landed spec that exercises those stations
 *     (`c1:272,296`, `c2:231`) calls them SEPARATELY after `ingest()`, which is exactly why
 *     PD-176 put the call site in `upload()`, past where `ingest()` returns — and why nothing
 *     drives it today.
 *   · **PD-167**: the order is fixed by the schema — resolve, then clean, then pair
 *     (`0300`'s own `cleaning_action.run_no` comment). This file asserts the OUTCOME of that
 *     order (a `punch_pair` exists for the batch), never the mechanism.
 *   · **STATUS.md:196-198 / PD-250**: `attribute(pairId)` and `payable(recordId)` (barrel
 *     `index.ts:370, :401`) have NO production caller — «the automatic path produces no
 *     `attendance_record` at all and the grid reads 0.0 hours until they land». Each opens its
 *     OWN `inTransaction`, so a lane wiring them inside `upload()`'s transaction must either
 *     call them after the pairs are committed or give them a transaction-taking variant; this
 *     file does not care which, it reads the rows.
 *   · **PD-237**: `payable()`'s `recordId` is TRUSTED — a station, not a request. The lane's
 *     caller passes the id `attribute()` just returned, never a path id.
 *   · **PD-172**: a rerun has no legal way to retire surplus pairs. This file pins the ONE
 *     rerun shape that needs no retirement — a byte-identical duplicate — and asserts it runs
 *     no station a second time.
 *
 * ## The six §2.5 A checks, one line each
 *
 *   1. RED FOR THE RIGHT REASON — case 1 fails on `punch_pair` count 0 (nothing calls
 *      `pair()`), then on a missing `attendance_record`; never a 404, never a fixture error.
 *   2. REACHES THE WRITER — the fixture seeds the SUBJECT (a person, a badge, a contract, a
 *      roster cover, a device, a CSV file); every `punch_pair`, `attendance_record` and
 *      `payable_seconds` asserted is written by the pipeline under test, through `POST /imports`.
 *   3. GOLDEN NOT FROM THE SUT — `DEVICE_SECONDS` is arithmetic on the file's own two times
 *      (07:02 → 15:05 = 8 h 3 min = 28,980 s), never read off the pair the SUT wrote.
 *   4. NEGATIVE CONTROL REACHABLE — case 2's «no station runs twice» is measured on counts
 *      that case 1 has just proved non-zero (the guard asserts them non-zero first, so a
 *      0 == 0 comparison cannot pass vacuously once case 1 is green).
 *   5. PINS SOURCED — 201/200 (`import-biotime-idempotent.spec.ts`'s header, the interceptor
 *      doc); `duplicate` (`spec.md` §2.2); `source_flag = 'آلي'` (`0301:50-51`); the cover
 *      07:00-15:00 (`p2/index.ts:345`, SH-D8).
 *   6. TENANCY — case 3 uploads the same shape as `asStaffOf(second.id)` into a world seeded
 *      entirely inside entity 2 and asserts every row the pipeline writes carries
 *      `second.id`, while entity 1's rows are untouched (PD-231/PD-232's class).
 *
 * ## Added after the P3-T24 lane's review (PD-284, PD-285; 7 Sep 2026)
 *
 *   · CASE 1 now reads the 201 BODY as the RE-READ batch (PD-285, INV-9): `cleaning_report.
 *     punch_events_inserted` is written only by `cleaning.engine.ts`, so it is the one thing
 *     that proves `clean()` ran on a file that yields zero cleaning actions (case 2's
 *     before/after action count was 0 == 0 and proved nothing — the review's dead-green
 *     finding); `pairs_created` is `pairing.service.ts:315-323`'s; `quarantined_count` is the
 *     pass PD-285 makes the pipeline write.
 *   · CASE 4 (PD-285, INV-18): a badge nobody owns is `quarantined` / `unknown_badge`, raises
 *     exactly ONE open `unknown_badge` item (subject `{raw_badge, device_serial, period}`,
 *     `queue.ts:118, :190` — one per subject, not per punch), is counted in
 *     `quarantined_count`, and produces no record. The lane's first cut filtered such pairs out
 *     at `person_id IS NOT NULL` with no ticket — the silent drop INV-18 forbids.
 *   · CASE 5 (PD-284): resolve's `on` must come from the KEPT stream. The review's input, one
 *     badge: `31 Jul 20:00 IN` (A), `1 Aug 02:00 IN` (B), `1 Aug 02:00:30 OUT` (C), `1 Aug 07:00
 *     OUT` (D), under the template defaults (duplicate 3 min, noise 5 min, span 20 h, window
 *     20 h — `grace_policy.ts:61-67`): B and C are a noise pair and are discarded, `pair()`
 *     forms (A, D) with entry date 31 Jul; a resolve pass run over the UNCLEANED stream lets C
 *     close A and dates D as an orphan on 1 Aug. The golden dates are the review's, never the
 *     SUT's. (The catch block around the stations is still unasserted — reachable only by
 *     fault injection; owed, not written.)
 *   · CASE 6 (P3-T25): a real upload can need a discarded-noise check-in as the opening
 *     event of the next roster-assisted shift. Resolution must therefore cover every event
 *     the roster-aware pairer can rescue, while CASE 5 continues to prove that ordinary
 *     mid-shift noise stays discarded. The case pins the rescued events' identity/date, both
 *     roster-window pairs, both audit verdicts, and the full duration reaching the record.
 *
 * GUC note: `payable()` sets `tajwal.payable_recompute` with `is_local = true`
 * (`payable.service.ts`'s `setPayableRecomputeSql`), so it cannot outlive the transaction;
 * a cross-connection read from `ownerPool()` cannot observe it either way, and no assertion
 * pretends to. The trigger `attendance_payable_only_by_layer()` is what makes a leaked GUC
 * visible — as a 23514 on the NEXT write — and case 2's second upload would surface that.
 */

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-05'
const IN_TIME = '07:02'
const OUT_TIME = '15:05'
/** 07:02 → 15:05, in seconds, from the file's own two times — never from the pair. */
const DEVICE_SECONDS = (15 * 60 + 5 - (7 * 60 + 2)) * 60
const BADGE = '910'
const DEVICE_SERIAL = 'E2E-PIPE-DEV-01'
const DEVICE_SERIAL_E2 = 'E2E-PIPE-DEV-E2'
/** CASE 4: a badge no `person_identifier` anywhere claims. */
const UNKNOWN_BADGE = '911'
/** CASE 5 (PD-284): the review's four punches, and the dates they must resolve to. */
const NIGHT_IN_DATE = '2026-07-31'
const NIGHT_OUT_DATE = '2026-08-01'
const NIGHT_PUNCHES = [
  { date: NIGHT_IN_DATE, time: '20:00', punch_state: 'Check In' },
  { date: NIGHT_OUT_DATE, time: '02:00', punch_state: 'Check In' },
  { date: NIGHT_OUT_DATE, time: '02:00:30', punch_state: 'Check Out' },
  { date: NIGHT_OUT_DATE, time: '07:00', punch_state: 'Check Out' },
] as const

type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: {
    id?: string
    status?: string
    error?: string | null
    inserted_count?: number
    quarantined_count?: number
    cleaning_report?: { punch_events_inserted?: number; pairs_created?: number; punches_quarantined?: number }
  }
}

type QuarantinedReportBody = {
  totals: { punches_quarantined: number }
  quarantined_total_row_count: number
  quarantined: Array<{ review_item_id: string | null; review_item_subject: string | null }>
}

type RecordRow = {
  id: string
  legal_entity_id: string
  punch_pair_id: string | null
  device_seconds: number
  payable_seconds: number
  source_flag: string
  times_unknown: boolean
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, params)
  return Number(rows[0]?.n ?? 0)
}

async function pairCountForBatch(batchId: string): Promise<number> {
  return count('SELECT count(*)::text AS n FROM punch_pair WHERE import_batch_id = $1', [batchId])
}

async function cleaningActionCountForBatch(batchId: string): Promise<number> {
  return count('SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1', [batchId])
}

async function recordFor(contractId: string, entryDate: string): Promise<RecordRow | undefined> {
  const { rows } = await ownerPool().query<RecordRow>(
    `SELECT id, legal_entity_id, punch_pair_id, device_seconds, payable_seconds, source_flag, times_unknown
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, entryDate],
  )
  return rows[0]
}

async function recordCountInEntity(legalEntityId: string): Promise<number> {
  return count('SELECT count(*)::text AS n FROM attendance_record WHERE legal_entity_id = $1', [legalEntityId])
}

function csvFor(serial: string) {
  return buildCsvUploadFixture([
    { biotime_id: BADGE, date: ENTRY_DATE, time: IN_TIME, punch_state: 'Check In', serial },
    { biotime_id: BADGE, date: ENTRY_DATE, time: OUT_TIME, punch_state: 'Check Out', serial },
  ])
}

async function postImport(agent: Agent, deviceId: string, file: ReturnType<typeof csvFor>) {
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  return { response, body: response.body as ImportPostBody }
}

/** One person, one badge scoped to the site (PD-133), one contract in the open department,
 *  roster-covered for the month on the 8 h office shift, and a pull device at the same site. */
async function seedEntityOneWorld() {
  const org = await seedOrgFixture()
  const worker = await seedPersonFixture({ n: 1, nameAr: 'عامل خط الاستيراد' })
  const contract = await seedContractFixture({
    n: 1,
    personId: worker.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedIdentifierFixture({
    n: 1,
    personId: worker.id,
    kind: 'biotime_id',
    value: BADGE,
    scopeSiteId: org.siteId,
    scopeDeviceSerial: null,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, worker, contract, device }
}

describe('ingestion-pipeline-end-to-end — the falsifier for P3-T24 / T24b / T24c (PD-176, PD-167, PD-250, STATUS.md:196-198)', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    // Case 3 leaves an employment_contract on entity 2's department; `second.cleanup()`
    // deletes departments and would trip the FK, and `setup.ts`'s `ensureReferenceData`
    // sweep would then fail for the NEXT file on this database. Empty the business tables
    // first, as `beforeEach` does between tests.
    await truncateAll()
    await second?.cleanup()
    await app?.close()
  })

  it('fixture truth: the world starts with no pair, no record, and a device at the contract\'s site (GREEN, no pipeline involved)', async () => {
    const world = await seedEntityOneWorld()
    expect(await recordFor(world.contract.id, ENTRY_DATE)).toBeUndefined()
    const { rows } = await ownerPool().query<{ site_id: string }>('SELECT site_id FROM device WHERE id = $1', [
      world.device.id,
    ])
    expect(rows[0]?.site_id, 'PD-133: the badge is site-scoped, so the device must sit at that site').toBe(
      world.org.siteId,
    )
    expect(DEVICE_SECONDS).toBe(28_980)
  })

  it('CASE 1 — one real POST /imports pairs (T24), attributes (T24b) and pays (T24c) the day, and the grid reads it — RED: nothing calls the stations from upload()', async () => {
    const world = await seedEntityOneWorld()
    const { agent } = await app.asStaff()

    const { response, body } = await postImport(agent, world.device.id, csvFor(DEVICE_SERIAL))
    expect(response.status, response.text).toBe(201)
    expect(body.result).toBe('accepted')
    expect(body.batch?.status, body.batch?.error ?? '').toMatch(/^completed/)
    expect(body.batch?.inserted_count, 'both rows of the file inserted as punch events').toBe(2)
    const batchId = body.batch?.id
    expect(batchId).toEqual(expect.any(String))
    if (!batchId) return

    // PD-285 / INV-9 — the 201 body is the batch RE-READ after the last station, never the
    // snapshot `ingest()` returned: `punch_events_inserted` is written only by
    // `cleaning.engine.ts` (the proof `clean()` ran on a file with zero cleaning actions),
    // `pairs_created` by `pairing.service.ts:315-323`, `quarantined_count` by the resolve pass.
    expect(body.batch?.cleaning_report?.punch_events_inserted, 'clean() ran and the body is the re-read row').toBe(2)
    expect(body.batch?.cleaning_report?.pairs_created ?? 0, 'pair() ran and the body reports it').toBeGreaterThanOrEqual(1)
    expect(body.batch?.quarantined_count, 'a fully-resolved file quarantines nothing').toBe(0)

    // T24 — station B ran: the two punches became one pair for THIS batch.
    expect(
      await pairCountForBatch(batchId),
      'PD-176: upload() must run resolve → clean → pair past ingest(); today it runs none of them',
    ).toBeGreaterThanOrEqual(1)

    // T24b — station C ran: the pair was attributed to the sole active contract.
    const record = await recordFor(world.contract.id, ENTRY_DATE)
    expect(record, 'STATUS.md:196-198 — the automatic path must produce an attendance_record').toBeDefined()
    if (!record) return
    // PD-239 (DECISIONS.md:511): the record NEVER carries a single `punch_pair_id` — a two-pair
    // day has no single pair, so `record-upsert.ts` leaves the column null and the day-grain
    // readers take a lateral MIN/MAX over the day's pairs. The first cut of this line asserted
    // `.not.toBeNull()`; the P3-T24 lane refused it under PD-190 with the ruling cited, and was
    // right. The device origin is pinned by `source_flag` and `times_unknown` below instead.
    expect(record.punch_pair_id, 'PD-239 — no single pair id on a day-grain record').toBeNull()
    expect(record.times_unknown).toBe(false)
    expect(record.source_flag, '0301:50-51 — the automatic source flag').toBe('آلي')
    expect(record.device_seconds, 'Σ of the day\'s pairs — 07:02 → 15:05').toBe(DEVICE_SECONDS)
    expect(record.legal_entity_id).toBe(await defaultLegalEntityId())

    // T24c — station D ran: payable moved off 0301's DEFAULT 0 through the layer.
    expect(record.payable_seconds, 'PD-250 / PD-237 — payable() called on the id attribute() returned').toBeGreaterThan(0)

    // The proof STATUS.md:196-198 asks for: the grid, live and scoped, reports the hours.
    const grid = await agent.get('/api/attendance/grid').query({ department: world.org.openDepartmentId, period: PERIOD })
    expect(grid.status, grid.text).toBe(200)
    const gridBody = grid.body as GridResponse
    const row = gridBody.groups.flatMap((g) => g.rows).find((r) => r.employment_contract_id === world.contract.id)
    expect(row, 'the contract renders in its department').toBeDefined()
    if (!row) return
    const cell = row.cells[Number(ENTRY_DATE.slice(-2)) - 1]
    expect(cell?.hours, 'INV-7: a recorded day is never a blank cell').not.toBeNull()
    expect(Number(row.totals.actual), 'the grid must not read 0.0 hours for an imported day').toBeGreaterThan(0)
  })

  it('CASE 2 — the byte-identical file again answers duplicate and runs NO station twice: pair, cleaning_action and record counts hold (PD-172, PD-176) — RED until case 1 is green (the guard refuses a vacuous 0 == 0)', async () => {
    const world = await seedEntityOneWorld()
    const { agent } = await app.asStaff()
    const file = csvFor(DEVICE_SERIAL)

    const first = await postImport(agent, world.device.id, file)
    expect(first.response.status, first.response.text).toBe(201)
    const batchId = first.body.batch?.id
    if (!batchId) throw new Error('first upload named no batch')

    const pairsAfterFirst = await pairCountForBatch(batchId)
    const actionsAfterFirst = await cleaningActionCountForBatch(batchId)
    const recordsAfterFirst = await recordCountInEntity(await defaultLegalEntityId())
    // The guard: a station that never ran leaves 0, and 0 == 0 proves nothing about reruns.
    expect(pairsAfterFirst, 'case 1\'s own fact, re-asserted so this case cannot pass vacuously').toBeGreaterThanOrEqual(1)
    expect(recordsAfterFirst).toBeGreaterThanOrEqual(1)

    const again = await postImport(agent, world.device.id, file)
    expect(again.response.status, again.response.text).toBe(200)
    expect(again.body.result, 'spec.md §2.2 — the same file twice is the SAME batch').toBe('duplicate')
    expect(again.body.batch?.id).toBe(batchId)

    expect(await pairCountForBatch(batchId), 'a duplicate upload pairs nothing again').toBe(pairsAfterFirst)
    expect(await cleaningActionCountForBatch(batchId), 'a duplicate upload cleans nothing again').toBe(actionsAfterFirst)
    expect(await recordCountInEntity(await defaultLegalEntityId()), 'a duplicate upload attributes nothing again').toBe(
      recordsAfterFirst,
    )
  })

  it('CASE 3 — the same shape uploaded by an entity-2 session writes every row into entity 2 and touches nothing in entity 1 (PD-231/PD-232\'s class) — RED: no pair, no record', async () => {
    // Entity 1's world first, so «untouched» has something to be measured against.
    const one = await seedEntityOneWorld()
    const entityOne = await defaultLegalEntityId()

    // Entity 2's world, seeded raw and entirely inside `second.id` — the P3-T29 review M4
    // shape (`tenancy-probe.spec.ts`'s POSITIVE probe): client → site → department, then a
    // person, a contract and a device MOVED into the entity, because the p1/p3 fixtures write
    // the column DEFAULT (entity 1) and take no entity option.
    const clientId = 'E2E-E2-CLIENT-1'
    const siteId = 'E2E-E2-SITE-1'
    const departmentId = 'E2E-E2-DEPT-1'
    await ownerPool().query(
      `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
       VALUES ($1, $2, 'E2E-E2-CLIENT', 'عميل الكيان الثاني', 'Second Entity Client', 'active', 'fixture')`,
      [clientId, second.id],
    )
    await ownerPool().query(
      `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
       VALUES ($1, $2, $3, 'E2E-E2-SITE', 'موقع الكيان الثاني', 'Second Entity Site', 'fixture')`,
      [siteId, second.id, clientId],
    )
    await ownerPool().query(
      `INSERT INTO department (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
       VALUES ($1, $2, $3, 'E2E-E2-DEPT', 'قسم الكيان الثاني', DATE '2020-01-01', 'fixture')`,
      [departmentId, second.id, siteId],
    )
    const worker = await seedPersonFixture({ n: 2, nameAr: 'عامل الكيان الثاني' })
    const contract = await seedContractFixture({ n: 2, personId: worker.id, siteId, departmentId })
    await ownerPool().query('UPDATE employment_contract SET legal_entity_id = $2 WHERE id = $1', [contract.id, second.id])
    await seedIdentifierFixture({
      n: 2,
      personId: worker.id,
      kind: 'biotime_id',
      value: BADGE,
      scopeSiteId: siteId,
      scopeDeviceSerial: null,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, siteId })
    const device = await ensureDeviceFixture(DEVICE_SERIAL_E2, { siteId })
    await ownerPool().query('UPDATE device SET legal_entity_id = $2 WHERE id = $1', [device.id, second.id])

    const entityOneRecordsBefore = await recordCountInEntity(entityOne)
    const entityOnePairsBefore = await count('SELECT count(*)::text AS n FROM punch_pair WHERE legal_entity_id = $1', [entityOne])

    const { agent } = await app.asStaffOf(second.id)
    const { response, body } = await postImport(agent, device.id, csvFor(DEVICE_SERIAL_E2))
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    expect(batchId).toEqual(expect.any(String))
    if (!batchId) return

    const { rows: batchRows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM import_batch WHERE id = $1',
      [batchId],
    )
    expect(batchRows[0]?.legal_entity_id, 'the batch is the session\'s entity').toBe(second.id)

    expect(await pairCountForBatch(batchId), 'entity 2\'s upload pairs its own punches').toBeGreaterThanOrEqual(1)
    const { rows: pairEntities } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT DISTINCT legal_entity_id FROM punch_pair WHERE import_batch_id = $1',
      [batchId],
    )
    expect(pairEntities.map((r) => r.legal_entity_id), 'every pair of the batch carries entity 2').toEqual([second.id])

    const record = await recordFor(contract.id, ENTRY_DATE)
    expect(record, 'the automatic path produces the record in entity 2').toBeDefined()
    expect(record?.legal_entity_id).toBe(second.id)
    expect(record?.payable_seconds ?? 0).toBeGreaterThan(0)

    // Entity 1 is untouched: no record for its contract, no new pair, no new record.
    expect(await recordFor(one.contract.id, ENTRY_DATE), 'entity 1\'s contract on the same badge/date gets nothing').toBeUndefined()
    expect(await recordCountInEntity(entityOne)).toBe(entityOneRecordsBefore)
    expect(await count('SELECT count(*)::text AS n FROM punch_pair WHERE legal_entity_id = $1', [entityOne])).toBe(
      entityOnePairsBefore,
    )
  })

  it('CASE 4 — a badge nobody owns is quarantined as unknown_badge, raises exactly ONE open unknown_badge item, is counted in quarantined_count, and produces no record (PD-285, INV-18) — RED: no item, count 0', async () => {
    const world = await seedEntityOneWorld()
    const { agent } = await app.asStaff()
    const file = buildCsvUploadFixture([
      { biotime_id: UNKNOWN_BADGE, date: ENTRY_DATE, time: IN_TIME, punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: UNKNOWN_BADGE, date: ENTRY_DATE, time: OUT_TIME, punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const { response, body } = await postImport(agent, world.device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')

    // The verdicts (resolution.service.ts:163-168): quarantined, reason unknown_badge, both punches.
    const { rows: punches } = await ownerPool().query<{ resolution_status: string; resolution_reason: string | null }>(
      'SELECT resolution_status, resolution_reason FROM punch_event WHERE import_batch_id = $1',
      [batchId],
    )
    expect(punches).toHaveLength(2)
    for (const punch of punches) {
      expect(punch.resolution_status, 'resolve() ran: an unowned badge is quarantined').toBe('quarantined')
      expect(punch.resolution_reason).toBe('unknown_badge')
    }

    // INV-18: the quarantine is a TICKET, never a dropped punch — one open item per subject
    // (`queue.ts:118, :190`: raw_badge, device_serial, period), so two punches → one item.
    const { rows: items } = await ownerPool().query<{ subject_ref: Record<string, string>; legal_entity_id: string; status: string }>(
      `SELECT subject_ref, legal_entity_id, status FROM review_queue_item
        WHERE kind = 'unknown_badge' AND status <> 'resolved'`,
    )
    expect(items, 'PD-285: the pipeline raises the unknown_badge item resolve() owes').toHaveLength(1)
    expect(items[0]?.legal_entity_id).toBe(await defaultLegalEntityId())
    expect(items[0]?.subject_ref).toMatchObject({ raw_badge: UNKNOWN_BADGE, device_serial: DEVICE_SERIAL, period: PERIOD })

    // INV-9: the batch's own count is the queue's inflow (punch.ts:320), never the literal 0.
    expect(body.batch?.quarantined_count, 'quarantined_count is written from the resolve pass').toBe(2)
    const { rows: batchRows } = await ownerPool().query<{ quarantined_count: number }>(
      'SELECT quarantined_count FROM import_batch WHERE id = $1',
      [batchId],
    )
    expect(batchRows[0]?.quarantined_count).toBe(2)
    // PD-284's consequence, found by the second review: `clean()` computes the stored
    // `cleaning_report`'s quarantine counters from `resolution_status` — and now runs BEFORE
    // resolve, when every punch is still `unresolved`. The resolve pass must refresh them, or
    // the cleaning report answers `totals.punches_quarantined = 0` beside two quarantined rows.
    expect(body.batch?.cleaning_report?.punches_quarantined, 'the stored report counts the two quarantined punches (INV-9)').toBe(2)
    const report = await agent.get(`/api/imports/${batchId}/cleaning-report`)
    expect(report.status, report.text).toBe(200)
    const reportBody = report.body as QuarantinedReportBody
    expect(reportBody.totals.punches_quarantined, 'GET cleaning-report totals agree with its own quarantined list').toBe(2)
    expect(reportBody.quarantined_total_row_count).toBe(2)
    expect(reportBody.quarantined[0]?.review_item_subject).toBe(PERIOD)
    expect(reportBody.quarantined[0]?.review_item_id).toBeTruthy()
    expect(reportBody.quarantined[0]?.review_item_subject).not.toContain(reportBody.quarantined[0]!.review_item_id!)

    // And no record: nobody is attributed a day off a badge nobody owns.
    expect(await count('SELECT count(*)::text AS n FROM attendance_record')).toBe(0)
  })

  it('CASE 5 — resolve\'s entry date comes from the KEPT stream: a noise pair inside a night shift must not re-date the real OUT punch (PD-284) — RED: the uncleaned machine dates it 1 Aug', async () => {
    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 1, nameAr: 'عامل الوردية الليلية' })
    const contract = await seedContractFixture({ n: 1, personId: worker.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    await seedIdentifierFixture({ n: 1, personId: worker.id, kind: 'biotime_id', value: BADGE, scopeSiteId: org.siteId, scopeDeviceSerial: null })
    // Cover both months so neither date is out of roster; the machine's span (20 h) is what
    // admits 20:00 → 07:00, the roster is not consulted by pair().
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-07', hours: 8 })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-08', hours: 8 })
    const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
    const { agent } = await app.asStaff()

    const file = buildCsvUploadFixture(NIGHT_PUNCHES.map((row) => ({ biotime_id: BADGE, serial: DEVICE_SERIAL, ...row })))
    const { response, body } = await postImport(agent, device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    expect(body.batch?.inserted_count).toBe(4)

    // What clean() + pair() make of the four punches: B and C discarded as a noise pair
    // (30 s apart, ≤ 5 min), ONE pair (A, D) spanning 11 h, entry date 31 Jul.
    const { rows: pairs } = await ownerPool().query<{ in_at: string; out_at: string; entry_date: string }>(
      `SELECT in_at::text AS in_at, out_at::text AS out_at, entry_date::text AS entry_date
         FROM punch_pair WHERE import_batch_id = $1`,
      [batchId],
    )
    expect(pairs, 'exactly one pair: (A, D) — the noise pair (B, C) is discarded, not paired').toHaveLength(1)
    expect(pairs[0]?.entry_date, 'BR-5: the pair belongs to the day its IN punch opened').toBe(NIGHT_IN_DATE)

    // PD-284: the OUT punch D was resolved against THAT day, not as an orphan on 1 Aug.
    const { rows: outPunch } = await ownerPool().query<{ entry_date_provisional: string | null; resolution_status: string }>(
      `SELECT entry_date_provisional::text AS entry_date_provisional, resolution_status
         FROM punch_event
        WHERE import_batch_id = $1 AND punch_state = 'check_out'
        ORDER BY punched_at DESC LIMIT 1`,
      [batchId],
    )
    expect(outPunch[0]?.resolution_status).toBe('resolved')
    expect(
      outPunch[0]?.entry_date_provisional,
      'PD-284: resolve() must see the stream pair() will see — D belongs to 31 Jul, never 1 Aug',
    ).toBe(NIGHT_IN_DATE)
  })

  it('CASE 6 — POST /imports resolves and re-dates discarded punches rescued into two roster shifts, so both pairs reach attendance (P3-T25)', async () => {
    const world = await seedEntityOneWorld()
    const { agent } = await app.asStaff()
    const nextDate = '2026-08-06'
    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:04', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:04:30', punch_state: 'Check Out', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: nextDate, time: '06:59', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: nextDate, time: '06:59:30', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])

    const { response, body } = await postImport(agent, world.device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')

    const { rows: punches } = await ownerPool().query<{
      id: string
      punched_at: string
      cleaning_state: string
      resolution_status: string
      person_id: string | null
      entry_date_provisional: string | null
    }>(
      `SELECT id, punched_at::text AS punched_at, cleaning_state, resolution_status, person_id,
              entry_date_provisional::text AS entry_date_provisional
         FROM punch_event
        WHERE import_batch_id = $1
        ORDER BY punched_at`,
      [batchId],
    )
    expect(punches).toHaveLength(5)
    expect(punches.filter((punch) => punch.cleaning_state === 'discarded_noise')).toHaveLength(4)
    for (const punch of punches) {
      expect(punch.resolution_status, `punch ${punch.punched_at} must be resolved before pairing`).toBe('resolved')
      expect(punch.person_id).toBe(world.worker.id)
    }
    expect(
      punches.map((punch) => punch.entry_date_provisional),
      'the second discarded OUT closes the prior-day rescued IN; the final discarded IN remains next-day residue',
    ).toEqual([ENTRY_DATE, ENTRY_DATE, ENTRY_DATE, nextDate, ENTRY_DATE])

    const { rows: pairs } = await ownerPool().query<{
      in_at: string
      out_at: string
      person_id: string | null
      pairing_method: string
      confidence: string
    }>(
      `SELECT in_at::text AS in_at, out_at::text AS out_at, person_id, pairing_method, confidence
         FROM punch_pair
        WHERE import_batch_id = $1
        ORDER BY in_at`,
      [batchId],
    )
    expect(pairs).toHaveLength(2)
    expect(pairs.map((pair) => pair.person_id)).toEqual([world.worker.id, world.worker.id])
    expect(pairs.map((pair) => pair.pairing_method)).toEqual(['roster_window', 'roster_window'])
    expect(pairs.map((pair) => pair.confidence)).toEqual(['roster_assisted', 'roster_assisted'])

    const noiseIds = punches.filter((punch) => punch.cleaning_state === 'discarded_noise').map((punch) => punch.id)
    const { rows: actions } = await ownerPool().query<{ rule: string; action: string; punch_event_ids: string[] }>(
      `SELECT rule, action, punch_event_ids
         FROM cleaning_action
        WHERE import_batch_id = $1 AND rule IN ('noise_pair', 'roster_aware_pair')
        ORDER BY rule`,
      [batchId],
    )
    expect(actions.map((action) => [action.rule, action.action])).toEqual([
      ['noise_pair', 'discarded'],
      ['roster_aware_pair', 'paired'],
    ])
    expect(new Set(actions.find((action) => action.rule === 'noise_pair')?.punch_event_ids)).toEqual(new Set(noiseIds))
    expect(new Set(actions.find((action) => action.rule === 'roster_aware_pair')?.punch_event_ids)).toEqual(
      new Set([punches[0]!.id, punches[1]!.id, punches[2]!.id, punches[4]!.id]),
    )

    const record = await recordFor(world.contract.id, ENTRY_DATE)
    expect(record, 'both person-owned pairs must reach the day record').toBeDefined()
    // PD-673 R7 CHANGED THIS EXPECTATION, and the old value was the bug. The file's punches are
    // 07:02 in, 15:04 in, 15:04:30 out, then next-day 06:59:30 out — so the two `roster_window`
    // pairs are 07:02→15:04:30 and 15:04→next-day 06:59:30, and they OVERLAP BY 30 SECONDS. The
    // old 86,280 was the §3 double count: two overlapping segments summed into one day.
    //
    // R7 decides a residual overlap is a conflict and never a sum («two device pairs overlapping
    // → create a `segment_conflict`, never sum, never auto-supersede»), so the SECOND pair is
    // now stored HELD and the day is the first pair's 8 h 2 min 30 s. §15.2 lists this row
    // explicitly: an overlapping device pair, «including another device pair after cleaning».
    // See `gates/inout/segment-arrival.spec.ts` for the same rule at the unit grain.
    expect(record?.device_seconds, 'the HELD pair contributes nothing — it is evidence, not attendance').toBe(28_950)
    const { rows: heldRows } = await ownerPool().query<{ held: string }>(
      'SELECT count(*)::text AS held FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date AND held_by_item_id IS NOT NULL',
      [world.worker.id, ENTRY_DATE],
    )
    expect(
      Number(heldRows[0]?.held ?? '0'),
      'and the overlapping pair is HELD rather than dropped (R2: evidence is never deleted), so ' +
        'the overlap is reviewed instead of paid twice',
    ).toBe(1)
    expect(record?.payable_seconds ?? 0).toBeGreaterThan(0)
  })
})
