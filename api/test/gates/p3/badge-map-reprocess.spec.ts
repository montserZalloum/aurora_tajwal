import type { CreatedIdentifierRow, ImportRerunResult, MapBadgeSightingResult } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * A new badge identifier re-resolves the quarantined punches it covers AT ONCE — only that
 * badge's stream, in every batch holding one — so the person who maps a badge on E-4 (`hr`,
 * `data_entry`: neither holds `attendance.import.run`) is never sent to T-5 to re-run a batch
 * (`reprocessBadge`, `badge-mapped-hooks.ts`).
 *
 * The mapper here holds ONLY the E-4 codes: a 200 with resolved punches is the proof that the
 * reprocess needs no import permission. The scoping falsifiers are three other badges in the
 * same batch, each left in a state only an UNSCOPED station would change: B's identifier is
 * written straight into `person_identifier` (resolution), C's punches are resolved behind the
 * pipeline's back (pairing), D's pair already names its person (attribution).
 */

const PERIOD = '2026-08'
const DAY_1 = '2026-08-05'
const DAY_2 = '2026-08-06'
const BADGE_A = '970001'
const BADGE_B = '970002'
/** Punches already resolved but not yet re-paired — only an UNSCOPED `pair()` would touch them. */
const BADGE_C = '970003'
/** A pair already carrying its person but not yet attributed — only an UNSCOPED
 *  `attributeAndPay` would give it a contract. */
const BADGE_D = '970004'
const BADGE_LONG = '970006'
const BADGE_LONG_RESOLVED = '970007'
const BADGE_UNPAIRED = '970008'
const BADGE_ORPHAN_OUT = '970009'
const DEVICE_SERIAL = 'BMR-DEV-01'
const SECOND_DEVICE_SERIAL = 'BMR-DEV-02'
const E4_CODES = ['identity.unresolved_badge.read', 'identity.unresolved_badge.map']
type UploadRow = {
  biotime_id: string
  date: string
  time: string
  punch_state: 'Check In' | 'Check Out'
  serial: string
}

type PunchState = { raw_badge: string; person_id: string | null; resolution_status: string }

async function punches(batchId: string): Promise<PunchState[]> {
  const { rows } = await ownerPool().query<PunchState>(
    `SELECT raw_badge, person_id, resolution_status FROM punch_event
      WHERE import_batch_id = $1 AND cleaning_state = 'kept' ORDER BY raw_badge, punched_at`,
    [batchId],
  )
  return rows
}

async function pairsOf(batchId: string, badge: string) {
  const { rows } = await ownerPool().query<{
    id: string
    person_id: string | null
    employment_contract_id: string | null
    in_device_serial: string
    out_device_serial: string
  }>(
    `SELECT pp.id, pp.person_id, pp.employment_contract_id,
            in_event.device_serial AS in_device_serial, out_event.device_serial AS out_device_serial
       FROM punch_pair pp
       JOIN punch_event in_event ON in_event.id = pp.in_event_id
       JOIN punch_event out_event ON out_event.id = pp.out_event_id
      WHERE pp.import_batch_id = $1 AND in_event.raw_badge = $2 ORDER BY pp.in_at`,
    [batchId, badge],
  )
  return rows
}

async function recordsOf(personId: string) {
  const { rows } = await ownerPool().query<{ entry_date: string; device_seconds: number }>(
    `SELECT entry_date::text AS entry_date, device_seconds FROM attendance_record
      WHERE person_id = $1 ORDER BY entry_date`,
    [personId],
  )
  return rows
}

async function batchStatus(batchId: string) {
  const { rows } = await ownerPool().query<{ status: string; quarantined_count: number; error: string | null }>(
    'SELECT status, quarantined_count, error FROM import_batch WHERE id = $1',
    [batchId],
  )
  return rows[0]
}

async function ticketStatuses(badge: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ status: string }>(
    `SELECT status FROM review_queue_item
      WHERE kind = 'unknown_badge' AND subject_ref ->> 'raw_badge' = $1 ORDER BY detected_at`,
    [badge],
  )
  return rows.map((row) => row.status)
}

