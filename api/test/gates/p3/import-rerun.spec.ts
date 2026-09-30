import { DOMAIN_ERROR_CODES, type ErrorEnvelope, type ImportRerunResult, type ImportWarning } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture, seedImportBatchFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createLocalVolumeObjectStore } from '../../../src/platform/object-store/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T32 — `POST /api/imports/{id}/rerun` (spec §4:449; `punch.ts:162-186` is the schema and
 * its doc, `:306-310` the result — «take the shape from the Zod schema, never from §4's
 * prose», PD-159). The orchestrator's falsifier, written FIRST (PD-179; tasks.md P3-T32:
 * «the orchestrator writes the falsifiers FIRST»). The design it pins is **PD-318**; the
 * guard and the coercion rule are **PD-316**.
 *
 * ## Where the red comes from
 *
 * `attendance-import.module.ts:20-29` and `imports.controller.ts`'s header say it in words:
 * `POST /:id/rerun` is NOT registered — «a route with no spec behind it is how a control ends
 * up present, green and dead». Every request below answers Nest's router-miss 404 in the real
 * envelope (`Cannot POST /api/imports/…/rerun`) before any guard or service runs. Every
 * assertion states the FUTURE 200/409/422/404/403 — never `expect(status).toBe(404)` on a
 * route miss, the trap that caught three of wave 1's lanes.
 *
 * The uploads inside each `it()` are GREEN setup: they drive the REAL pipeline through
 * `POST /api/imports` (P3-T24's landed stations, `ingestion-pipeline-end-to-end.spec.ts`), so
 * the subject of every case is a batch the real importer made. A failing precondition is a
 * fixture error, never this file's red.
 *
 * ## What this file is really guarding (PD-318, step by step)
 *
 *   1. **The one use case a console operator has**: «the badge was quarantined, HR added the
 *      identifier, run it again». CASE 1 uploads a badge NO identifier claims (the pipeline's
 *      CASE 4 shape: `quarantined` / `unknown_badge`, PD-285), seeds the identifier, reruns,
 *      and asserts the rerun's own writes: `person_id`, `resolution_status = 'resolved'`,
 *      `resolution_reason = 'matched_identifier'` (`resolution.service.ts`'s vocabulary,
 *      `0300:169-172`), `quarantined_count` back to 0, `cleaning_action.run_no = 2` rows
 *      (step 2, `clean(batchId, max(run_no) + 1)`), one `punch_pair` (step 4), one
 *      `attendance_record` (step 5). The batch is the SAME row (`batch.id` unchanged, the
 *      `import_batch` count unchanged) with a FRESH `job_id` (PD-318: «a fresh ulid written to
 *      `import_batch.job_id`»).
 *   2. **Idempotent** (PD-168 for `pair()` — `pairing.service.ts:42-56`, the `ON CONFLICT
 *      (in_event_id) … DO UPDATE` reconciliation; `record-upsert.ts:74`'s `ON CONFLICT
 *      (person_id, employment_contract_id, entry_date) DO UPDATE` for the record): a second
 *      rerun over a resolved batch leaves exactly one pair and one record, and itemises a
 *      `run_no = 3` cleaning pass.
 *   3. **`reparse`** (PD-318 step 0; `punch.ts:169-174`: «re-reads the stored file from the
 *      object store … re-inserts; the natural key makes every row that already exists a
 *      no-op, so a reparse after a parser fix adds only the punches the old parser dropped»).
 *      CASE 3 SIMULATES the dropped punch by deleting the OUT punch through the owner pool
 *      (record → pair → event, in FK order) — the only way to make «the file has a row the
 *      table does not» reachable without a second parser — then proves `reparse: false` does
 *      NOT bring it back (the control) and `reparse: true` does, through
 *      `ObjectStore.get(source_file_key)` (`local-volume.store.ts:113`), with `inserted_count`
 *      grown by exactly one and the pair and record re-formed.
 *   4. **The refusals**: `reparse: true` on a batch with no `source_file_key` is 422
 *      `ValidationFailed` on `reparse` (PD-318; a `biotime_pull` has no file — `punch.ts:257-266`);
 *      a `superseded` or non-terminal batch is 409 `ImportBatchNotRerunnable`
 *      (`errors.ts`, PD-318); the body is `rerunImportSchema` — `reason` is `reasonText`
 *      (`common.ts:109`, `.min(3)`), the object is strict.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A): a by-id write, so a session in a SECOND legal entity
 *      naming the first entity's batch answers 404 in the envelope — never 403 (a 403 leaks
 *      existence), never a station run — with the positive control FIRST inside the same `it()`
 *      (`tenancy-probe.spec.ts`'s M2 rule) and the foreign call proved to have written no
 *      `cleaning_action` row.
 *   6. **Permission**: `attendance.import.run` (PD-316; `matrix.ts:1273-1280`; the code
 *      `imports.controller.ts` already guards `POST /imports` with) — proved by a refusal from an
 *      account holding only `attendance.punch.manage` AND a success from one holding only the
 *      code (PD-164).
 *
 * ## Pins, sourced
 *
 *   · `200`, not Nest's POST default 201 — PD-318: «a rerun creates no resource —
 *     `punches.controller.ts`'s `pair` precedent» (`punches.controller.ts:50-53`: «a repair over
 *     two EXISTING punches is not the creation of a new one»).
 *   · `{batch, job_id, reparsed}` — `punch.ts:306-310`; `batch.job_id === job_id` because the
 *     ulid is «written to `import_batch.job_id`» (PD-318).
 *   · `DEVICE_SECONDS` = 07:02 → 15:05 = 28,980 s, arithmetic on the file's own two times,
 *     never read off the pair the SUT wrote (CONVENTIONS §5).
 *   · `run_no` — `0300:261` (`cleaning_action_run_no_check`, `>= 1`); the first run is 1
 *     (`cleaning.engine.ts:131`, `runNo = 1`), so the rerun's pass is 2 and the second rerun's 3.
 *   · `422 ValidationFailed` with `details.fields[].path` — `validation.pipe.ts:33-39`.
 *   · `409 ImportBatchNotRerunnable` — `DOMAIN_ERROR_CODES.ImportBatchNotRerunnable`, PD-318.
 *   · `404` — `import-support.ts`'s `notFoundOn404` (the «does not exist» text →
 *     `NotFoundException`; `error-envelope.filter.ts:53` makes the code the constructor name),
 *     the same shape `GET /imports/{id}/cleaning-report` answers (`tenancy-probe.spec.ts:170`).
 *   · `source_flag = 'آلي'` on the record — `0301:50-51`; the cover 07:00-15:00 — `p2/index.ts`
 *     (SH-D8), so 07:02 → 15:05 is inside the roster window `pair()` consults.
 *
 * ## UNFALSIFIED here, on purpose (recorded, not hidden)
 *
 *   · **PD-172's gap stands.** A pair over a punch the rerun's cleaning NEWLY discards is left
 *     in place — `punch_pair` has no DELETE grant (INV-10) and no status column — and PD-318
 *     says so rather than closing it. No case here changes a cleaning parameter between the
 *     upload and the rerun, so «the rerun leaves a dead pair behind» is neither asserted nor
 *     refuted by this file; it is owed with the parameter-change fixture.
 *   · Step 1's reset of `cleaning_state` to `kept` is observable only through its consequence:
 *     the 07:03 duplicate is collapsed AGAIN and itemised under `run_no = 2`. A rerun that
 *     skipped the reset and re-cleaned an already-collapsed stream would itemise nothing on
 *     run 2, so the `run_no = 2` count is what stands in for the reset. A parameter change
 *     that UN-collapses a punch is not exercised (see PD-172's line above).
 *
 * ## Boundary (PD-152)
 *
 * `ingestion-pipeline-end-to-end.spec.ts` owns what ONE upload writes; `import-batch-reads.spec.ts`
 * owns `GET /imports` and `GET /imports/{id}`; `import-biotime-idempotent.spec.ts` owns the
 * duplicate-upload answer. None of that is re-proved here.
 *
 * PD-173 / PD-147: no session and no seed in a `beforeAll` — the harness truncates per TEST,
 * so every world is built inside its own `it()`.
 */

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-05'
const IN_TIME = '07:02'
/** A second check-in one minute later — inside the template's 3-minute duplicate window
 *  (`grace_policy.ts:61-67`), so run 1 collapses it and itemises a `same_state_duplicate`
 *  action with `run_no = 1`. Without it a two-row file yields NO action rows at all
 *  (`ingestion-pipeline-end-to-end.spec.ts`'s own finding) and «the rerun cleaned again» would
 *  have nothing to be measured on. */
const DUP_IN_TIME = '07:03'
const OUT_TIME = '15:05'
/** 07:02 → 15:05, in seconds, from the file's own two times — never from the pair. */
const DEVICE_SECONDS = (15 * 60 + 5 - (7 * 60 + 2)) * 60
const BADGE = '910'
const DEVICE_SERIAL = 'T32-RERUN-DEV-01'
/** `import.service.ts`'s own marker for a row the declared window refused (`OUT_OF_WINDOW_CODE`,
 *  not exported through the barrel — the literal is pinned here so the spec cannot import the
 *  SUT's constant and agree with it by construction). */
const OUT_OF_WINDOW_CODE = 'row_out_of_declared_window'
/** CASE 3b: the day after the declared window closes. */
const OUT_OF_WINDOW_DATE = '2026-08-06'
/** CASE 3c: a serial no `device` row carries (FR-ATT-1 — the batch fails loudly). */
const UNKNOWN_SERIAL = 'T32-RERUN-NOBODY-01'
/** Crockford base32, 26 chars — what `ulid()` mints (review C S6). */
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/
const REASON = 'أُضيف المعرّف بعد الحجر — إعادة تشغيل الاستيراد'

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is a station fault or the scoped()+ORDER BY trap unmet, not this file\'s subject',
  ).not.toBe(500)
}

type ImportPostBody = {
  result?: 'accepted' | 'duplicate'
  batch?: { id?: string; status?: string; error?: string | null; job_id?: string | null; inserted_count?: number; quarantined_count?: number }
}

type PunchRow = {
  id: string
  punch_state: string
  person_id: string | null
  resolution_status: string
  resolution_reason: string | null
  cleaning_state: string
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, params)
  return Number(rows[0]?.n ?? 0)
}

const pairCountForBatch = (batchId: string) =>
  count('SELECT count(*)::text AS n FROM punch_pair WHERE import_batch_id = $1', [batchId])
const actionCountForBatch = (batchId: string, runNo?: number) =>
  runNo === undefined
    ? count('SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1', [batchId])
    : count('SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1 AND run_no = $2', [batchId, runNo])
const batchCount = () => count('SELECT count(*)::text AS n FROM import_batch')

async function punchesOf(batchId: string): Promise<PunchRow[]> {
  const { rows } = await ownerPool().query<PunchRow>(
    `SELECT id, punch_state, person_id, resolution_status, resolution_reason, cleaning_state
       FROM punch_event WHERE import_batch_id = $1 ORDER BY punched_at`,
    [batchId],
  )
  return rows
}

type BatchDbRow = {
  job_id: string | null
  quarantined_count: number
  status: string
  inserted_count: number
  error: string | null
  source_file_key: string | null
  warnings: ImportWarning[]
}
async function batchRow(batchId: string): Promise<BatchDbRow | undefined> {
  const { rows } = await ownerPool().query<BatchDbRow>(
    'SELECT job_id, quarantined_count, status, inserted_count, error, source_file_key, warnings FROM import_batch WHERE id = $1',
    [batchId],
  )
  return rows[0]
}

async function recordFor(contractId: string, entryDate: string) {
  const { rows } = await ownerPool().query<{ id: string; device_seconds: number; source_flag: string; payable_seconds: number }>(
    `SELECT id, device_seconds, source_flag, payable_seconds FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, entryDate],
  )
  return rows[0]
}

