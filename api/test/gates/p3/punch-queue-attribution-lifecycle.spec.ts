import type { ReviewQueueListResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { raiseQueueItems } from '../../../src/operations/attendance/cleaning/review-queue-writer.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * A punch-keyed review item (`unpaired_punch`, `orphan_out`, `punch_state_breach`,
 * `geographic_implausibility`) is ABOUT a punch event, so its stored person and department
 * are the punch's identity, not a copy taken once at raise time. Every reader that filters on
 * the stored columns — T-7's department filter, the payroll close's department × month set,
 * escalation, audit — must see the same person the punch names, whichever path changed it.
 *
 * The lifecycle under test: a punch imported while its badge is unknown raises a residue
 * item with nobody on it; the badge is mapped later on E-4; the item must then carry the
 * mapped person and that person's contract department. Resolved items are closed history and
 * never move.
 */

const PERIOD = '2026-08'
const DAY = '2026-08-05'
const DEVICE_SERIAL = 'PQA-DEV-01'
const E4_CODES = ['identity.unresolved_badge.read', 'identity.unresolved_badge.map']

type Residue = {
  id: string
  status: string
  person_id: string | null
  site_id: string | null
  department_id: string | null
  period: string | null
  deferred_until: string | null
}

async function residueFor(kind: string, badge: string): Promise<Residue> {
  const { rows } = await ownerPool().query<Residue>(
    `SELECT q.id, q.status, q.person_id, q.site_id, q.department_id, trim(q.period) AS period,
            q.deferred_until::text AS deferred_until
       FROM review_queue_item q
       JOIN punch_event pe ON pe.id = q.subject_ref ->> 'punch_event_id'
      WHERE q.kind = $1 AND pe.raw_badge = $2`,
    [kind, badge],
  )
  if (rows.length !== 1) throw new Error(`expected one ${kind} item for ${badge}, found ${rows.length}`)
  return rows[0]!
}

async function punchOf(badge: string): Promise<{ id: string; legal_entity_id: string }> {
  const { rows } = await ownerPool().query<{ id: string; legal_entity_id: string }>(
    'SELECT id, legal_entity_id FROM punch_event WHERE raw_badge = $1 ORDER BY punched_at LIMIT 1',
    [badge],
  )
  if (!rows[0]) throw new Error(`no punch for ${badge}`)
  return rows[0]
}

async function sightingId(badge: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM unresolved_badge_sighting WHERE raw_badge = $1 AND device_serial = $2',
    [badge, DEVICE_SERIAL],
  )
  if (!rows[0]) throw new Error(`precondition: the import wrote a sighting for ${badge}`)
  return rows[0].id
}

async function uploadSingles(agent: Agent, deviceId: string, rows: Array<{ badge: string; time: string; state: 'Check In' | 'Check Out' }>) {
  const file = buildCsvUploadFixture(rows.map((row) => ({
    biotime_id: row.badge,
    date: DAY,
    time: row.time,
    punch_state: row.state,
    serial: DEVICE_SERIAL,
  })))
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  expect(response.status, response.text).toBe(201)
}

async function mapBadge(agent: Agent, badge: string, personId: string) {
  const response = await agent
    .post(`/api/identity/unresolved-badges/${await sightingId(badge)}/map`)
    .send({ person_id: personId, valid_from: DAY })
  expect([200, 201], response.text).toContain(response.status)
}

async function seedWorld() {
  const org = await seedOrgFixture()
  const a = await seedPersonFixture({ n: 1, nameAr: 'عامل أ' })
  const b = await seedPersonFixture({ n: 2, nameAr: 'عامل ب' })
  const contractA = await seedContractFixture({ n: 1, personId: a.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  const contractB = await seedContractFixture({ n: 2, personId: b.id, siteId: org.siteId, departmentId: org.closedDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8 })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: org.siteId })
  return { org, a, b, contractA, contractB, device }
}

