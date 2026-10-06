import type { ImportRerunResult, MapBadgeSightingResult, UnresolvedBadgeSighting } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-504 (Q-18) — the unknown-badge flow end to end, through the real routes:
 *
 *   upload (T-5) → punches quarantined `unknown_badge` + ONE open T-7 ticket + ONE open
 *   `unresolved_badge_sighting` (E-4's queue) → E-4 «ربط» → a `client_badge` identifier scoped
 *   to the sighting's device from the chosen date → the punches resolve to the man at once
 *   (`reprocessBadge`) and the ticket closes as `mapped_identifier`, naming that identifier,
 *   audited; a later T-5 rerun agrees.
 *
 * Before PD-504 nothing at runtime wrote a sighting (only the seed did), so E-4 never listed
 * a badge an import had quarantined, and a rerun left the ticket open over resolved punches.
 *
 * `import-rerun.spec.ts` owns the rerun's own station writes; `unresolved-badge` reads and the
 * refusals of the map action are phase 1's. Neither is re-proved here.
 */

const PERIOD = '2026-08'
const DAY_1 = '2026-08-05'
const DAY_2 = '2026-08-06'
const BADGE = '960002'
const DEVICE_SERIAL = 'PD504-DEV-01'
const REASON = 'رُبطت البطاقة — إعادة تشغيل الدفعة'

type Sighting = {
  id: string
  site_id: string | null
  punch_count: number
  status: string
  first_seen_at: Date
  last_seen_at: Date
  resolved_person_id: string | null
}

async function sightings(): Promise<Sighting[]> {
  const { rows } = await ownerPool().query<Sighting>(
    `SELECT id, site_id, punch_count, status, first_seen_at, last_seen_at, resolved_person_id
       FROM unresolved_badge_sighting WHERE raw_badge = $1 AND device_serial = $2`,
    [BADGE, DEVICE_SERIAL],
  )
  return rows
}

type Ticket = { id: string; status: string; resolution_kind: string | null; resolution_ref: Record<string, string> | null; resolved_by: string | null }

async function tickets(): Promise<Ticket[]> {
  const { rows } = await ownerPool().query<Ticket>(
    `SELECT id, status, resolution_kind, resolution_ref, resolved_by
       FROM review_queue_item
      WHERE kind = 'unknown_badge' AND subject_ref ->> 'raw_badge' = $1 ORDER BY detected_at`,
    [BADGE],
  )
  return rows
}

async function keptPunches(batchId: string) {
  const { rows } = await ownerPool().query<{ person_id: string | null; resolution_status: string; resolution_reason: string | null }>(
    `SELECT person_id, resolution_status, resolution_reason FROM punch_event
      WHERE import_batch_id = $1 AND cleaning_state = 'kept' ORDER BY punched_at`,
    [batchId],
  )
  return rows
}

function csvFor(day: string) {
  return buildCsvUploadFixture([
    { biotime_id: BADGE, date: day, time: '07:02', punch_state: 'Check In', serial: DEVICE_SERIAL },
    { biotime_id: BADGE, date: day, time: '15:05', punch_state: 'Check Out', serial: DEVICE_SERIAL },
  ])
}

async function upload(agent: Agent, deviceId: string, day: string): Promise<string> {
  const file = csvFor(day)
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

async function rerun(agent: Agent, batchId: string): Promise<ImportRerunResult> {
  const response = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: REASON })
  expect(response.status, response.text).toBe(200)
  return response.body as ImportRerunResult
}

/** One man, contracted and roster-covered at the site, whose HR job number IS the badge's
 *  digits (`seedPersonFixture` writes it as his `internal_reference`) — and no device
 *  identifier: PD-504 keeps the two apart. */