function csvFor(badge: string) {
  return buildCsvUploadFixture([
    { biotime_id: badge, date: ENTRY_DATE, time: IN_TIME, punch_state: 'Check In', serial: DEVICE_SERIAL },
    { biotime_id: badge, date: ENTRY_DATE, time: DUP_IN_TIME, punch_state: 'Check In', serial: DEVICE_SERIAL },
    { biotime_id: badge, date: ENTRY_DATE, time: OUT_TIME, punch_state: 'Check Out', serial: DEVICE_SERIAL },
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

/** One person, one contract in the open department, roster-covered on the 8 h shift, and a
 *  pull device at the same site — WITHOUT the identifier: the badge is unowned until a case
 *  says otherwise (that is the whole subject of CASE 1). */
async function seedWorld() {
  const org = await seedOrgFixture()
  const worker = await seedPersonFixture({ n: 1, nameAr: 'عامل إعادة التشغيل' })
  const contract = await seedContractFixture({ n: 1, personId: worker.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, worker, contract, device }
}

async function claimBadge(world: Awaited<ReturnType<typeof seedWorld>>) {
  await seedIdentifierFixture({
    n: 1,
    personId: world.worker.id,
    kind: 'biotime_id',
    value: BADGE,
    scopeSiteId: world.org.siteId,
    scopeDeviceSerial: null,
  })
}

/** An upload whose punches the pipeline already resolves and pairs (identifier seeded first). */
async function uploadResolved(app: TestApp) {
  const world = await seedWorld()
  await claimBadge(world)
  const { agent } = await app.asStaff()
  const { response, body } = await postImport(agent, world.device.id, csvFor(BADGE))
  expect(response.status, response.text).toBe(201)
  const batchId = body.batch?.id
  if (!batchId) throw new Error('upload named no batch')
  expect(await pairCountForBatch(batchId), 'precondition: the pipeline paired the day (P3-T24)').toBe(1)
  expect((await punchesOf(batchId)).map((punch) => punch.cleaning_state), 'precondition: the duplicate collapsed').toEqual(['kept', 'collapsed_duplicate', 'kept'])
  expect(await recordFor(world.contract.id, ENTRY_DATE), 'precondition: the pipeline attributed the day').toBeDefined()
  return { world, agent, batchId, uploadJobId: body.batch?.job_id ?? null }
}

describe('POST /api/imports/{id}/rerun — P3-T32 (PD-179; PD-316, PD-318; punch.ts:162-186, :306-310)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('CASE 1 — the use case: a quarantined badge, then the identifier arrives, then the rerun resolves, pairs, attributes and pays the day on the SAME batch with a fresh job_id (PD-318 steps 2-5; PD-285\'s quarantine is the precondition)', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()

    // PRECONDITION (green, the pipeline's own CASE 4): the badge is nobody's, so both punches
    // are quarantined, one open unknown_badge item exists, and no pair or record was made.
    const { response, body } = await postImport(agent, world.device.id, csvFor(BADGE))
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    const before = await punchesOf(batchId)
    expect(before).toHaveLength(3)
    expect(before.map((punch) => punch.cleaning_state), 'precondition: run 1 collapsed the 07:03 duplicate').toEqual(['kept', 'collapsed_duplicate', 'kept'])
    for (const punch of before.filter((row) => row.cleaning_state === 'kept')) {
      expect(punch.resolution_status, 'precondition: an unowned badge is quarantined (PD-285)').toBe('quarantined')
      expect(punch.resolution_reason).toBe('unknown_badge')
      expect(punch.person_id).toBeNull()
    }
    // PD-284: resolution runs over the KEPT stream, so the collapsed punch carries no verdict.
    expect(before[1]?.resolution_status, 'a collapsed punch is never resolved').toBe('unresolved')
    expect(body.batch?.quarantined_count, 'the two KEPT punches are quarantined (the collapsed one leaves the stream before resolve, PD-284)').toBe(2)
    // The machine pairs the two punches anyway (`upload()`'s own comment: «a pair can form
    // among punches resolve() just quarantined») — with NO person, which is what step 4's
    // reconciliation (PD-168's DO UPDATE) must later fill in. Pinned here so the post-rerun
    // `person_id` on the pair is a change the rerun made, not one the upload left.
    expect(await pairCountForBatch(batchId), 'precondition: the upload paired the day').toBe(1)
    expect(
      await count('SELECT count(*)::text AS n FROM punch_pair WHERE import_batch_id = $1 AND person_id IS NOT NULL', [batchId]),
      'precondition: a pair over quarantined punches names nobody',
    ).toBe(0)
    expect(await recordFor(world.contract.id, ENTRY_DATE), 'precondition: nobody is attributed an unowned badge').toBeUndefined()
    const itemsBefore = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM review_queue_item WHERE kind = 'unknown_badge' ORDER BY id`,
    )
    expect(itemsBefore.rows, 'precondition: INV-18 raised the ticket').toHaveLength(1)
    const uploadJobId = body.batch?.job_id ?? null
    const batchesBefore = await batchCount()
    expect(await actionCountForBatch(batchId, 1), 'precondition: run 1 itemised the duplicate — exactly one action (same_state_duplicate, run_no = 1)').toBe(1)
    expect(await actionCountForBatch(batchId, 2), 'precondition: nothing has run twice yet').toBe(0)

    // THE EVENT: HR adds the identifier. A fixture creates the SUBJECT of the rerun, never
    // its outcome — every column asserted after this line is one the rerun writes.
    await claimBadge(world)

    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
    assertSanity(rerun, [200])
    const result = rerun.body as ImportRerunResult
    expect(result.reparsed, 'reparse defaults to false (punch.ts:184)').toBe(false)
    expect(result.job_id, 'a ulid (PD-318)').toMatch(ULID_RE)
    expect(result.job_id, 'a rerun is a NEW job').not.toBe(uploadJobId)
    expect(result.batch.id, 'the SAME batch, never a second one').toBe(batchId)
    expect(result.batch.job_id, 'PD-318: the fresh ulid is written to import_batch.job_id').toBe(result.job_id)
    expect(result.batch.quarantined_count, 'the resolve pass rewrote the count (PD-285\'s own writer)').toBe(0)
    expect(result.batch.status, result.batch.error ?? '').toBe('completed')
    expect(await batchCount(), 'no second import_batch row').toBe(batchesBefore)

    // Through the owner pool — the rerun's own writes.
    const stored = await batchRow(batchId)
    expect(stored?.job_id).toBe(result.job_id)
    expect(stored?.quarantined_count).toBe(0)
    const after = await punchesOf(batchId)
    expect(after).toHaveLength(3)
    // Steps 1-2: the reset to `kept` and the re-clean leave the SAME verdict on the duplicate —
    // observable only because run 2 itemises it again, below.
    expect(after.map((punch) => punch.cleaning_state)).toEqual(['kept', 'collapsed_duplicate', 'kept'])
    for (const punch of after.filter((row) => row.cleaning_state === 'kept')) {
      expect(punch.person_id, 'step 3: resolution re-ran over the kept stream').toBe(world.worker.id)
      expect(punch.resolution_status).toBe('resolved')
      expect(punch.resolution_reason, '0300:169-172 — the matched verdict').toBe('matched_identifier')
    }
    expect(await actionCountForBatch(batchId, 2), 'step 2: clean(batchId, max(run_no) + 1) itemised the duplicate again under run_no = 2 — exactly once').toBe(1)
    expect(await actionCountForBatch(batchId, 1), 'run 1\'s itemisation is append-only evidence, never rewritten').toBe(1)
    expect(await pairCountForBatch(batchId), 'step 4: exactly one pair for the batch').toBe(1)
    const { rows: pairs } = await ownerPool().query<{ duration_seconds: number; person_id: string | null; pairing_method: string }>(
      'SELECT duration_seconds, person_id, pairing_method FROM punch_pair WHERE import_batch_id = $1',
      [batchId],
    )
    expect(pairs[0]?.duration_seconds, 'the file\'s own two times, never the SUT\'s').toBe(DEVICE_SECONDS)
    expect(pairs[0]?.person_id, 'step 4: the reconciled pair now names the man (PD-168 DO UPDATE)').toBe(world.worker.id)
    expect(pairs[0]?.pairing_method).toBe('state_machine')
    const record = await recordFor(world.contract.id, ENTRY_DATE)
    expect(record, 'step 5: attribution produced the record').toBeDefined()
    expect(record?.device_seconds).toBe(DEVICE_SECONDS)
    expect(record?.source_flag, '0301:50-51').toBe('آلي')
    expect(record?.payable_seconds ?? 0, 'step 5: payable moved off the DEFAULT 0').toBeGreaterThan(0)

    // PD-504: once no punch of its subject is still quarantined, the rerun closes the SAME
    // ticket as `mapped_identifier`, naming the identifier that now claims the punches — it
    // no longer stays open over resolved punches (`unknown-badge-sighting-flow.spec.ts`).
    const { rows: claimed } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM person_identifier WHERE person_id = $1 AND kind = 'biotime_id' AND value = $2`,
      [world.worker.id, BADGE],
    )
    const itemsAfter = await ownerPool().query<{ id: string; status: string; resolution_kind: string | null; resolution_ref: unknown }>(
      `SELECT id, status, resolution_kind, resolution_ref FROM review_queue_item WHERE kind = 'unknown_badge' ORDER BY id`,
    )
    expect(itemsAfter.rows).toEqual(
      itemsBefore.rows.map((item) => ({
        id: item.id,
        status: 'resolved',
        resolution_kind: 'mapped_identifier',
        resolution_ref: { person_identifier_id: claimed[0]?.id },
      })),
    )
  })

  it('CASE 2 — a second rerun over a resolved batch is idempotent: still one pair, one record (PD-168, pairing.service.ts:42-56; record-upsert.ts:74), and a run_no = 3 pass is itemised', async () => {
    const { world, agent, batchId } = await uploadResolved(app)

    const first = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
    assertSanity(first, [200])
    const firstJob = (first.body as ImportRerunResult).job_id
    expect(await actionCountForBatch(batchId, 2)).toBe(1)

    const second = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
    assertSanity(second, [200])
    const result = second.body as ImportRerunResult
    expect(result.job_id).not.toBe(firstJob)
    expect(result.batch.id).toBe(batchId)
    expect(result.batch.status).toBe('completed')

    expect(await pairCountForBatch(batchId), 'PD-168: the machine reconciles onto the row that claims the in-event').toBe(1)
    expect(
      await count('SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1', [world.contract.id]),
      'record-upsert.ts:74 — one record per (person, contract, entry_date)',
    ).toBe(1)
    expect((await recordFor(world.contract.id, ENTRY_DATE))?.device_seconds).toBe(DEVICE_SECONDS)
    expect(await actionCountForBatch(batchId, 3), 'the third cleaning pass is itemised as run_no = 3 — exactly once').toBe(1)
  })

  it('a proposed-month punch is quarantined with a distinct visible import warning and no paid record', async () => {
    const world = await seedWorld()
    await claimBadge(world)
    if (world.contract.departmentId === null) throw new Error('precondition: contract has a department')
    await seedAccountingPeriodFixture({
      departmentId: world.contract.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })
    const { agent } = await app.asStaff()
    const { response, body } = await postImport(agent, world.device.id, csvFor(BADGE))
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')

    expect(await pairCountForBatch(batchId), 'raw punch evidence remains available for review').toBe(1)
    expect(await recordFor(world.contract.id, ENTRY_DATE), 'the proposed-month day is not attributed or paid').toBeUndefined()
    const batch = await batchRow(batchId)
    expect(batch?.status).toBe('completed_with_warnings')
    expect(batch?.warnings).toContainEqual(expect.objectContaining({
      code: 'proposed_period_skipped',
      message_ar: expect.stringContaining('مقترح للإقفال'),
      detail: expect.objectContaining({ period_status: 'proposed', year_month: PERIOD }),
    }))
  })

  it('CASE 2 pairing action — rerun itemises a roster-assisted pair under its own run number and report', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:04', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: '15:04:30', punch_state: 'Check Out', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: '2026-08-06', time: '06:59', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE, date: '2026-08-06', time: '06:59:30', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const { response, body } = await postImport(agent, world.device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    expect(await count("SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1 AND rule = 'roster_aware_pair'", [batchId])).toBe(0)
    await claimBadge(world)

    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
    expect(rerun.status, rerun.text).toBe(200)
    expect(await count("SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1 AND rule = 'roster_aware_pair' AND run_no = 2", [batchId]), `run 1 has ${await count("SELECT count(*)::text AS n FROM cleaning_action WHERE import_batch_id = $1 AND rule = 'roster_aware_pair' AND run_no = 1", [batchId])} roster actions`).toBe(1)
    const report = await agent.get(`/api/imports/${batchId}/cleaning-report`)
    expect(report.status, report.text).toBe(200)
    const rosterAction = (report.body as { rows: { rule: string; action_count: number }[] }).rows.find((row) => row.rule === 'roster_aware_pair')
    expect(rosterAction?.action_count).toBe(1)
  })

  it('CASE 2b — PD-318 step 1: a STALE cleaning verdict is reset before the re-clean — an OUT punch left `discarded_noise` by an earlier pass comes back `kept`, pairs and pays (the orchestrator\'s kill pass found step 1 unobservable through CASE 1 alone: the duplicate re-itemises whether or not the reset ran)', async () => {
    const { world, agent, batchId } = await uploadResolved(app)
    const punches = await punchesOf(batchId)
    const outPunch = punches.find((punch) => punch.punch_state === 'check_out')
    if (!outPunch) throw new Error('precondition: the upload wrote no check_out punch')
    expect(outPunch.cleaning_state, 'precondition: the first run kept the OUT punch').toBe('kept')

    // THE SUBJECT: a verdict an EARLIER cleaning pass could have left (a wider noise window,
    // since narrowed) — written by the fixture because no landed rule-set fixture can move
    // `noise_pair_minutes` between two runs cheaply. `cleaning_state` is one of the six
    // columns the app role may UPDATE (PD-107), so the rerun CAN undo it; whether it DOES is
    // the claim. Without step 1, `clean()` walks the stream and only ever moves a punch
    // AWAY from `kept` (`cleaning.engine.ts:178-189` has no `SET cleaning_state = 'kept'`),
    // so the stale verdict would survive every rerun forever.
    await ownerPool().query(`UPDATE punch_event SET cleaning_state = 'discarded_noise' WHERE id = $1`, [outPunch.id])
    expect((await punchesOf(batchId)).find((punch) => punch.id === outPunch.id)?.cleaning_state).toBe('discarded_noise')

    const rerun = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
    assertSanity(rerun, [200])
    const after = await punchesOf(batchId)
    expect(after.find((punch) => punch.id === outPunch.id)?.cleaning_state, 'step 1 reset it; step 2 re-cleaned it and found nothing wrong with it').toBe('kept')
    expect(after.map((punch) => punch.cleaning_state), 'the duplicate is still the duplicate').toEqual(['kept', 'collapsed_duplicate', 'kept'])
    expect(await pairCountForBatch(batchId), 'the day still pairs').toBe(1)
    const record = await recordFor(world.contract.id, ENTRY_DATE)
    expect(record?.device_seconds, 'and still pays the file\'s own hours').toBe(DEVICE_SECONDS)
  })

  it('CASE 3 — reparse: a punch the table lacks but the stored file holds comes back ONLY with reparse=true (PD-318 step 0; punch.ts:169-174; local-volume.store.ts:113) — the control reruns without it first', async () => {
    const { world, agent, batchId } = await uploadResolved(app)
    const punches = await punchesOf(batchId)
    const outPunch = punches.find((punch) => punch.punch_state === 'check_out')
    if (!outPunch) throw new Error('precondition: the upload wrote no check_out punch')
    const insertedBefore = (await batchRow(batchId))?.inserted_count ?? 0
    expect(insertedBefore, 'three rows, three natural keys').toBe(3)

    // SIMULATE «the punch the old parser dropped»: remove the OUT punch and everything that
    // hangs off it, in FK order (attendance_adjustment → attendance_record → punch_pair →
    // punch_event; `0301:68, :167`, `0300:356-357`). Owner-privileged — the app role has no
    // DELETE (INV-10), which is exactly why this can only be a fixture's doing.
    await ownerPool().query(
      `DELETE FROM attendance_adjustment WHERE attendance_record_id IN
         (SELECT id FROM attendance_record WHERE employment_contract_id = $1)`,
      [world.contract.id],
    )
    await ownerPool().query('DELETE FROM attendance_record WHERE employment_contract_id = $1', [world.contract.id])
    await ownerPool().query('DELETE FROM punch_pair WHERE import_batch_id = $1', [batchId])
    await ownerPool().query('DELETE FROM punch_event WHERE id = $1', [outPunch.id])
    expect((await punchesOf(batchId)).map((punch) => punch.punch_state), 'precondition: only the two IN punches remain').toEqual(['check_in', 'check_in'])
    expect(await pairCountForBatch(batchId)).toBe(0)

    // CONTROL: without reparse the file is not re-read, so the OUT punch stays absent, no
    // pair can form, and inserted_count does not move.
    const plain = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON, reparse: false })
    assertSanity(plain, [200])
    expect((plain.body as ImportRerunResult).reparsed).toBe(false)
    expect((await punchesOf(batchId)).map((punch) => punch.punch_state), 'reparse=false re-reads nothing').toEqual(['check_in', 'check_in'])
    expect(await pairCountForBatch(batchId), 'a kept IN with no OUT forms no pair').toBe(0)
    expect((await batchRow(batchId))?.inserted_count).toBe(insertedBefore)

    // THE CLAIM: reparse re-reads the stored bytes, the natural key admits only the missing
    // row, and the stations run over the restored stream.
    const reparsed = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON, reparse: true })
    assertSanity(reparsed, [200])
    const result = reparsed.body as ImportRerunResult
    expect(result.reparsed).toBe(true)
    expect(result.batch.id).toBe(batchId)
    expect(result.batch.inserted_count, 'grown by exactly the one key the table lacked').toBe(insertedBefore + 1)
    // Review A (M1/M2): `row_count` and `physical_rows` are the FRESH parse's (PD-318 step 0)
    // — the same file, so the same numbers, and an implementation that zeroed or skipped
    // them would show here.
    expect(result.batch.row_count, 'the fresh parse read the same three rows').toBe(3)
    expect(result.batch.physical_rows, 'the fresh parse counted the same lines').toBe(csvFor(BADGE).physicalRowCount)
    expect(result.batch.status).toBe('completed')
    const restored = await punchesOf(batchId)
    expect(restored.map((punch) => punch.punch_state)).toEqual(['check_in', 'check_in', 'check_out'])
    expect(restored.filter((punch) => punch.cleaning_state === 'kept').every((punch) => punch.person_id === world.worker.id)).toBe(true)
    expect(await pairCountForBatch(batchId), 'the day pairs again').toBe(1)
    const record = await recordFor(world.contract.id, ENTRY_DATE)
    expect(record, 'the day is attributed again').toBeDefined()
    expect(record?.device_seconds).toBe(DEVICE_SECONDS)
    expect(await batchCount(), 'still the same batch — a reparse is never a second upload').toBe(1)
  })

  it('CASE 3b — a reparse re-applies the DECLARED-WINDOW refusal and keeps its evidence: the out-of-window row stays out, its `row_out_of_declared_window` warning stays on the batch (review A finding 1; import.service.ts `ingest()`\'s window loop; AD-3)', async () => {
    const world = await seedWorld()
    await claimBadge(world)
    const { agent } = await app.asStaff()
    const file = buildCsvUploadFixture(
      [
        { biotime_id: BADGE, date: ENTRY_DATE, time: IN_TIME, punch_state: 'Check In', serial: DEVICE_SERIAL },
        { biotime_id: BADGE, date: ENTRY_DATE, time: OUT_TIME, punch_state: 'Check Out', serial: DEVICE_SERIAL },
        // Dated the day AFTER the declared window closes — l5's refusal, one row of it.
        { biotime_id: BADGE, date: OUT_OF_WINDOW_DATE, time: IN_TIME, punch_state: 'Check In', serial: DEVICE_SERIAL },
      ],
      { declaredWindow: { start: ENTRY_DATE, end: ENTRY_DATE } },
    )
    const { response, body } = await postImport(agent, world.device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    // PRECONDITION (green, l5's own mechanism): two punches landed, one row was refused with
    // its warning, and the batch says so.
    expect((await punchesOf(batchId)).map((punch) => punch.punch_state)).toEqual(['check_in', 'check_out'])
    const before = await batchRow(batchId)
    expect(before?.status).toBe('completed_with_warnings')
    const rejectedBefore = (before?.warnings ?? []).filter((w) => w.code === OUT_OF_WINDOW_CODE)
    expect(rejectedBefore, 'precondition: the refusal is itemised on the batch').toHaveLength(1)

    const reparsed = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON, reparse: true })
    assertSanity(reparsed, [200])
    const result = reparsed.body as ImportRerunResult
    expect(result.reparsed).toBe(true)
    expect((await punchesOf(batchId)).map((punch) => punch.punch_state), 'the out-of-window row is refused AGAIN, never inserted by the reparse').toEqual(['check_in', 'check_out'])
    expect(result.batch.inserted_count, 'no new key — every accepted row was already there').toBe(2)
    expect(result.batch.warnings.filter((w) => w.code === OUT_OF_WINDOW_CODE), 'the refusal stays on the batch after the reparse (AD-3: `rows_rejected` is recovered from exactly this)').toHaveLength(1)
    expect(result.batch.status, 'a batch with a warning is completed_with_warnings, before and after').toBe('completed_with_warnings')
    expect(await recordFor(world.contract.id, OUT_OF_WINDOW_DATE), 'and nobody is paid for the refused day').toBeUndefined()
  })

  it('CASE 3c — a reparse re-applies the UNKNOWN-SERIAL refusal: a batch `ingest()` failed for a serial no device carries stays failed, inserts nothing and runs no station (review A finding 2; import.service.ts `findUnknownSerials`)', async () => {
    const world = await seedWorld()
    await claimBadge(world)
    const { agent } = await app.asStaff()
    const file = buildCsvUploadFixture([
      { biotime_id: BADGE, date: ENTRY_DATE, time: IN_TIME, punch_state: 'Check In', serial: UNKNOWN_SERIAL },
      { biotime_id: BADGE, date: ENTRY_DATE, time: OUT_TIME, punch_state: 'Check Out', serial: UNKNOWN_SERIAL },
    ])
    const { response, body } = await postImport(agent, world.device.id, file)
    expect(response.status, response.text).toBe(201)
    const batchId = body.batch?.id
    if (!batchId) throw new Error('upload named no batch')
    // PRECONDITION (green, FR-ATT-1's loud refusal): the batch is failed, names the serial,
    // and holds no punch.
    expect(body.batch?.status).toBe('failed')
    expect(body.batch?.error ?? '').toContain('unknown device serial')
    expect(await punchesOf(batchId)).toHaveLength(0)

    const reparsed = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON, reparse: true })
    // The same refusal, as the rerun's own answer: 422 ValidationFailed on the file's
    // serials — never a 200 that imports what the first run refused.
    assertSanity(reparsed, [422])
    expect((reparsed.body as ErrorEnvelope).code).toBe('ValidationFailed')
    expect(await punchesOf(batchId), 'nothing inserted').toHaveLength(0)
    expect(await pairCountForBatch(batchId)).toBe(0)
    const after = await batchRow(batchId)
    expect(after?.status, 'still failed').toBe('failed')
    expect(after?.error ?? '', 'still naming the serial').toContain('unknown device serial')
    expect(await actionCountForBatch(batchId, 1), 'no station ran').toBe(0)
  })

  it('CASE 4 — a `failed` batch IS rerunnable (PD-318), and a rerun that completes CLEARS the failure text: `status` completed, `error` null (review A finding 3 — `import_batch_failed_has_reason` is one-directional, 0300:95)', async () => {
    const batch = await seedImportBatchFixture({ status: 'failed', error: 'a station threw after ingest committed (fixture)' })
    const { agent } = await app.asStaff()
    expect((await batchRow(batch.id))?.error, 'precondition: the fixture wrote the failure text').toContain('fixture')

    const rerun = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
    assertSanity(rerun, [200])
    const result = rerun.body as ImportRerunResult
    expect(result.batch.status, 'zero punches, zero warnings: completed').toBe('completed')
    expect(result.batch.error, 'a green batch carries no failure text').toBeNull()
    expect(result.batch.job_id).toBe(result.job_id)
    const stored = await batchRow(batch.id)
    expect(stored?.status).toBe('completed')
    expect(stored?.error).toBeNull()
  })

  it('CASE 5 — a filo_xls reparse whose stored bytes fail the BIFF8 reader is refused UP FRONT as 422 ValidationFailed `parse_failed` on `reparse` (PD-341: PD-321\'s `no_parser` refusal is removed, its premise ended with P3-T23) and leaves a completed batch completed — never a 200 that marks it failed (review A finding 5)', async () => {
    // The up-front refusal still reachable for a FILO batch is the STRUCTURAL one, so the
    // stored object must hold REAL bytes that are not a BIFF8 workbook — the old fixture
    // named a ledger-only object, which sufficed only while the refusal ran before the
    // object read. Written through the real store so the ledger row and the volume bytes
    // agree (`local-volume.store.ts`'s `put`).
    const objects = createLocalVolumeObjectStore()
    const stored = await objects.put({
      bucket: 'imports',
      file: {
        bytes: Buffer.from('not a BIFF8 workbook — the OLE/CFB signature is absent'),
        contentType: 'application/vnd.ms-excel',
        originalName: 't32-not-biff8.xls',
      },
      uploadedBy: 'fixture',
    })
    const batch = await seedImportBatchFixture({ sourceKind: 'filo_xls', status: 'completed' })
    await ownerPool().query('UPDATE import_batch SET source_file_key = $2, source_file_name = $3 WHERE id = $1', [
      batch.id,
      stored.key,
      't32-not-biff8.xls',
    ])
    const { agent } = await app.asStaff()
    const before = await batchRow(batch.id)
    expect(before?.source_file_key, 'precondition: the batch names a stored file').toBe(stored.key)

    const reparsed = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON, reparse: true })
    assertSanity(reparsed, [422])
    const envelope = reparsed.body as ErrorEnvelope
    expect(envelope.code).toBe('ValidationFailed')
    const fields = (envelope.details as { fields?: Array<{ path: string; code: string }> }).fields ?? []
    expect(fields.map((f) => f.path)).toContain('reparse')
    expect(fields.map((f) => f.code), 'the parse_failed vocabulary, never the removed no_parser').toContain('parse_failed')
    const after = await batchRow(batch.id)
    expect(after?.status, 'untouched').toBe('completed')
    expect(after?.error).toBeNull()
    expect(after?.job_id, 'no job minted for a refused rerun').toBe(before?.job_id ?? null)
  })

  it('reparse=true on a batch with no stored file (a biotime_pull, punch.ts:257-266) is 422 ValidationFailed on `reparse` — never a crash in the object store (PD-318)', async () => {
    const batch = await seedImportBatchFixture({ sourceKind: 'biotime_pull', checksum: null, status: 'completed' })
    const { agent } = await app.asStaff()

    // CONTROL FIRST: the same batch reruns without reparse (nothing to re-read, nothing to
    // clean — an honest 200 over zero punches), so the 422 below is about `reparse` alone.
    const control = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
    assertSanity(control, [200])

    const response = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON, reparse: true })
    assertSanity(response, [422])
    const body = response.body as ErrorEnvelope
    expect(body.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    const fields = (body.details as { fields?: Array<{ path: string }> } | undefined)?.fields ?? []
    expect(fields.map((field) => field.path), 'validation.pipe.ts:33-39\'s shape, the field named').toContain('reparse')
  })

  it('a superseded batch and a non-terminal one are 409 ImportBatchNotRerunnable (PD-318; errors.ts) — and no station runs', async () => {
    const superseded = await seedImportBatchFixture({ status: 'superseded' })
    const received = await seedImportBatchFixture({ status: 'received' })
    const parsing = await seedImportBatchFixture({ status: 'parsing' })
    const cleaning = await seedImportBatchFixture({ status: 'cleaning' })
    const { agent } = await app.asStaff()

    // All three non-terminal statuses PD-318 names, not one of them (review C M1).
    for (const batch of [superseded, received, parsing, cleaning]) {
      const response = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
      assertSanity(response, [409])
      const body = response.body as ErrorEnvelope
      expect(body.code).toBe(DOMAIN_ERROR_CODES.ImportBatchNotRerunnable)
      expect(await actionCountForBatch(batch.id), 'a refusal cleans nothing').toBe(0)
      const row = await batchRow(batch.id)
      expect(row?.job_id, 'a refusal mints no job').toBeNull()
    }
  })

  it('the body is rerunImportSchema (punch.ts:182-186): {} and an empty reason are 422 ValidationFailed (reasonText, common.ts:109), and an unknown key is refused by strictObject', async () => {
    const batch = await seedImportBatchFixture({ status: 'completed' })
    const { agent } = await app.asStaff()

    const empty = await agent.post(`/api/imports/${batch.id}/rerun`).send({})
    assertSanity(empty, [422])
    expect((empty.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    const emptyFields = ((empty.body as ErrorEnvelope).details as { fields?: Array<{ path: string }> } | undefined)?.fields ?? []
    expect(emptyFields.map((field) => field.path)).toContain('reason')

    const blank = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: '' })
    assertSanity(blank, [422])
    expect((blank.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)

    const unknownKey = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON, force: true })
    assertSanity(unknownKey, [422])
    expect((unknownKey.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)

    expect(await batchRow(batch.id).then((row) => row?.job_id), 'nothing was rerun').toBeNull()
  })

  it('an id nobody has is 404 in the envelope, with the repository\'s own "does not exist" text (import-support.ts notFoundOn404)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.post('/api/imports/IMPB-T32-NOBODY/rerun').send({ reason: REASON })
    assertSanity(response, [404])
    const body = response.body as ErrorEnvelope
    expect(body.code).toBe('NotFoundException')
    expect(body.message_en).toContain('does not exist')
  })

  it('a caller in a SECOND legal entity naming the first entity\'s batch gets 404 — never 403, never a station run (tenancy probe, ORCHESTRATION §2.5 A; positive control first)', async () => {
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const batch = await seedImportBatchFixture({ status: 'completed' })

      // POSITIVE CONTROL FIRST: the owning entity reruns it (zero punches → an honest 200).
      const own = await app.asStaff()
      const control = await own.agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
      assertSanity(control, [200])
      const controlBody = control.body as ImportRerunResult
      expect(controlBody.batch.id).toBe(batch.id)
      expect(controlBody.job_id, 'a ulid (PD-318)').toMatch(ULID_RE)
      const jobAfterControl = (await batchRow(batch.id))?.job_id
      const actionsAfterControl = await actionCountForBatch(batch.id)

      const foreign = await app.asStaffOf(second.id)
      const probe = await foreign.agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
      expect(probe.status, probe.text).toBe(404)
      expect((probe.body as ErrorEnvelope).code).toBe('NotFoundException')
      expect((probe.body as ErrorEnvelope).message_en).toContain('does not exist')

      // The foreign call ran no station and minted no job.
      expect(await actionCountForBatch(batch.id)).toBe(actionsAfterControl)
      expect((await batchRow(batch.id))?.job_id, 'the job id is the control\'s, untouched').toBe(jobAfterControl)
    } finally {
      await second?.cleanup()
    }
  })

  it('the guard is attendance.import.run (PD-316; matrix.ts:1273-1280) — an account holding only attendance.punch.manage is 403, one holding only the code is 200', async () => {
    const batch = await seedImportBatchFixture({ status: 'completed' })

    const denied = await app.asStaffWith(['attendance.punch.manage'])
    const refused = await denied.agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
    expect(refused.status, refused.text).toBe(403)
    expect(await batchRow(batch.id).then((row) => row?.job_id), 'a refusal mints no job').toBeNull()

    const allowed = await app.asStaffWith(['attendance.import.run'])
    const ok = await allowed.agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: REASON })
    expect(ok.status, ok.text).toBe(200)
    expect((ok.body as ImportRerunResult).batch.id).toBe(batch.id)
  })

  it('sanity: the fixtures write the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // `job_id`, `quarantined_count`, `inserted_count` ARE columns — and every case reads them
    // back only AFTER the rerun, against a value the upload or the fixture demonstrably did
    // not leave there (a null job, a count of 2, a count of 1). What must NOT be a stored
    // column is anything a rerun reports rather than writes.
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'import_batch'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of ['reparsed', 'rerun_count', 'last_rerun_at']) {
      expect(columns.has(derived), `${derived} is the rerun's answer, never a stored column`).toBe(false)
    }
    // And `seedImportBatchFixture` never writes a job: the fixture batches above start null.
    const batch = await seedImportBatchFixture({ status: 'completed' })
    expect((await batchRow(batch.id))?.job_id).toBeNull()
  })
})
