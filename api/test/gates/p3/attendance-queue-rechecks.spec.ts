import type { MeasuredQueueKind } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { recheckQueueItems } from '../../../src/operations/attendance/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
  seedSiteGeoFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  buildCsvUploadFixture,
  ensureDeviceFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * The attendance module's registered re-checks (`queues/rechecks/`) — the safety net the
 * hourly sweep runs over every unresolved item of a `measured` kind. Every item below is
 * RAISED BY THE REAL PATH (an import, a rerun), its condition is then removed by a path the
 * kind's event closer does not see (or with the item deferred — every event closer touches
 * `open` items only), and `recheckQueueItems({ kinds: [kind] })` must close it as
 * `condition_cleared` / `system` with an Arabic note naming what cleared it. Each kind also
 * carries a negative control: the condition still holds → the item stays where it was.
 */

const PERIOD = '2026-08'
const DAY = '2026-08-05'
const DEVICE = 'RCA-DEV-01'
const BADGE = '980001'

type CsvRow = { badge: string; time: string; state: 'Check In' | 'Check Out'; date?: string; serial?: string }

async function upload(agent: Agent, deviceId: string, rows: readonly CsvRow[]): Promise<string> {
  const file = buildCsvUploadFixture(
    rows.map((row) => ({
      biotime_id: row.badge,
      date: row.date ?? DAY,
      time: row.time,
      punch_state: row.state,
      serial: row.serial ?? DEVICE,
    })),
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

type ItemRow = {
  id: string
  status: string
  resolution_kind: string | null
  resolved_by: string | null
  resolution_note: string | null
}

async function itemsOf(kind: string, where: string, params: unknown[]): Promise<ItemRow[]> {
  const { rows } = await ownerPool().query<ItemRow>(
    `SELECT id, status, resolution_kind, resolved_by, resolution_note
       FROM review_queue_item WHERE kind = $1 AND ${where} ORDER BY detected_at, id`,
    [kind, ...params],
  )
  return rows
}

async function itemById(id: string): Promise<ItemRow> {
  const { rows } = await ownerPool().query<ItemRow>(
    'SELECT id, status, resolution_kind, resolved_by, resolution_note FROM review_queue_item WHERE id = $1',
    [id],
  )
  return rows[0]!
}

async function onlyItem(kind: string, where: string, params: unknown[]): Promise<ItemRow> {
  const items = await itemsOf(kind, where, params)
  expect(items, `premise: the real path raised exactly one ${kind}`).toHaveLength(1)
  expect(items[0]!.status).toBe('open')
  return items[0]!
}

let deferN = 0
async function defer(id: string): Promise<void> {
  deferN += 1
  const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: `RCADEFER${deferN}` })
  await ownerPool().query(
    `UPDATE review_queue_item
        SET status = 'deferred', deferred_until = now() + interval '7 days', defer_reason_code_id = $2
      WHERE id = $1`,
    [id, reasonCodeId],
  )
}

async function recheck(kind: MeasuredQueueKind): Promise<number> {
  return recheckQueueItems({ kinds: [kind] })
}

async function expectStillUnresolved(id: string, status: 'open' | 'deferred'): Promise<void> {
  expect((await itemById(id)).status, 'the condition still holds — the item stays').toBe(status)
}

async function expectClearedBySystem(id: string, note: RegExp): Promise<void> {
  const row = await itemById(id)
  expect(row).toMatchObject({ status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system' })
  expect(row.resolution_note).toMatch(/^أُغلق تلقائياً — /)
  expect(row.resolution_note).toMatch(note)
  const { rows } = await ownerPool().query<{ actor_id: string }>(
    `SELECT actor_id FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1 AND actor_id = 'system'`,
    [id],
  )
  expect(rows.length, 'one audit row by the system').toBeGreaterThanOrEqual(1)
}

/** One contracted, roster-covered worker at the site, badge `BADGE` device-scoped to `DEVICE`. */
async function seedWorld(options: { identifier?: boolean } = {}) {
  await seedAttendanceRuleLayer()
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: 1, nameAr: 'عامل الفحص' })
  const contract = await seedContractFixture({ n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, siteId: org.siteId })
  const device = await ensureDeviceFixture(DEVICE, { siteId: org.siteId })
  if (options.identifier !== false) {
    await seedIdentifierFixture({ n: 1, personId: person.id, value: BADGE, scopeDeviceSerial: DEVICE, validFrom: '2026-01-01' })
  }
  return { org, person, contract, device }
}

