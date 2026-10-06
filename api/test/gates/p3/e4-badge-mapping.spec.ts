import { DOMAIN_ERROR_CODES, type CreateIdentifierInput } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const DAY_1 = '2026-08-05'
const DAY_2 = '2026-08-06'
const PERIOD = '2026-08'
const DEVICE_SERIAL = 'E4-MAP-DEV-01'
const BADGE = 'E4-MAP-960002'
const OTHER_DEVICE_SERIAL = 'E4-MAP-DEV-02'
const OTHER_SITE_DEVICE_SERIAL = 'E4-MAP-DEV-03'
const RERUN_REASON = 'أُضيف المعرّف بعد الحجر — إعادة تشغيل الدفعة'

async function seedWorld() {
  const org = await seedOrgFixture()
  const first = await seedPersonFixture({ n: 1, nameAr: 'موظف الربط الأول' })
  const second = await seedPersonFixture({ n: 2, nameAr: 'موظف الربط الثاني' })
  const contract = await seedContractFixture({
    n: 1,
    personId: first.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, first, second, device }
}

function clientBadge(
  value: string,
  validFrom = DAY_1,
  validTo: string | null = null,
  deviceSerial = DEVICE_SERIAL,
): CreateIdentifierInput {
  return {
    kind: 'client_badge',
    value,
    scope_device_serial: deviceSerial,
    scope_site_id: null,
    valid_from: validFrom,
    valid_to: validTo,
    source: 'e4_manual_mapping',
  }
}

function siteClientBadge(value: string, siteId: string, validFrom = DAY_1, validTo: string | null = null): CreateIdentifierInput {
  return {
    kind: 'client_badge',
    value,
    scope_device_serial: null,
    scope_site_id: siteId,
    valid_from: validFrom,
    valid_to: validTo,
    source: 'e4_manual_mapping',
  }
}

function siteBioTime(value: string, siteId: string, validFrom = DAY_1): CreateIdentifierInput {
  return {
    kind: 'biotime_id',
    value,
    scope_device_serial: null,
    scope_site_id: siteId,
    valid_from: validFrom,
    valid_to: null,
    source: 'e4_manual_mapping',
  }
}

async function createMapping(agent: Agent, personId: string, body: CreateIdentifierInput) {
  return agent.post(`/api/persons/${personId}/identifiers`).send(body)
}

type BadgeSighting = {
  id: string
  status: string
  resolved_person_id: string | null
}

async function sightingsForBadge(): Promise<BadgeSighting[]> {
  const { rows } = await ownerPool().query<BadgeSighting>(
    `SELECT id, status, resolved_person_id
       FROM unresolved_badge_sighting
      WHERE raw_badge = $1 AND device_serial = $2`,
    [BADGE, DEVICE_SERIAL],
  )
  return rows
}

type BadgeTicket = {
  id: string
  status: string
  resolution_kind: string | null
  resolution_ref: Record<string, string> | null
}

async function ticketsForBadge(): Promise<BadgeTicket[]> {
  const { rows } = await ownerPool().query<BadgeTicket>(
    `SELECT id, status, resolution_kind, resolution_ref
       FROM review_queue_item
      WHERE kind = 'unknown_badge'
        AND subject_ref ->> 'raw_badge' = $1
        AND subject_ref ->> 'device_serial' = $2
      ORDER BY detected_at`,
    [BADGE, DEVICE_SERIAL],
  )
  return rows
}

async function quarantinedPunchCount(batchId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM punch_event
      WHERE import_batch_id = $1 AND resolution_status = 'quarantined'`,
    [batchId],
  )
  return Number(rows[0]?.count ?? 0)
}

async function upload(agent: Agent, deviceId: string, deviceSerial = DEVICE_SERIAL): Promise<string> {
  const file = buildCsvUploadFixture([
    { biotime_id: BADGE, date: DAY_1, time: '07:02', punch_state: 'Check In', serial: deviceSerial },
    { biotime_id: BADGE, date: DAY_1, time: '15:05', punch_state: 'Check Out', serial: deviceSerial },
  ])
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  expect(response.status, response.text).toBe(201)
  const batchId = (response.body as { batch?: { id?: string } }).batch?.id
  if (!batchId) throw new Error('the import did not return a batch id')
  return batchId
}

async function rerun(agent: Agent, batchId: string): Promise<void> {
  const response = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: RERUN_REASON })
  expect(response.status, response.text).toBe(200)
}

describe('E-4 pre-import badge mapping (Part B)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('creates a site-wide manual badge mapping and writes its audit event', async () => {
    const world = await seedWorld()
    const { agent, userAccountId } = await app.asStaff()

    const response = await createMapping(agent, world.first.id, siteClientBadge(BADGE, world.org.siteId))
    expect([200, 201], response.text).toContain(response.status)
    expect(response.body).toMatchObject({
      person_id: world.first.id,
      kind: 'client_badge',
      value: BADGE,
      scope_device_serial: null,
      scope_site_id: world.org.siteId,
      valid_from: DAY_1,
      valid_to: null,
    })

    const { rows } = await ownerPool().query<{
      id: string
      action: string
      actor_id: string
      after: { kind?: string; scope_device_serial?: string | null; scope_site_id?: string | null; valid_from?: string }
    }>(
      `SELECT id, action, actor_id, after
         FROM audit_event
        WHERE entity_type = 'identifier' AND entity_id = $1
        ORDER BY at DESC
        LIMIT 1`,
      [response.body.id],
    )
    expect(rows[0]).toMatchObject({
      action: 'create',
      actor_id: userAccountId,
      after: { kind: 'client_badge', scope_device_serial: null, scope_site_id: world.org.siteId, valid_from: DAY_1 },
    })
  })

  it('resolves a later import directly, with no unknown-badge evidence or review item', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    await createMapping(agent, world.first.id, siteClientBadge(BADGE, world.org.siteId))

    const batchId = await upload(agent, world.device.id)
    const { rows: punches } = await ownerPool().query<{
      person_id: string | null
      resolution_status: string
      resolution_reason: string | null
    }>(
      `SELECT person_id, resolution_status, resolution_reason
         FROM punch_event
        WHERE import_batch_id = $1
        ORDER BY punched_at`,
      [batchId],
    )
    expect(punches).toHaveLength(2)
    expect(punches).toEqual([
      { person_id: world.first.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' },
      { person_id: world.first.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' },
    ])

    const { rows: sightings } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM unresolved_badge_sighting
        WHERE raw_badge = $1 AND device_serial = $2`,
      [BADGE, DEVICE_SERIAL],
    )
    expect(sightings[0]?.count).toBe('0')

    const { rows: reviewItems } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM review_queue_item
        WHERE kind = 'unknown_badge'
          AND subject_ref ->> 'raw_badge' = $1
          AND subject_ref ->> 'device_serial' = $2`,
      [BADGE, DEVICE_SERIAL],
    )
    expect(reviewItems[0]?.count).toBe('0')
  })

  it('manual mapping closes a covered sighting and re-resolves its punches at once; a later rerun agrees', async () => {
    const world = await seedWorld()
    const { agent, userAccountId } = await app.asStaff()
    const batchId = await upload(agent, world.device.id)

    const [sighting] = await sightingsForBadge()
    if (!sighting) throw new Error('the import did not create an open sighting')
    const [ticket] = await ticketsForBadge()
    if (!ticket) throw new Error('the import did not create an open T-7 item')

    const mapped = await createMapping(agent, world.first.id, siteClientBadge(BADGE, world.org.siteId))
    expect(mapped.status, mapped.text).toBe(201)

    const { rows: mappedRows } = await ownerPool().query<{
      status: string
      resolved_person_id: string | null
      resolved_by: string | null
      resolved_at: Date | null
    }>(
      `SELECT status, resolved_person_id, resolved_by, resolved_at
         FROM unresolved_badge_sighting WHERE id = $1`,
      [sighting.id],
    )
    expect(mappedRows[0]).toMatchObject({
      status: 'mapped',
      resolved_person_id: world.first.id,
      resolved_by: userAccountId,
    })
    expect(mappedRows[0]?.resolved_at).not.toBeNull()

    const { rows: sightingAudits } = await ownerPool().query<{ identifier_id: string; person_id: string }>(
      `SELECT after ->> 'identifier_id' AS identifier_id, after ->> 'resolved_person_id' AS person_id
         FROM audit_event
        WHERE entity_type = 'unresolved_badge_sighting'
          AND entity_id = $1 AND action = 'update' AND after ->> 'status' = 'mapped'`,
      [sighting.id],
    )
    expect(sightingAudits).toEqual([{ identifier_id: mapped.body.id, person_id: world.first.id }])

    // The mapping re-resolved the badge's quarantined punches itself (`reprocessBadge`) and
    // closed the T-7 ticket — no T-5 rerun needed.
    expect(mapped.body.reprocess).toEqual({ punches_resolved: 2, batches_reprocessed: [batchId], batches_pending: [] })
    expect((await ticketsForBadge()).map((row) => row.status)).toEqual(['resolved'])
    expect(await quarantinedPunchCount(batchId)).toBe(0)

    await rerun(agent, batchId)
    expect(await quarantinedPunchCount(batchId)).toBe(0)
    const rerunPunches = await ownerPool().query<{
      person_id: string | null
      resolution_status: string
      resolution_reason: string | null
    }>(
      `SELECT person_id, resolution_status, resolution_reason
         FROM punch_event
        WHERE import_batch_id = $1
        ORDER BY punched_at`,
      [batchId],
    )
    expect(rerunPunches.rows).toEqual([
      { person_id: world.first.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' },
      { person_id: world.first.id, resolution_status: 'resolved', resolution_reason: 'matched_identifier' },
    ])
    expect((await ticketsForBadge()).map((row) => row.status)).toEqual(['resolved'])
    expect((await ticketsForBadge())[0]).toMatchObject({
      resolution_kind: 'mapped_identifier',
      resolution_ref: { person_identifier_id: mapped.body.id },
    })
    expect((await sightingsForBadge())[0]?.status).toBe('mapped')
    expect(ticket.id).toBeTruthy()
  })

  it('leaves a sighting open when a manual mapping starts too late or names another device', async () => {
    const world = await seedWorld()
    const otherOrg = await seedOrgFixture({ n: 2 })
    const otherSiteDevice = await ensureDeviceFixture(OTHER_SITE_DEVICE_SERIAL, { siteId: otherOrg.siteId })
    const { agent } = await app.asStaff()
    await upload(agent, world.device.id)

    const late = await createMapping(agent, world.first.id, clientBadge(BADGE, DAY_2))
    expect(late.status, late.text).toBe(201)
    expect((await sightingsForBadge())[0]?.status).toBe('open')

    const otherDeviceMapping = await createMapping(
      agent,
      world.second.id,
      clientBadge(BADGE, DAY_1, null, otherSiteDevice.serial),
    )
    expect(otherDeviceMapping.status, otherDeviceMapping.text).toBe(201)
    expect((await sightingsForBadge())[0]?.status).toBe('open')
  })

  it('closes all open site-scoped sightings on that site, but not another site', async () => {
    const world = await seedWorld()
    const otherOrg = await seedOrgFixture({ n: 2 })
    const sameSiteDevice = await ensureDeviceFixture(OTHER_DEVICE_SERIAL, { siteId: world.org.siteId })
    const otherSiteDevice = await ensureDeviceFixture(OTHER_SITE_DEVICE_SERIAL, { siteId: otherOrg.siteId })
    const { agent } = await app.asStaff()

    await upload(agent, world.device.id)
    await upload(agent, sameSiteDevice.id, sameSiteDevice.serial)
    await upload(agent, otherSiteDevice.id, otherSiteDevice.serial)

    const mapped = await createMapping(agent, world.first.id, siteBioTime(BADGE, world.org.siteId))
    expect(mapped.status, mapped.text).toBe(201)

    const { rows } = await ownerPool().query<{ device_serial: string; site_id: string; status: string }>(
      `SELECT s.device_serial, d.site_id, s.status
         FROM unresolved_badge_sighting s
         JOIN device d ON d.serial = s.device_serial
        WHERE s.raw_badge = $1
        ORDER BY s.device_serial`,
      [BADGE],
    )
    expect(rows).toEqual([
      { device_serial: DEVICE_SERIAL, site_id: world.org.siteId, status: 'mapped' },
      { device_serial: OTHER_DEVICE_SERIAL, site_id: world.org.siteId, status: 'mapped' },
      { device_serial: OTHER_SITE_DEVICE_SERIAL, site_id: otherOrg.siteId, status: 'open' },
    ])
  })

  it('refuses same-tier collisions, allows a device override over a site default, and allows succession', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()

    const first = await createMapping(agent, world.first.id, clientBadge('E4-CONFLICT-1'))
    expect([200, 201]).toContain(first.status)

    const duplicate = await createMapping(agent, world.first.id, clientBadge('E4-CONFLICT-1'))
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierConflict)
    expect(duplicate.body.details.reason).toBe('exact_duplicate')

    const rival = await createMapping(agent, world.second.id, clientBadge('E4-CONFLICT-1'))
    expect(rival.status).toBe(409)
    expect(rival.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierConflict)
    expect(rival.body.details.reason).toBe('overlapping_owner')

    const crossScope = await createMapping(agent, world.second.id, siteBioTime('E4-CONFLICT-2', world.org.siteId))
    expect(crossScope.status).toBe(201)
    const deviceOverride = await createMapping(agent, world.first.id, clientBadge('E4-CONFLICT-2'))
    expect(deviceOverride.status).toBe(201)

    const siteConflict = await createMapping(agent, world.first.id, siteClientBadge('E4-CONFLICT-2', world.org.siteId))
    expect(siteConflict.status).toBe(409)
    expect(siteConflict.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierConflict)
    expect(siteConflict.body.details.reason).toBe('overlapping_owner')

    const wrongClientScope = await createMapping(agent, world.first.id, {
      ...clientBadge('E4-WRONG-SCOPE'),
      scope_device_serial: null,
      scope_site_id: null,
    })
    expect(wrongClientScope.status).toBe(422)
    expect(wrongClientScope.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierScopeInvalid)

    const wrongBioTimeScope = await createMapping(agent, world.first.id, {
      ...siteBioTime('E4-WRONG-SCOPE-2', world.org.siteId),
      scope_device_serial: DEVICE_SERIAL,
      scope_site_id: null,
    })
    expect(wrongBioTimeScope.status).toBe(422)
    expect(wrongBioTimeScope.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierScopeInvalid)

    const ended = await createMapping(agent, world.first.id, clientBadge('E4-SUCCESSION', DAY_1, DAY_2))
    expect(ended.status).toBe(201)
    const successor = await createMapping(agent, world.second.id, clientBadge('E4-SUCCESSION', DAY_2))
    expect(successor.status).toBe(201)
  })

  it('keeps an ended identifier readable in the person history', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const created = await createMapping(agent, world.first.id, clientBadge('E4-HISTORY', DAY_1, DAY_2))
    expect(created.status).toBe(201)

    const response = await agent.get(`/api/persons/${world.first.id}/identifiers`)
    expect(response.status, response.text).toBe(200)
    expect(response.body.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: created.body.id,
        value: 'E4-HISTORY',
        valid_from: DAY_1,
        valid_to: DAY_2,
      }),
    ]))
  })

  it('refuses identifier creation without identity.identifier.create', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaffWith(['identity.person.read', 'identity.identifier.read'])

    const response = await createMapping(agent, world.first.id, clientBadge('E4-FORBIDDEN'))
    expect(response.status).toBe(403)
  })

  it('refuses a badge for a draft person, as the sighting map does (FR-EMP-8), and writes nothing', async () => {
    await seedWorld()
    const draft = await seedPersonFixture({ n: 3, nameAr: 'موظف قيد الاعتماد', masterJobNumber: null, status: 'draft' })
    const { agent } = await app.asStaff()

    const response = await createMapping(agent, draft.id, clientBadge('E4-DRAFT'))
    expect(response.status, response.text).toBe(422)
    expect(response.body).toMatchObject({ code: DOMAIN_ERROR_CODES.ValidationFailed, details: { status: 'draft' } })
    const { rows } = await ownerPool().query('SELECT 1 FROM person_identifier WHERE person_id = $1', [draft.id])
    expect(rows).toHaveLength(0)
  })

  it('applies the same resolver-scope conflict rule to the sighting-map endpoint', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id)

    const [sighting] = (await ownerPool().query<{ id: string }>(
      `SELECT id
         FROM unresolved_badge_sighting
        WHERE raw_badge = $1 AND device_serial = $2`,
      [BADGE, DEVICE_SERIAL],
    )).rows
    if (!sighting) throw new Error('the upload did not create the E-4 sighting')

    // A site-scoped BioTime row collides with the default site-wide client badge.
    const siteMapping = await createMapping(agent, world.second.id, siteBioTime(BADGE, world.org.siteId, DAY_2))
    expect(siteMapping.status).toBe(201)

    const mapped = await agent
      .post(`/api/identity/unresolved-badges/${sighting.id}/map`)
      .send({ person_id: world.first.id, valid_from: DAY_1, scope: 'site' })
    expect(mapped.status).toBe(409)
    expect(mapped.body.code).toBe(DOMAIN_ERROR_CODES.IdentifierConflict)

    const { rows: stillOpen } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM unresolved_badge_sighting WHERE id = $1',
      [sighting.id],
    )
    expect(stillOpen[0]?.status).toBe('open')
    expect(batchId).toBeTruthy()
  })

  it('keeps a same-site cross-kind collision quarantined and visible to E-4 and T-7', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    await seedIdentifierFixture({
      n: 501,
      personId: world.first.id,
      kind: 'client_badge',
      value: BADGE,
      scopeDeviceSerial: null,
      scopeSiteId: world.org.siteId,
      validFrom: DAY_1,
    })
    await seedIdentifierFixture({
      n: 502,
      personId: world.second.id,
      kind: 'biotime_id',
      value: BADGE,
      scopeDeviceSerial: null,
      scopeSiteId: world.org.siteId,
      validFrom: DAY_1,
    })

    const batchId = await upload(agent, world.device.id)
    const { rows: punches } = await ownerPool().query<{ person_id: string | null; resolution_status: string; resolution_reason: string }>(
      `SELECT person_id, resolution_status, resolution_reason
         FROM punch_event WHERE import_batch_id = $1 ORDER BY punched_at`,
      [batchId],
    )
    expect(punches).toEqual([
      { person_id: null, resolution_status: 'quarantined', resolution_reason: 'ambiguous_badge' },
      { person_id: null, resolution_status: 'quarantined', resolution_reason: 'ambiguous_badge' },
    ])

    const [sighting] = await sightingsForBadge()
    expect(sighting).toMatchObject({ status: 'open', resolved_person_id: null })
    const { rows: humanTickets } = await ownerPool().query<{ kind: string; status: string }>(
      `SELECT kind, status FROM review_queue_item
        WHERE subject_ref ->> 'raw_badge' = $1 AND subject_ref ->> 'device_serial' = $2`,
      [BADGE, DEVICE_SERIAL],
    )
    expect(humanTickets).toContainEqual({ kind: 'ambiguous_badge', status: 'open' })

    const list = await agent.get('/api/identity/unresolved-badges?status=open')
    expect(list.status, list.text).toBe(200)
    expect(list.body.rows).toEqual(expect.arrayContaining([expect.objectContaining({ id: sighting?.id, raw_badge: BADGE })]))

    const attemptedGuess = await agent
      .post(`/api/identity/unresolved-badges/${sighting?.id}/map`)
      .send({ person_id: world.first.id, valid_from: DAY_1, scope: 'site' })
    expect(attemptedGuess.status).toBe(409)
    expect((await sightingsForBadge())[0]?.status).toBe('open')
    expect((await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM punch_event
        WHERE import_batch_id = $1 AND resolution_status = 'quarantined' AND resolution_reason = 'ambiguous_badge'`,
      [batchId],
    )).rows[0]?.count).toBe('2')
  })
})