async function over20ItemsForPair(pairId: string): Promise<Array<{
  id: string
  status: string
  person_id: string | null
  site_id: string | null
  department_id: string | null
  subject_ref: { punch_pair_id: string }
  evidence: Record<string, unknown>
}>> {
  const { rows } = await ownerPool().query<{
    id: string
    status: string
    person_id: string | null
    site_id: string | null
    department_id: string | null
    subject_ref: { punch_pair_id: string }
    evidence: Record<string, unknown>
  }>(
    `SELECT id, status, person_id, site_id, department_id, subject_ref, evidence
       FROM review_queue_item
      WHERE kind = 'over_20h_span' AND subject_ref ->> 'punch_pair_id' = $1
      ORDER BY detected_at, id`,
    [pairId],
  )
  return rows
}

async function sightingId(badge: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM unresolved_badge_sighting WHERE raw_badge = $1 AND device_serial = $2',
    [badge, DEVICE_SERIAL],
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`precondition: the import wrote a sighting for ${badge}`)
  return id
}

async function upload(agent: Agent, deviceId: string, day: string, badges: readonly string[]): Promise<string> {
  const file = buildCsvUploadFixture(
    badges.flatMap((badge) => [
      { biotime_id: badge, date: day, time: '07:02', punch_state: 'Check In' as const, serial: DEVICE_SERIAL },
      { biotime_id: badge, date: day, time: '15:05', punch_state: 'Check Out' as const, serial: DEVICE_SERIAL },
    ]),
  )
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  expect(response.status, response.text).toBe(201)
  const batchId = (response.body as { batch?: { id?: string } }).batch?.id
  if (!batchId) throw new Error('upload named no batch')
  return batchId
}

async function uploadRows(agent: Agent, deviceId: string, rows: readonly UploadRow[]): Promise<string> {
  const file = buildCsvUploadFixture(rows)
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  expect(response.status, response.text).toBe(201)
  const batchId = (response.body as { batch?: { id?: string } }).batch?.id
  if (!batchId) throw new Error('multi-reader upload named no batch')
  return batchId
}