/** A segment edit's three steps (`segment-write.service.ts`): retire the old pair to itself,
 *  write the replacement, re-point the old pair at it. `replacement: null` stops after step 1. */
async function supersedePair(
  pairId: string,
  replacement: { inTime: string; outTime: string; contractId: string; personId: string; actorId: string } | null,
): Promise<string | null> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query('UPDATE punch_pair SET superseded_by_pair_id = id, version = version + 1 WHERE id = $1', [pairId])
    let newId: string | null = null
    if (replacement) {
      newId = `RCA-PAIR-${pairId}`
      const inAt = ammanInstant(DAY, replacement.inTime)
      const outAt = ammanInstant(DAY, replacement.outTime)
      await client.query(
        `INSERT INTO punch_pair
           (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
            person_id, employment_contract_id, created_by, accepted_by, accepted_at)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
                 EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
                 'manual', 'supervisor_typed', 'manual', $5, $6, $7, $7, now())`,
        [newId, inAt, outAt, DAY, replacement.personId, replacement.contractId, replacement.actorId],
      )
      await client.query('UPDATE punch_pair SET superseded_by_pair_id = $2 WHERE id = $1', [pairId, newId])
    }
    await client.query('COMMIT')
    return newId
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

describe('attendance queue re-checks — every measured attendance kind closes when its condition is measured gone', () => {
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

  it('unpaired_punch: a deferred item (the pairing closer touches open items only) closes once a T-6 completion pairs the punch', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [{ badge: BADGE, time: '07:02', state: 'Check In' }])
    const { rows: punches } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM punch_event WHERE import_batch_id = $1 AND punch_state = 'check_in'`,
      [batchId],
    )
    const punchId = punches[0]!.id
    const item = await onlyItem('unpaired_punch', `subject_ref ->> 'punch_event_id' = $2`, [punchId])
    await defer(item.id)

    expect(await recheck('unpaired_punch')).toBe(0)
    await expectStillUnresolved(item.id, 'deferred')

    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'RCA_TYPED_OUT' })
    const repair = await agent.post('/api/punches/pair').send({
      in_event_id: punchId,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(repair.status, repair.text).toBe(200)
    await expectStillUnresolved(item.id, 'deferred')

    expect(await recheck('unpaired_punch')).toBe(1)
    await expectClearedBySystem(item.id, /اقترنت البصمة بزوج فعّال: دخول 2026-08-05 07:02 – خروج 2026-08-05 15:00/)
  })

  it('orphan_out: closes once cleaning re-classifies the lone check-out as a duplicate; stays while it is still a kept, unpaired punch', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [{ badge: BADGE, time: '15:05', state: 'Check Out' }])
    const { rows: punches } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_event WHERE import_batch_id = $1',
      [batchId],
    )
    const item = await onlyItem('orphan_out', `subject_ref ->> 'punch_event_id' = $2`, [punches[0]!.id])

    expect(await recheck('orphan_out')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query(`UPDATE punch_event SET cleaning_state = 'collapsed_duplicate' WHERE id = $1`, [punches[0]!.id])
    expect(await recheck('orphan_out')).toBe(1)
    await expectClearedBySystem(item.id, /تكراراً لبصمة أخرى محفوظة/)
  })

  it('over_20h_span: stays while the long pair stands or is retired with no successor; closes once a segment edit replaces it within the ceiling', async () => {
    const world = await seedWorld()
    const { agent, userAccountId } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [
      { badge: BADGE, time: '00:05', state: 'Check In' },
      { badge: BADGE, time: '23:05', state: 'Check Out' },
    ])
    const { rows: pairs } = await ownerPool().query<{ id: string; employment_contract_id: string | null }>(
      'SELECT id, employment_contract_id FROM punch_pair WHERE import_batch_id = $1',
      [batchId],
    )
    expect(pairs).toHaveLength(1)
    const pairId = pairs[0]!.id
    const item = await onlyItem('over_20h_span', `subject_ref ->> 'punch_pair_id' = $2`, [pairId])

    expect(await recheck('over_20h_span')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query(`UPDATE punch_pair SET out_at = out_at - interval '1 hour', duration_seconds = duration_seconds - 3600 WHERE id = $1`, [pairId])
    expect(await recheck('over_20h_span')).toBe(0)
    expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [item.id])).rows[0].evidence.duration_seconds).toBe(22 * 3600)

    // A retired segment with no successor is not a measured span — the item stays.
    await supersedePair(pairId, null)
    expect(await recheck('over_20h_span')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query('UPDATE punch_pair SET superseded_by_pair_id = NULL WHERE id = $1', [pairId])
    await supersedePair(pairId, {
      inTime: '07:00',
      outTime: '16:00',
      contractId: world.contract.id,
      personId: world.person.id,
      actorId: userAccountId,
    })
    expect(await recheck('over_20h_span')).toBe(1)
    await expectClearedBySystem(item.id, /استُبدل الزوج بمقطع مدته 9 س ضمن الحد 20 س/)
  })

  it('over_20h_span: a span the system closed is raised again by a re-pair that still finds it over the ceiling; a person\'s acknowledgement is not', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [
      { badge: BADGE, time: '00:05', state: 'Check In' },
      { badge: BADGE, time: '23:05', state: 'Check Out' },
    ])
    const { rows: pairs } = await ownerPool().query<{ id: string }>('SELECT id FROM punch_pair WHERE import_batch_id = $1', [batchId])
    const pairId = pairs[0]!.id
    const item = await onlyItem('over_20h_span', `subject_ref ->> 'punch_pair_id' = $2`, [pairId])
    const spanItems = async () =>
      (
        await ownerPool().query<{ status: string; resolution_kind: string | null }>(
          `SELECT status, resolution_kind FROM review_queue_item
            WHERE kind = 'over_20h_span' AND subject_ref ->> 'punch_pair_id' = $1 ORDER BY detected_at, id`,
          [pairId],
        )
      ).rows
    const rerun = async () => {
      const response = await agent.post(`/api/imports/${batchId}/rerun`).send({ reason: 'إعادة معالجة بعد تعديل سياسة الحد' })
      expect(response.status, response.text).toBe(200)
    }

    // The sweep closed it (e.g. the span ceiling was raised for a while); the span is back.
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'condition_cleared',
              resolution_note = 'زال السبب', resolved_by = 'system', resolved_at = now() WHERE id = $1`,
      [item.id],
    )
    await rerun()
    expect(await spanItems()).toEqual([
      { status: 'resolved', resolution_kind: 'condition_cleared' },
      { status: 'open', resolution_kind: null },
    ])

    // A person's acknowledgement still stands: a later re-pair does not reopen the finding.
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'acknowledged',
              resolution_note = 'تمت المراجعة', resolved_by = 'someone', resolved_at = now()
        WHERE kind = 'over_20h_span' AND subject_ref ->> 'punch_pair_id' = $1 AND status <> 'resolved'`,
      [pairId],
    )
    await rerun()
    expect((await spanItems()).filter((row) => row.status !== 'resolved')).toEqual([])
  })

  it('attribution_ambiguous: a deferred item closes once no live pair of the person-day lacks a contract', async () => {
    await seedAttendanceRuleLayer()
    const orgA = await seedOrgFixture({ n: 1 })
    const orgB = await seedOrgFixture({ n: 2 })
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل بعقدين' })
    const contractA = await seedContractFixture({ n: 1, personId: person.id, siteId: orgA.siteId, departmentId: orgA.openDepartmentId })
    await seedContractFixture({ n: 2, personId: person.id, siteId: orgB.siteId, departmentId: orgB.openDepartmentId })
    const device = await ensureDeviceFixture(DEVICE, { siteId: orgA.siteId })
    await seedIdentifierFixture({ n: 1, personId: person.id, value: BADGE, scopeDeviceSerial: DEVICE, validFrom: '2026-01-01' })
    const { agent, userAccountId } = await app.asStaff()
    const batchId = await upload(agent, device.id, [
      { badge: BADGE, time: '07:02', state: 'Check In' },
      { badge: BADGE, time: '15:05', state: 'Check Out' },
    ])
    const item = await onlyItem('attribution_ambiguous', `subject_ref ->> 'person_id' = $2`, [person.id])
    await defer(item.id)

    expect(await recheck('attribution_ambiguous')).toBe(0)
    await expectStillUnresolved(item.id, 'deferred')

    const { rows: pairs } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM punch_pair WHERE import_batch_id = $1 AND employment_contract_id IS NULL',
      [batchId],
    )
    expect(pairs).toHaveLength(1)
    await supersedePair(pairs[0]!.id, {
      inTime: '07:00',
      outTime: '15:00',
      contractId: contractA.id,
      personId: person.id,
      actorId: userAccountId,
    })
    expect(await recheck('attribution_ambiguous')).toBe(1)
    await expectClearedBySystem(item.id, /لم يبقَ في هذا اليوم زوج بصمة بلا عقد: 1 زوج فعّال منسوب إلى عقده/)
  })

  it('unknown_badge: stays while a punch is still quarantined, closes once every punch resolved under an identifier — outside any batch pass', async () => {
    const world = await seedWorld({ identifier: false })
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [
      { badge: BADGE, time: '07:02', state: 'Check In' },
      { badge: BADGE, time: '15:05', state: 'Check Out' },
    ])
    const item = await onlyItem('unknown_badge', `subject_ref ->> 'raw_badge' = $2`, [BADGE])

    await seedIdentifierFixture({ n: 1, personId: world.person.id, value: BADGE, scopeDeviceSerial: DEVICE, validFrom: '2026-01-01' })
    expect(await recheck('unknown_badge'), 'an identifier alone does not resolve the quarantined punches').toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query(
      `UPDATE punch_event SET person_id = $2, resolution_status = 'resolved', resolution_reason = 'matched_identifier'
        WHERE import_batch_id = $1`,
      [batchId, world.person.id],
    )
    expect(await recheck('unknown_badge')).toBe(1)
    await expectClearedBySystem(item.id, /لم تبقَ بصمة محجوزة للبطاقة 980001 على الجهاز RCA-DEV-01 في 2026-08، ونُسبت بصماتها إلى «عامل الفحص»/)
  })

  it('ambiguous_badge: stays while the collision quarantines the punches, closes once one claimant remains and the punches resolve to him', async () => {
    const world = await seedWorld({ identifier: false })
    const second = await seedPersonFixture({ n: 2, nameAr: 'عامل ثانٍ' })
    await seedIdentifierFixture({ n: 501, personId: world.person.id, kind: 'client_badge', value: BADGE, scopeDeviceSerial: null, scopeSiteId: world.org.siteId, validFrom: '2026-01-01' })
    const rival = await seedIdentifierFixture({ n: 502, personId: second.id, kind: 'biotime_id', value: BADGE, scopeDeviceSerial: null, scopeSiteId: world.org.siteId, validFrom: '2026-01-01' })
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id, [
      { badge: BADGE, time: '07:02', state: 'Check In' },
      { badge: BADGE, time: '15:05', state: 'Check Out' },
    ])
    const item = await onlyItem('ambiguous_badge', `subject_ref ->> 'raw_badge' = $2`, [BADGE])

    expect(await recheck('ambiguous_badge')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query('DELETE FROM person_identifier WHERE id = $1', [rival.id])
    await ownerPool().query(
      `UPDATE punch_event SET person_id = $2, resolution_status = 'resolved', resolution_reason = 'matched_identifier'
        WHERE import_batch_id = $1`,
      [batchId, world.person.id],
    )
    expect(await recheck('ambiguous_badge')).toBe(1)
    await expectClearedBySystem(item.id, /ونُسبت بصماتها إلى «عامل الفحص»/)
  })

  it('department_string_mismatch: stays while the contract department differs from the FILO string, closes once it matches', async () => {
    const world = await seedWorld()
    const clientDepartment = 'قسم العميل للفحص'
    const batch = await seedImportBatchFixture({ sourceKind: 'filo_xls', deviceId: world.device.id, siteId: world.org.siteId, rowCount: 2 })
    await seedPunchEventsFixture(batch.id, [
      { deviceSerial: DEVICE, rawBadge: BADGE, punchedAt: ammanInstant(DAY, '07:30'), punchState: 'check_in', dataSource: 'filo', foreignEvidence: { department: clientDepartment }, entryDateProvisional: DAY },
      { deviceSerial: DEVICE, rawBadge: BADGE, punchedAt: ammanInstant(DAY, '15:30'), punchState: 'check_out', dataSource: 'filo', foreignEvidence: { department: clientDepartment }, entryDateProvisional: DAY },
    ])
    const { agent } = await app.asStaff()
    const rerun = await agent.post(`/api/imports/${batch.id}/rerun`).send({ reason: 'فحص' })
    expect(rerun.status, rerun.text).toBe(200)
    const item = await onlyItem('department_string_mismatch', `subject_ref ->> 'raw_department' = $2`, [clientDepartment])

    expect(await recheck('department_string_mismatch')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await ownerPool().query('UPDATE department SET name_ar = $2 WHERE id = $1', [world.org.openDepartmentId, clientDepartment])
    expect(await recheck('department_string_mismatch')).toBe(1)
    await expectClearedBySystem(item.id, /قسم العقد في النظام يطابق الآن «قسم العميل للفحص» لكل البصمات المحلولة \(2 بصمة، 1 موظف\)/)
  })

  it('geographic_implausibility: stays under the 300-minute minimum, closes once the travel matrix is corrected and the day re-measures plausible', async () => {
    await seedAttendanceRuleLayer()
    const orgA = await seedOrgFixture({ n: 1 })
    const orgB = await seedOrgFixture({ n: 2 })
    await seedSiteGeoFixture({ code: orgA.siteCode, clientId: orgA.clientId, lat: 31.95, lng: 35.93 })
    await seedSiteGeoFixture({ code: orgB.siteCode, clientId: orgB.clientId, lat: 29.53, lng: 35.0 })
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل الموقعين' })
    const contractA = await seedContractFixture({ n: 1, personId: person.id, siteId: orgA.siteId, departmentId: orgA.openDepartmentId, deviceWorkCode: 'RCA' })
    const contractB = await seedContractFixture({ n: 2, personId: person.id, siteId: orgB.siteId, departmentId: orgB.openDepartmentId, deviceWorkCode: 'RCB' })
    await seedIdentifierFixture({ n: 1, personId: person.id, kind: 'biotime_id', value: '981', scopeSiteId: orgA.siteId, scopeDeviceSerial: null })
    await seedIdentifierFixture({ n: 2, personId: person.id, kind: 'biotime_id', value: '982', scopeSiteId: orgB.siteId, scopeDeviceSerial: null })
    await seedRosterCoverFixture({ contractIds: [contractA.id], period: PERIOD, hours: 12, siteId: orgA.siteId })
    await seedRosterCoverFixture({ contractIds: [contractB.id], period: PERIOD, hours: 12, siteId: orgB.siteId })
    const deviceA = await ensureDeviceFixture('RCA-GEO-A', { siteId: orgA.siteId })
    await ensureDeviceFixture('RCA-GEO-B', { siteId: orgB.siteId })
    const { agent } = await app.asStaff()
    const putMatrix = async (minutes: number) => {
      const response = await agent
        .put('/api/travel-matrix')
        .set('Idempotency-Key', `rca-matrix-${minutes}`)
        .send({ pairs: [{ site_a: orgA.siteId, site_b: orgB.siteId, minimum_minutes: minutes }], preview: false })
      expect(response.status, response.text).toBe(200)
    }
    await putMatrix(300)
    const file = buildCsvUploadFixture([
      { biotime_id: '981', date: DAY, time: '07:00', punch_state: 'Check In', serial: 'RCA-GEO-A', work_code: 'RCA' },
      { biotime_id: '981', date: DAY, time: '11:00', punch_state: 'Check Out', serial: 'RCA-GEO-A', work_code: 'RCA' },
      { biotime_id: '982', date: DAY, time: '11:30', punch_state: 'Check In', serial: 'RCA-GEO-B', work_code: 'RCB' },
      { biotime_id: '982', date: DAY, time: '15:00', punch_state: 'Check Out', serial: 'RCA-GEO-B', work_code: 'RCB' },
    ])
    const response = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', deviceA.id)
      .attach('file', file.buffer, file.filename)
    expect(response.status, response.text).toBe(201)
    const item = await onlyItem('geographic_implausibility', 'person_id = $2', [person.id])

    expect(await recheck('geographic_implausibility')).toBe(0)
    await expectStillUnresolved(item.id, 'open')

    await putMatrix(290)
    expect(await recheck('geographic_implausibility')).toBe(0)
    expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [item.id])).rows[0].evidence).toMatchObject({
      required_minimum: { seconds: 290 * 60 }, shortfall: { seconds: 20 * 60 },
    })

    await putMatrix(240)
    expect(await recheck('geographic_implausibility')).toBe(1)
    await expectClearedBySystem(item.id, /الآن 270 د، لا يقل عن الحد الأدنى 240 د/)
  })

  it('geographic_implausibility: on a three-record day a plausible verdict about another pair does not close the named one', async () => {
    await seedAttendanceRuleLayer()
    const orgA = await seedOrgFixture({ n: 1 })
    const orgB = await seedOrgFixture({ n: 2 })
    const orgC = await seedOrgFixture({ n: 3 })
    await seedSiteGeoFixture({ code: orgA.siteCode, clientId: orgA.clientId, lat: 31.95, lng: 35.93 })
    await seedSiteGeoFixture({ code: orgB.siteCode, clientId: orgB.clientId, lat: 29.53, lng: 35.0 })
    await seedSiteGeoFixture({ code: orgC.siteCode, clientId: orgC.clientId, lat: 32.55, lng: 35.85 })
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل المواقع الثلاثة' })
    const contracts = await Promise.all(
      [orgA, orgB, orgC].map((org, index) =>
        seedContractFixture({ n: index + 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId, deviceWorkCode: `RC${index}` }),
      ),
    )
    for (const [index, org] of [orgA, orgB, orgC].entries()) {
      await seedIdentifierFixture({ n: index + 1, personId: person.id, kind: 'biotime_id', value: `98${index}`, scopeSiteId: org.siteId, scopeDeviceSerial: null })
      await seedRosterCoverFixture({ contractIds: [contracts[index]!.id], period: PERIOD, hours: 12, siteId: org.siteId })
    }
    const deviceA = await ensureDeviceFixture('RC3-GEO-A', { siteId: orgA.siteId })
    await ensureDeviceFixture('RC3-GEO-B', { siteId: orgB.siteId })
    await ensureDeviceFixture('RC3-GEO-C', { siteId: orgC.siteId })
    const { agent } = await app.asStaff()
    const matrix = await agent
      .put('/api/travel-matrix')
      .set('Idempotency-Key', 'rc3-matrix')
      .send({
        pairs: [
          { site_a: orgA.siteId, site_b: orgB.siteId, minimum_minutes: 300 },
          { site_a: orgB.siteId, site_b: orgC.siteId, minimum_minutes: 300 },
        ],
        preview: false,
      })
    expect(matrix.status, matrix.text).toBe(200)
    // A 07:00 → B 14:00 is 420 min (plausible); B 14:00 → C 16:30 is 150 min (implausible).
    const file = buildCsvUploadFixture([
      { biotime_id: '980', date: DAY, time: '07:00', punch_state: 'Check In', serial: 'RC3-GEO-A', work_code: 'RC0' },
      { biotime_id: '980', date: DAY, time: '09:00', punch_state: 'Check Out', serial: 'RC3-GEO-A', work_code: 'RC0' },
      { biotime_id: '981', date: DAY, time: '14:00', punch_state: 'Check In', serial: 'RC3-GEO-B', work_code: 'RC1' },
      { biotime_id: '981', date: DAY, time: '16:00', punch_state: 'Check Out', serial: 'RC3-GEO-B', work_code: 'RC1' },
      { biotime_id: '982', date: DAY, time: '16:30', punch_state: 'Check In', serial: 'RC3-GEO-C', work_code: 'RC2' },
      { biotime_id: '982', date: DAY, time: '18:00', punch_state: 'Check Out', serial: 'RC3-GEO-C', work_code: 'RC2' },
    ])
    const response = await agent
      .post('/api/imports')
      .field('source_kind', 'csv_upload')
      .field('device_id', deviceA.id)
      .attach('file', file.buffer, file.filename)
    expect(response.status, response.text).toBe(201)
    const item = await onlyItem('geographic_implausibility', 'person_id = $2', [person.id])
    expect(await recheck('geographic_implausibility')).toBe(0)

    // The B–C row goes: B→C is no longer evaluable, and the day's one verdict is A→B's
    // `plausible` — which says nothing about the pair the finding named.
    await ownerPool().query(
      `DELETE FROM travel_time_matrix WHERE site_a_id = ANY($1::text[]) AND site_b_id = ANY($1::text[])`,
      [[orgB.siteId, orgC.siteId]],
    )
    expect(await recheck('geographic_implausibility')).toBe(0)
    await expectStillUnresolved(item.id, 'open')
  })
})