async function seedWorld() {
  const org = await seedOrgFixture()
  const worker = await seedPersonFixture({ n: 1, nameAr: 'منتصر زلوم', masterJobNumber: BADGE })
  const contract = await seedContractFixture({ n: 1, personId: worker.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, worker, device }
}

describe('unknown badge → E-4 sighting → map → rerun → ticket closed (PD-504, Q-18)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('an import that quarantines an unknown badge writes ONE open sighting, listed by E-4; a job number is never a badge', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()

    const batchId = await upload(agent, world.device.id, DAY_1)

    const punches = await keptPunches(batchId)
    expect(punches).toHaveLength(2)
    for (const punch of punches) {
      expect(punch.resolution_status, 'an internal_reference equal to the badge claims nothing').toBe('quarantined')
      expect(punch.resolution_reason).toBe('unknown_badge')
      expect(punch.person_id).toBeNull()
    }
    expect((await tickets()).map((t) => t.status)).toEqual(['open'])

    const rows = await sightings()
    expect(rows, 'the importer wrote the sighting E-4 reads').toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'open', punch_count: 2, site_id: world.org.siteId, resolved_person_id: null })
    expect(rows[0]?.first_seen_at.toISOString()).toBe('2026-08-05T04:02:00.000Z')
    expect(rows[0]?.last_seen_at.toISOString()).toBe('2026-08-05T12:05:00.000Z')

    const listed = await agent.get('/api/identity/unresolved-badges')
    expect(listed.status, listed.text).toBe(200)
    const ours = (listed.body as { rows: UnresolvedBadgeSighting[] }).rows.filter((row) => row.raw_badge === BADGE)
    expect(ours.map((row) => [row.id, row.device_serial, row.status])).toEqual([[rows[0]?.id, DEVICE_SERIAL, 'open']])

    const focused = await agent
      .get('/api/identity/unresolved-badges')
      .query({ raw_badge: BADGE, device_serial: DEVICE_SERIAL, status: 'open' })
    expect(focused.status, focused.text).toBe(200)
    expect(focused.body.rows).toHaveLength(1)
    expect(focused.body.rows[0]).toMatchObject({ id: rows[0]?.id, raw_badge: BADGE, device_serial: DEVICE_SERIAL, status: 'open' })
  })

  it('a second batch and a rerun on the same badge/device never add a second sighting; the count is the live one', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()

    const first = await upload(agent, world.device.id, DAY_1)
    await upload(agent, world.device.id, DAY_2)
    expect(await sightings(), 'one row per (badge, device) — 0104\'s UNIQUE, updated not duplicated').toHaveLength(1)
    expect((await sightings())[0]?.punch_count, 'both days\' quarantined punches').toBe(4)
    expect((await sightings())[0]?.last_seen_at.toISOString()).toBe('2026-08-06T12:05:00.000Z')

    await rerun(agent, first)
    const after = await sightings()
    expect(after, 'a rerun over the same punches adds nothing').toHaveLength(1)
    expect(after[0]?.punch_count, 'never incremented by a rerun').toBe(4)
    expect((await tickets()).map((t) => t.status), 'one ticket per (badge, device, period)').toEqual(['open'])
  })

  it('E-4 maps the sighting to a client_badge from the chosen date; the mapping resolves the punches and closes the ticket as mapped_identifier, audited', async () => {
    const world = await seedWorld()
    const { agent, userAccountId } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, DAY_1)
    const [sighting] = await sightings()
    if (!sighting) throw new Error('precondition: the import wrote the sighting')
    const [ticket] = await tickets()
    if (!ticket) throw new Error('precondition: the import raised the ticket')

    const mapped = await agent
      .post(`/api/identity/unresolved-badges/${sighting.id}/map`)
      .send({ person_id: world.worker.id, valid_from: DAY_1 })
    expect([200, 201], mapped.text).toContain(mapped.status)
    expect((mapped.body as UnresolvedBadgeSighting).status).toBe('mapped')

    const { rows: identifiers } = await ownerPool().query<{ id: string; kind: string; scope_device_serial: string | null; scope_site_id: string | null; valid_from: string }>(
      `SELECT id, kind, scope_device_serial, scope_site_id, valid_from::text AS valid_from
         FROM person_identifier WHERE person_id = $1 AND value = $2 AND kind = 'client_badge'`,
      [world.worker.id, BADGE],
    )
    expect(identifiers).toHaveLength(1)
    expect(identifiers[0]).toMatchObject({ scope_device_serial: null, scope_site_id: world.org.siteId, valid_from: DAY_1 })
    const identifierId = identifiers[0]?.id

    const { rows: sightingAudits } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM audit_event
        WHERE entity_type = 'unresolved_badge_sighting' AND entity_id = $1
          AND action = 'update' AND after ->> 'status' = 'mapped'
          AND after ->> 'identifier_id' = $2`,
      [sighting.id, identifierId],
    )
    expect(Number(sightingAudits[0]?.n), 'the map action audits its own sighting exactly once').toBe(1)

    // The mapping itself re-resolves the badge's quarantined punches (`reprocessBadge`) — no
    // T-5 re-run is needed, and a later one changes nothing.
    expect((mapped.body as MapBadgeSightingResult).reprocess).toEqual({
      punches_resolved: 2,
      batches_reprocessed: [batchId],
      batches_pending: [],
    })
    for (const punch of await keptPunches(batchId)) {
      expect(punch).toEqual({ person_id: world.worker.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' })
    }

    const result = await rerun(agent, batchId)
    expect(result.batch.quarantined_count).toBe(0)
    for (const punch of await keptPunches(batchId)) {
      expect(punch).toEqual({ person_id: world.worker.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' })
    }

    const closed = await tickets()
    expect(closed).toEqual([
      {
        id: ticket.id,
        status: 'resolved',
        resolution_kind: 'mapped_identifier',
        resolution_ref: { person_identifier_id: identifierId },
        resolved_by: userAccountId,
      },
    ])
    const { rows: audits } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_event
        WHERE entity_type = 'review_queue_item' AND entity_id = $1 AND actor_id = $2
          AND after ->> 'status' = 'resolved'`,
      [ticket.id, userAccountId],
    )
    expect(Number(audits[0]?.n), 'the close is audited like a T-7 resolve').toBe(1)
    expect((await sightings())[0]?.status, 'a mapped sighting is never reopened by the rerun').toBe('mapped')

    const allStatuses = await agent
      .get('/api/identity/unresolved-badges')
      .query({ raw_badge: BADGE, device_serial: DEVICE_SERIAL, status: 'all' })
    expect(allStatuses.status, allStatuses.text).toBe(200)
    expect(allStatuses.body.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: sighting.id, status: 'mapped', resolved_person_id: world.worker.id })]),
    )
  })

  it('a mapping whose valid_from does not reach a punch leaves that punch quarantined and its ticket open (INV-18)', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, DAY_1)
    const [sighting] = await sightings()
    if (!sighting) throw new Error('precondition: the import wrote the sighting')

    const mapped = await agent
      .post(`/api/identity/unresolved-badges/${sighting.id}/map`)
      .send({ person_id: world.worker.id, valid_from: DAY_2 })
    expect([200, 201], mapped.text).toContain(mapped.status)

    await rerun(agent, batchId)
    for (const punch of await keptPunches(batchId)) {
      expect(punch.resolution_status, 'the badge was not his on DAY_1').toBe('quarantined')
    }
    expect((await tickets()).map((t) => t.status), 'no ticket closes over a punch still quarantined').toEqual(['open'])
  })
})