async function uploadCrossReaderShift(agent: Agent, deviceId: string, badge: string, secondReader: string): Promise<string> {
  return uploadRows(agent, deviceId, [
    { biotime_id: badge, date: DAY_1, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
    { biotime_id: badge, date: DAY_1, time: '15:05', punch_state: 'Check Out', serial: secondReader },
  ])
}

/** Two contracted, roster-covered workers at the site; neither has a badge identifier yet. */
async function seedWorld() {
  const org = await seedOrgFixture()
  const a = await seedPersonFixture({ n: 1, nameAr: 'عامل أ' })
  const b = await seedPersonFixture({ n: 2, nameAr: 'عامل ب' })
  const contractA = await seedContractFixture({ n: 1, personId: a.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  const contractB = await seedContractFixture({ n: 2, personId: b.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, a, b, contractA, device }
}

describe('mapping a badge re-resolves only its own quarantined punches, at once', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  beforeEach(async () => {
    await truncateAll()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('E-4 «ربط» by an account WITHOUT attendance.import.run resolves the badge, pairs and pays it, and closes its ticket — and touches no other badge', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper, userAccountId: mapperId } = await app.asStaffWith(E4_CODES)

    const batchId = await upload(importer, world.device.id, DAY_1, [BADGE_A, BADGE_B, BADGE_C, BADGE_D])
    expect((await punches(batchId)).map((p) => p.resolution_status)).toEqual(Array(8).fill('quarantined'))
    expect(await batchStatus(batchId)).toMatchObject({ status: 'completed', quarantined_count: 8 })
    const pairsBefore = await pairsOf(batchId, BADGE_A)
    expect(pairsBefore, 'the quarantined shift is already paired, with nobody on it').toHaveLength(1)
    expect(pairsBefore[0]?.person_id).toBeNull()

    // BADGE_B now has an owner too, but written behind the hook's back: only a whole-batch
    // re-run could pick it up. It must still be quarantined after BADGE_A's reprocess.
    await seedIdentifierFixture({
      n: 91,
      personId: world.b.id,
      value: BADGE_B,
      scopeDeviceSerial: DEVICE_SERIAL,
      validFrom: DAY_1,
    })
    for (const [n, value] of [[92, BADGE_C], [93, BADGE_D]] as const) {
      await seedIdentifierFixture({ n, personId: world.b.id, value, scopeDeviceSerial: DEVICE_SERIAL, validFrom: DAY_1 })
    }
    await ownerPool().query(
      `UPDATE punch_event SET person_id = $2, resolution_status = 'resolved', resolution_reason = 'matched_identifier'
        WHERE import_batch_id = $1 AND raw_badge = ANY($3::text[])`,
      [batchId, world.b.id, [BADGE_C, BADGE_D]],
    )
    await ownerPool().query(
      `UPDATE punch_pair SET person_id = $2
        WHERE import_batch_id = $1
          AND in_event_id IN (SELECT id FROM punch_event WHERE import_batch_id = $1 AND raw_badge = $3)`,
      [batchId, world.b.id, BADGE_D],
    )

    const response = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_A)}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1 })
    expect([200, 201], response.text).toContain(response.status)
    const body = response.body as MapBadgeSightingResult
    expect(body.status).toBe('mapped')
    expect(body.reprocess).toEqual({ punches_resolved: 2, batches_reprocessed: [batchId], batches_pending: [] })

    expect(await punches(batchId)).toEqual([
      { raw_badge: BADGE_A, person_id: world.a.id, resolution_status: 'resolved' },
      { raw_badge: BADGE_A, person_id: world.a.id, resolution_status: 'resolved' },
      { raw_badge: BADGE_B, person_id: null, resolution_status: 'quarantined' },
      { raw_badge: BADGE_B, person_id: null, resolution_status: 'quarantined' },
      { raw_badge: BADGE_C, person_id: world.b.id, resolution_status: 'resolved' },
      { raw_badge: BADGE_C, person_id: world.b.id, resolution_status: 'resolved' },
      { raw_badge: BADGE_D, person_id: world.b.id, resolution_status: 'resolved' },
      { raw_badge: BADGE_D, person_id: world.b.id, resolution_status: 'resolved' },
    ])

    const pairsAfter = await pairsOf(batchId, BADGE_A)
    expect(pairsAfter.map((p) => p.id), 'the SAME pair row, reconciled — never a second one').toEqual(pairsBefore.map((p) => p.id))
    expect(pairsAfter[0]?.person_id).toBe(world.a.id)
    expect(pairsAfter[0]?.employment_contract_id, 'attributed').not.toBeNull()
    expect(await recordsOf(world.a.id)).toEqual([{ entry_date: DAY_1, device_seconds: 8 * 3600 + 3 * 60 }])

    expect((await pairsOf(batchId, BADGE_B))[0]?.person_id, 'B is never resolved').toBeNull()
    expect((await pairsOf(batchId, BADGE_C))[0]?.person_id, 'C is never re-paired').toBeNull()
    expect((await pairsOf(batchId, BADGE_D))[0]?.employment_contract_id, 'D is never attributed').toBeNull()
    expect(await recordsOf(world.b.id)).toEqual([])

    expect(await batchStatus(batchId), 'the batch is back where it was, with the live count').toMatchObject({
      status: 'completed',
      quarantined_count: 2,
      error: null,
    })

    expect(await ticketStatuses(BADGE_A)).toEqual(['resolved'])
    expect(await ticketStatuses(BADGE_B)).toEqual(['open'])
    const { rows: closers } = await ownerPool().query<{ resolved_by: string }>(
      `SELECT resolved_by FROM review_queue_item WHERE kind = 'unknown_badge' AND subject_ref ->> 'raw_badge' = $1`,
      [BADGE_A],
    )
    expect(closers[0]?.resolved_by, 'the mapper closed it').toBe(mapperId)

    // A later whole-batch re-run agrees with the reprocess and picks BADGE_B up too.
    const rerun = await importer.post(`/api/imports/${batchId}/rerun`).send({ reason: 'تحقق' })
    expect(rerun.status, rerun.text).toBe(200)
    expect((rerun.body as ImportRerunResult).batch.quarantined_count).toBe(0)
    expect((await pairsOf(batchId, BADGE_A)).map((p) => p.id)).toEqual(pairsBefore.map((p) => p.id))
    expect(await recordsOf(world.a.id)).toEqual([{ entry_date: DAY_1, device_seconds: 8 * 3600 + 3 * 60 }])
  })

  it('E-4 badge reprocessing adds the person and work date to the existing open long-span item', async () => {
    const world = await seedWorld()
    const longPerson = await seedPersonFixture({ n: 9, nameAr: 'عامل الامتداد' })
    await seedContractFixture({
      n: 9,
      personId: longPerson.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const batchId = await uploadRows(importer, world.device.id, [
      { biotime_id: BADGE_LONG, date: DAY_1, time: '00:05', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE_LONG, date: DAY_1, time: '23:05', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])

    const beforePair = (await pairsOf(batchId, BADGE_LONG))[0]
    expect(beforePair, 'the unknown badge still produces its exact machine pair').toBeDefined()
    expect(beforePair?.person_id).toBeNull()
    const before = await over20ItemsForPair(beforePair!.id)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({
      status: 'open',
      person_id: null,
      subject_ref: { punch_pair_id: beforePair!.id },
    })

    const mapped = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_LONG)}/map`)
      .send({ person_id: longPerson.id, valid_from: DAY_1 })
    expect([200, 201], mapped.text).toContain(mapped.status)
    expect((mapped.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })

    const afterPair = (await pairsOf(batchId, BADGE_LONG))[0]
    expect(afterPair?.id, 'reprocessing reconciles the same pair').toBe(beforePair?.id)
    expect(afterPair?.person_id).toBe(longPerson.id)
    const after = await over20ItemsForPair(beforePair!.id)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({
      id: before[0]?.id,
      status: 'open',
      person_id: longPerson.id,
      site_id: world.org.siteId,
      evidence: { entry_date: DAY_1 },
      subject_ref: { punch_pair_id: beforePair!.id },
    })
  })

  it('E-4 reprocessing does not reopen or rewrite a resolved long-span item', async () => {
    const world = await seedWorld()
    const longPerson = await seedPersonFixture({ n: 9, nameAr: 'عامل الامتداد' })
    await seedContractFixture({
      n: 9,
      personId: longPerson.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const batchId = await uploadRows(importer, world.device.id, [
      { biotime_id: BADGE_LONG_RESOLVED, date: DAY_1, time: '00:05', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE_LONG_RESOLVED, date: DAY_1, time: '23:05', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])
    const pair = (await pairsOf(batchId, BADGE_LONG_RESOLVED))[0]
    expect(pair).toBeDefined()
    const [item] = await over20ItemsForPair(pair!.id)
    expect(item?.status).toBe('open')
    const beforeResolution = item?.evidence
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'acknowledged',
              resolution_note = 'already reviewed', resolved_by = 'test-reviewer', resolved_at = now()
        WHERE id = $1`,
      [item!.id],
    )

    const mapped = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_LONG_RESOLVED)}/map`)
      .send({ person_id: longPerson.id, valid_from: DAY_1 })
    expect([200, 201], mapped.text).toContain(mapped.status)

    const after = await over20ItemsForPair(pair!.id)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({
      id: item?.id,
      status: 'resolved',
      person_id: null,
      evidence: beforeResolution,
    })
  })

  it('E-4 reprocessing refreshes the person on still-open unpaired and orphan punch items', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const batchId = await uploadRows(importer, world.device.id, [
      { biotime_id: BADGE_UNPAIRED, date: DAY_1, time: '08:00', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: BADGE_ORPHAN_OUT, date: DAY_1, time: '09:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
    ])

    async function residue(kind: 'unpaired_punch' | 'orphan_out', badge: string) {
      const { rows } = await ownerPool().query<{
        id: string
        status: string
        person_id: string | null
        site_id: string | null
      }>(
        `SELECT q.id, q.status, q.person_id, q.site_id
           FROM review_queue_item q
           JOIN punch_event pe ON pe.id = q.subject_ref ->> 'punch_event_id'
          WHERE q.legal_entity_id = $1 AND q.kind = $2
            AND pe.import_batch_id = $3 AND pe.raw_badge = $4`,
        [world.org.legalEntityId, kind, batchId, badge],
      )
      return rows[0]
    }

    const unpairedBefore = await residue('unpaired_punch', BADGE_UNPAIRED)
    const orphanBefore = await residue('orphan_out', BADGE_ORPHAN_OUT)
    expect(unpairedBefore).toMatchObject({ status: 'open', person_id: null })
    expect(orphanBefore).toMatchObject({ status: 'open', person_id: null })

    for (const badge of [BADGE_UNPAIRED, BADGE_ORPHAN_OUT]) {
      const mapped = await mapper
        .post(`/api/identity/unresolved-badges/${await sightingId(badge)}/map`)
        .send({ person_id: world.a.id, valid_from: DAY_1 })
      expect([200, 201], mapped.text).toContain(mapped.status)
    }

    expect(await residue('unpaired_punch', BADGE_UNPAIRED)).toMatchObject({
      id: unpairedBefore?.id,
      status: 'open',
      person_id: world.a.id,
      site_id: world.org.siteId,
    })
    expect(await residue('orphan_out', BADGE_ORPHAN_OUT)).toMatchObject({
      id: orphanBefore?.id,
      status: 'open',
      person_id: world.a.id,
      site_id: world.org.siteId,
    })
  })

  it('every batch holding the badge is reprocessed; a failed batch is left for T-5 and named pending', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)

    const first = await upload(importer, world.device.id, DAY_1, [BADGE_A])
    const second = await upload(importer, world.device.id, DAY_2, [BADGE_A])
    await ownerPool().query(`UPDATE import_batch SET status = 'failed', error = 'test' WHERE id = $1`, [second])

    const response = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_A)}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1 })
    expect([200, 201], response.text).toContain(response.status)
    expect((response.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [first],
      batches_pending: [second],
    })
    expect((await punches(first)).map((p) => p.resolution_status)).toEqual(['resolved', 'resolved'])
    expect((await punches(second)).map((p) => p.resolution_status), 'a failed batch is never half-finished by a badge').toEqual([
      'quarantined',
      'quarantined',
    ])
    expect(await batchStatus(second)).toMatchObject({ status: 'failed', error: 'test' })
  })

  it('a site mapping reprocesses both reader streams and pairs IN on A with OUT on B', async () => {
    const world = await seedWorld()
    const secondReader = await ensureDeviceFixture(SECOND_DEVICE_SERIAL, { siteId: world.org.siteId })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const crossReaderBadge = '970005'
    const batchId = await uploadCrossReaderShift(importer, world.device.id, crossReaderBadge, secondReader.serial)

    const { rows: openSightings } = await ownerPool().query<{ id: string; device_serial: string; status: string }>(
      `SELECT id, device_serial, status FROM unresolved_badge_sighting
        WHERE raw_badge = $1 ORDER BY device_serial`,
      [crossReaderBadge],
    )
    expect(openSightings).toEqual([
      { id: expect.any(String), device_serial: DEVICE_SERIAL, status: 'open' },
      { id: expect.any(String), device_serial: SECOND_DEVICE_SERIAL, status: 'open' },
    ])

    const mapped = await mapper
      .post(`/api/identity/unresolved-badges/${openSightings[0]!.id}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1, scope: 'site' })
    expect(mapped.status, mapped.text).toBe(201)
    expect((mapped.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })
    expect(await punches(batchId)).toEqual([
      { raw_badge: crossReaderBadge, person_id: world.a.id, resolution_status: 'resolved' },
      { raw_badge: crossReaderBadge, person_id: world.a.id, resolution_status: 'resolved' },
    ])
    expect(await pairsOf(batchId, crossReaderBadge)).toMatchObject([
      {
        person_id: world.a.id,
        employment_contract_id: world.contractA.id,
        in_device_serial: DEVICE_SERIAL,
        out_device_serial: SECOND_DEVICE_SERIAL,
      },
    ])
    const { rows: sightings } = await ownerPool().query<{ status: string; resolved_person_id: string | null }>(
      `SELECT status, resolved_person_id FROM unresolved_badge_sighting WHERE raw_badge = $1 ORDER BY device_serial`,
      [crossReaderBadge],
    )
    expect(sightings).toEqual([
      { status: 'mapped', resolved_person_id: world.a.id },
      { status: 'mapped', resolved_person_id: world.a.id },
    ])
  })

  it('reconciles a site-mapped cross-reader pair when IN and OUT came from separate import batches', async () => {
    const world = await seedWorld()
    const secondReader = await ensureDeviceFixture(SECOND_DEVICE_SERIAL, { siteId: world.org.siteId })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const badge = '970015'

    const inBatch = await uploadRows(importer, world.device.id, [
      { biotime_id: badge, date: DAY_1, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
    ])
    const outBatch = await uploadRows(importer, secondReader.id, [
      { biotime_id: badge, date: DAY_1, time: '15:05', punch_state: 'Check Out', serial: SECOND_DEVICE_SERIAL },
    ])
    const pairBefore = await pairsOf(outBatch, badge)
    expect(pairBefore, 'the later file carried the earlier check-in into its pair').toHaveLength(1)
    expect(pairBefore[0]?.person_id).toBeNull()

    const { rows: sightings } = await ownerPool().query<{ id: string; device_serial: string }>(
      `SELECT id, device_serial FROM unresolved_badge_sighting
        WHERE raw_badge = $1 ORDER BY device_serial`,
      [badge],
    )
    expect(sightings.map((row) => row.device_serial)).toEqual([DEVICE_SERIAL, SECOND_DEVICE_SERIAL])
    const mapped = await mapper
      .post(`/api/identity/unresolved-badges/${sightings[0]!.id}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1, scope: 'site' })
    expect(mapped.status, mapped.text).toBe(201)
    expect((mapped.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [inBatch, outBatch],
      batches_pending: [],
    })

    expect(await pairsOf(outBatch, badge)).toMatchObject([
      {
        id: pairBefore[0]?.id,
        person_id: world.a.id,
        employment_contract_id: world.contractA.id,
        in_device_serial: DEVICE_SERIAL,
        out_device_serial: SECOND_DEVICE_SERIAL,
      },
    ])
    expect(await recordsOf(world.a.id)).toEqual([{ entry_date: DAY_1, device_seconds: 8 * 3600 + 3 * 60 }])

    const { rows: eventIds } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_event WHERE raw_badge = $1 ORDER BY punched_at',
      [badge],
    )
    const { rows: queueItems } = await ownerPool().query<{ kind: string; status: string; resolution_kind: string | null }>(
      `SELECT kind, status, resolution_kind FROM review_queue_item
        WHERE subject_ref->>'punch_event_id' = ANY($1::text[])
          AND kind IN ('unpaired_punch', 'orphan_out')
        ORDER BY kind, status`,
      [eventIds.map((row) => row.id)],
    )
    expect(queueItems.filter((item) => item.status === 'open'), 'paired events leave no open pairing residue').toEqual([])
    expect(queueItems.filter((item) => item.resolution_kind !== 'paired')).toEqual([])
  })

  it('a device exception reprocesses only its reader even when a site default covers another reader', async () => {
    const world = await seedWorld()
    const secondReader = await ensureDeviceFixture(SECOND_DEVICE_SERIAL, { siteId: world.org.siteId })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const badge = '970006'
    const batchId = await uploadRows(importer, world.device.id, [
      { biotime_id: badge, date: DAY_1, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
      { biotime_id: badge, date: DAY_1, time: '12:00', punch_state: 'Check Out', serial: DEVICE_SERIAL },
      { biotime_id: badge, date: DAY_1, time: '13:00', punch_state: 'Check In', serial: secondReader.serial },
      { biotime_id: badge, date: DAY_1, time: '15:05', punch_state: 'Check Out', serial: secondReader.serial },
    ])
    const { rows: sightingRows } = await ownerPool().query<{ id: string; device_serial: string }>(
      `SELECT id, device_serial FROM unresolved_badge_sighting WHERE raw_badge = $1 ORDER BY device_serial`,
      [badge],
    )
    const deviceSighting = sightingRows.find((row) => row.device_serial === DEVICE_SERIAL)
    expect(deviceSighting).toBeDefined()
    // The site fallback is already recorded, but this action is specifically a reader
    // exception. Its reprocess must not pull the other reader into the named scope.
    await seedIdentifierFixture({
      n: 97,
      personId: world.b.id,
      value: badge,
      scopeDeviceSerial: null,
      scopeSiteId: world.org.siteId,
      validFrom: DAY_1,
    })

    const mapped = await mapper
      .post(`/api/identity/unresolved-badges/${deviceSighting!.id}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1, scope: 'device' })
    expect(mapped.status, mapped.text).toBe(201)
    expect((mapped.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })
    const { rows: state } = await ownerPool().query<{
      device_serial: string
      person_id: string | null
      resolution_status: string
    }>(
      `SELECT device_serial, person_id, resolution_status FROM punch_event
        WHERE import_batch_id = $1 ORDER BY device_serial, punched_at`,
      [batchId],
    )
    expect(state).toEqual([
      { device_serial: DEVICE_SERIAL, person_id: world.a.id, resolution_status: 'resolved' },
      { device_serial: DEVICE_SERIAL, person_id: world.a.id, resolution_status: 'resolved' },
      { device_serial: SECOND_DEVICE_SERIAL, person_id: null, resolution_status: 'quarantined' },
      { device_serial: SECOND_DEVICE_SERIAL, person_id: null, resolution_status: 'quarantined' },
    ])
  })

  it('badge reprocess keeps a proposed-month pair unpaid and exposes the distinct import warning', async () => {
    const world = await seedWorld()
    if (world.contractA.departmentId === null) throw new Error('badge reprocess fixture needs a department')
    await seedAccountingPeriodFixture({
      departmentId: world.contractA.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const batchId = await upload(importer, world.device.id, DAY_1, [BADGE_A])

    const response = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_A)}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_1 })
    expect([200, 201], response.text).toContain(response.status)
    expect((response.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })

    expect(await pairsOf(batchId, BADGE_A)).toMatchObject([
      { person_id: world.a.id, employment_contract_id: null },
    ])
    expect(await recordsOf(world.a.id)).toEqual([])
    const { rows } = await ownerPool().query<{
      status: string
      warnings: Array<{ code: string; message_ar: string }>
    }>('SELECT status, warnings FROM import_batch WHERE id = $1', [batchId])
    expect(rows[0]?.status).toBe('completed_with_warnings')
    expect(rows[0]?.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'proposed_period_skipped',
        message_ar: expect.stringContaining('المقترح للإقفال'),
      }),
    ]))
  })

  it('a mapping whose valid_from does not reach the punches resolves none of them', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const batchId = await upload(importer, world.device.id, DAY_1, [BADGE_A])

    const response = await mapper
      .post(`/api/identity/unresolved-badges/${await sightingId(BADGE_A)}/map`)
      .send({ person_id: world.a.id, valid_from: DAY_2 })
    expect([200, 201], response.text).toContain(response.status)
    expect((response.body as MapBadgeSightingResult).reprocess?.punches_resolved).toBe(0)
    expect((await punches(batchId)).map((p) => p.resolution_status)).toEqual(['quarantined', 'quarantined'])
    expect(await ticketStatuses(BADGE_A)).toEqual(['open'])
    expect(await batchStatus(batchId)).toMatchObject({ status: 'completed', error: null })
  })

  it('a manual client_badge identifier on E-4 (POST /persons/{id}/identifiers) reprocesses the same way', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const batchId = await upload(importer, world.device.id, DAY_1, [BADGE_A])

    const response = await importer.post(`/api/persons/${world.a.id}/identifiers`).send({
      kind: 'client_badge',
      value: BADGE_A,
      scope_device_serial: DEVICE_SERIAL,
      scope_site_id: null,
      valid_from: DAY_1,
      valid_to: null,
      source: 'e4_manual_mapping',
    })
    expect(response.status, response.text).toBe(201)
    expect((response.body as CreatedIdentifierRow).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })
    expect((await punches(batchId)).map((p) => p.person_id)).toEqual([world.a.id, world.a.id])
    expect(await ticketStatuses(BADGE_A)).toEqual(['resolved'])
  })
})