describe('a punch-keyed review item carries its punch\'s identity through the whole lifecycle', () => {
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

  it('raised before the badge is mapped, the open item takes the mapped person and contract department; T-7 and the close department-month find it', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    await uploadSingles(importer, world.device.id, [
      { badge: '981001', time: '08:00', state: 'Check In' },
      { badge: '981002', time: '09:00', state: 'Check Out' },
    ])

    expect(await residueFor('unpaired_punch', '981001')).toMatchObject({
      status: 'open', person_id: null, department_id: null, site_id: world.org.siteId, period: PERIOD,
    })
    expect(await residueFor('orphan_out', '981002')).toMatchObject({ status: 'open', person_id: null, department_id: null })

    await mapBadge(mapper, '981001', world.a.id)
    await mapBadge(mapper, '981002', world.a.id)

    const unpaired = await residueFor('unpaired_punch', '981001')
    expect(unpaired).toMatchObject({
      status: 'open', person_id: world.a.id, department_id: world.org.openDepartmentId, site_id: world.org.siteId,
    })
    expect(await residueFor('orphan_out', '981002')).toMatchObject({
      status: 'open', person_id: world.a.id, department_id: world.org.openDepartmentId,
    })

    // T-7's department filter reads the stored column.
    const list = await importer.get(
      `/api/review-queue?kind=unpaired_punch&department=${encodeURIComponent(world.org.openDepartmentId)}`,
    )
    expect(list.status, list.text).toBe(200)
    expect((list.body as ReviewQueueListResponse).rows.map((row) => row.id)).toContain(unpaired.id)
    expect((list.body as ReviewQueueListResponse).rows.find((row) => row.id === unpaired.id)).toMatchObject({
      person_id: world.a.id,
      person_name_ar: 'عامل أ',
      entry_date_label: '05/08/2026',
    })

    // The payroll close's department × month set (close/support.ts, close/matrix.query.ts).
    const { rows: closeSet } = await ownerPool().query<{ id: string }>(
      `SELECT rqi.id FROM review_queue_item rqi
        WHERE rqi.status <> 'resolved' AND rqi.legal_entity_id = $1
          AND rqi.department_id = $2 AND rqi.period = $3`,
      [world.org.legalEntityId, world.org.openDepartmentId, PERIOD],
    )
    expect(closeSet.map((row) => row.id)).toContain(unpaired.id)
  })

  it('deferred and escalated items follow the mapping without changing their lifecycle; a resolved item keeps its history', async () => {
    const world = await seedWorld()
    const { agent: importer, userAccountId } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    await uploadSingles(importer, world.device.id, [
      { badge: '982001', time: '08:00', state: 'Check In' },
      { badge: '982002', time: '08:30', state: 'Check In' },
      { badge: '982003', time: '09:00', state: 'Check In' },
    ])
    const deferred = await residueFor('unpaired_punch', '982001')
    const escalated = await residueFor('unpaired_punch', '982002')
    const resolved = await residueFor('unpaired_punch', '982003')
    const deferReason = await seedReasonCode({ domain: 'attendance_correction', code: 'DEFER' })
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'deferred', deferred_until = '2030-01-01T00:00:00Z', defer_reason_code_id = $2
        WHERE id = $1`,
      [deferred.id, deferReason],
    )
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'escalated', escalated_at = now() WHERE id = $1`,
      [escalated.id],
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'manual_note', resolution_note = 'history',
              resolved_by = $2, resolved_at = now()
        WHERE id = $1`,
      [resolved.id, userAccountId],
    )
    const { rows: [resolvedBefore] } = await ownerPool().query(
      'SELECT person_id, department_id, updated_at FROM review_queue_item WHERE id = $1',
      [resolved.id],
    )

    for (const badge of ['982001', '982002', '982003']) await mapBadge(mapper, badge, world.a.id)

    expect(await residueFor('unpaired_punch', '982001')).toMatchObject({
      status: 'deferred', deferred_until: expect.stringContaining('2030-01-01'),
      person_id: world.a.id, department_id: world.org.openDepartmentId,
    })
    expect(await residueFor('unpaired_punch', '982002')).toMatchObject({
      status: 'escalated', person_id: world.a.id, department_id: world.org.openDepartmentId,
    })
    const { rows: [resolvedAfter] } = await ownerPool().query(
      'SELECT person_id, department_id, updated_at FROM review_queue_item WHERE id = $1',
      [resolved.id],
    )
    expect(resolvedAfter, 'a resolved item is closed history').toEqual(resolvedBefore)
  })

  it('a later identity change moves the open item with its punch: correction to another person, then an ambiguous re-resolution', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    await uploadSingles(importer, world.device.id, [{ badge: '983001', time: '08:00', state: 'Check In' }])
    await mapBadge(mapper, '983001', world.a.id)
    expect(await residueFor('unpaired_punch', '983001')).toMatchObject({ person_id: world.a.id, department_id: world.org.openDepartmentId })

    const punch = await punchOf('983001')
    // Every writer of punch_event.person_id (resolution, a whole-batch re-run, a merge) goes
    // through the same column; the item follows whichever wrote it.
    await ownerPool().query(`UPDATE punch_event SET person_id = $2 WHERE id = $1`, [punch.id, world.b.id])
    expect(await residueFor('unpaired_punch', '983001')).toMatchObject({
      status: 'open', person_id: world.b.id, department_id: world.org.closedDepartmentId,
    })

    await ownerPool().query(
      `UPDATE punch_event SET person_id = NULL, resolution_status = 'quarantined', resolution_reason = 'ambiguous_badge'
        WHERE id = $1`,
      [punch.id],
    )
    expect(await residueFor('unpaired_punch', '983001')).toMatchObject({ status: 'open', person_id: null, department_id: null })
  })

  it('leaves the department empty when the person holds contracts in two departments at the site that day', async () => {
    const world = await seedWorld()
    await seedContractFixture({ n: 3, personId: world.a.id, siteId: world.org.siteId, departmentId: world.org.closedDepartmentId })
    const { agent: importer } = await app.asStaff()
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    await uploadSingles(importer, world.device.id, [{ badge: '984001', time: '08:00', state: 'Check In' }])
    await mapBadge(mapper, '984001', world.a.id)
    expect(await residueFor('unpaired_punch', '984001')).toMatchObject({ person_id: world.a.id, department_id: null })
  })

  it('a raise racing an identity change waits for it and stores the committed person', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    await uploadSingles(importer, world.device.id, [{ badge: '985001', time: '08:00', state: 'Check In' }])
    const punch = await punchOf('985001')
    // Clear the import's own item so the raise below is a fresh insert.
    await ownerPool().query(`DELETE FROM review_queue_item WHERE subject_ref ->> 'punch_event_id' = $1`, [punch.id])

    const mapping = await ownerPool().connect()
    const raiser = await ownerPool().connect()
    try {
      await mapping.query('BEGIN')
      await mapping.query(`UPDATE punch_event SET person_id = $2 WHERE id = $1`, [punch.id, world.a.id])

      await raiser.query('BEGIN')
      let settled = false
      const raise = raiseQueueItems(raiser, [{
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: punch.id },
        evidence: {},
        personId: null,
        siteId: world.org.siteId,
        period: PERIOD,
        legalEntityId: punch.legal_entity_id,
      }], () => ({ dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null }))
        .finally(() => { settled = true })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(settled, 'the raise waits for the uncommitted identity change').toBe(false)
      await mapping.query('COMMIT')
      expect(await raise).toBe(1)
      await raiser.query('COMMIT')
    } finally {
      // A failed assertion above leaves either transaction open; never hand a pooled client
      // back mid-transaction (its row lock would block the next spec's truncate).
      await mapping.query('ROLLBACK').catch(() => undefined)
      await raiser.query('ROLLBACK').catch(() => undefined)
      mapping.release()
      raiser.release()
    }
    expect(await residueFor('unpaired_punch', '985001')).toMatchObject({
      person_id: world.a.id, department_id: world.org.openDepartmentId,
    })
  })

  it('never touches another legal entity\'s row that names the same punch', async () => {
    const world = await seedWorld()
    const { agent: importer } = await app.asStaff()
    await uploadSingles(importer, world.device.id, [{ badge: '986001', time: '08:00', state: 'Check In' }])
    const punch = await punchOf('986001')
    const foreign = 'PQA-FOREIGN-LE'
    await ownerPool().query(
      'INSERT INTO legal_entity (id, code, name_ar, is_default) VALUES ($1, $2, $3, false) ON CONFLICT (id) DO NOTHING',
      [foreign, 'PQAF', 'كيان أجنبي'],
    )
    await ownerPool().query(
      `INSERT INTO review_queue_item (id, legal_entity_id, kind, subject_ref, evidence, period)
       VALUES ('PQA-FOREIGN-ITEM', $1, 'unpaired_punch', jsonb_build_object('punch_event_id', $2::text), '{}', $3)`,
      [foreign, punch.id, PERIOD],
    )
    await ownerPool().query(`UPDATE punch_event SET person_id = $2 WHERE id = $1`, [punch.id, world.a.id])
    const { rows } = await ownerPool().query<{ person_id: string | null; department_id: string | null }>(
      `SELECT person_id, department_id FROM review_queue_item WHERE id = 'PQA-FOREIGN-ITEM'`,
    )
    expect(rows[0]).toEqual({ person_id: null, department_id: null })
  })
})
