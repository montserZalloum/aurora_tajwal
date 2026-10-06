import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { createContractService } from '../../../src/kernel/identity/index.js'
import { createImportService } from '../../../src/operations/attendance/ingestion/import.service.js'
import { createPayableService } from '../../../src/operations/attendance/index.js'
import { reprocessBadge } from '../../../src/operations/attendance/ingestion/import.service.js'
import { createClassificationRunner, drainClassificationRequests } from '../../../src/operations/classification/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  buildCsvUploadFixture,
  ensureDeviceFixture,
  seedAttendanceRecordFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
} from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld, type RoutingWorld } from './fixtures.js'

const PERIOD = '2026-09'
const ATTENDED_SECONDS = 8 * 3600

async function finalizeClientSheet(world: RoutingWorld): Promise<void> {
  const sheet = world.sheets[0]!
  const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
    signed_by: null, note: null, route: [world.final.id],
  })
  if (signed.status !== 200) throw new Error(`fixture sign failed: ${signed.status} ${signed.text}`)
  const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
    subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
  })
  if (approved.status !== 200) throw new Error(`fixture client approval failed: ${approved.status} ${approved.text}`)
}

async function attendanceSnapshot(recordId: string) {
  const { rows } = await ownerPool().query<{
    version: number
    payable_seconds: number
    day_classification_id: string | null
    input_hash: string | null
    actual_seconds: number | null
    basic_seconds: number | null
  }>(
    `SELECT ar.version, ar.payable_seconds, dc.id AS day_classification_id,
            dc.input_hash, dc.actual_seconds, dc.basic_seconds
       FROM attendance_record ar
       LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ar.id = $1`,
    [recordId],
  )
  const row = rows[0]
  if (!row) throw new Error(`missing attendance_record ${recordId}`)
  return row
}

async function addMutableDay(world: RoutingWorld, date: string) {
  return seedAttendanceRecordFixture({
    employmentContractId: world.contract.id,
    departmentId: world.org.openDepartmentId,
    entryDate: date,
    payableSeconds: 0,
    segmentSeconds: ATTENDED_SECONDS,
  })
}

function contractScope(world: RoutingWorld, actorId: string): ScopeContext {
  return {
    principal: {
      userAccountId: actorId,
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: world.org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: world.org.legalEntityId },
      { kind: 'client', ref: world.org.clientId },
      { kind: 'site', ref: world.org.siteId },
      { kind: 'department', ref: world.org.openDepartmentId },
    ],
    asOf: `${PERIOD}-01`,
  }
}

describe('client-final attendance system recomputes', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('drains a rule-activation batch, reprices a mutable day, and skips the final day', async () => {
    const world = await seedRoutingWorld(app, [`${PERIOD}-01`], { clientFinal: true })
    await withTransaction(async (tx) => {
      await tx.query("SELECT set_config('tajwal.payable_recompute', 'on', true)")
      await tx.query('UPDATE attendance_record SET payable_seconds = 0 WHERE id = $1', [world.records[0]!.id])
      await tx.query("SELECT set_config('tajwal.payable_recompute', 'off', true)")
    })
    await createClassificationRunner().run(
      { scope: 'person', ref: world.person.id, period: PERIOD },
      {
        actorId: 'pf-int-client-final-payable-fixture',
        actorRole: 'system',
        realm: 'staff',
        requestId: 'pf-int-client-final-payable-fixture',
        legalEntityId: world.org.legalEntityId,
      },
    )
    await finalizeClientSheet(world)
    const finalBefore = await attendanceSnapshot(world.records[0]!.id)
    const skippedPayable = await createPayableService().payable(world.records[0]!.id)
    expect(skippedPayable).toMatchObject({ client_final_skipped: true, payable_seconds: { seconds: 0 } })
    expect(await attendanceSnapshot(world.records[0]!.id)).toEqual(finalBefore)
    const mutable = await addMutableDay(world, `${PERIOD}-02`)
    const requestId = ulid()
    const sourceRef = `client-final-reprice-${requestId}`
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind, source_kinds,
          source_ref, source_refs)
       VALUES ($1, $2, 'department', $3, $4, 'rule_activation', ARRAY['rule_activation']::text[], $5, ARRAY[$5]::text[])`,
      [requestId, world.org.legalEntityId, world.org.openDepartmentId, PERIOD, sourceRef],
    )

    await drainClassificationRequests()

    expect(await attendanceSnapshot(world.records[0]!.id)).toEqual(finalBefore)
    const mutableAfter = await attendanceSnapshot(mutable.id)
    expect(mutableAfter.payable_seconds).toBe(ATTENDED_SECONDS)
    expect(mutableAfter.day_classification_id).toBeTruthy()
    const { rows: requestRuns } = await ownerPool().query<{ client_final_skipped: number }>(
      `SELECT crun.client_final_skipped
         FROM classification_request cr
         JOIN classification_run crun ON crun.id = cr.run_id
        WHERE cr.id = $1`,
      [requestId],
    )
    expect(requestRuns).toEqual([{ client_final_skipped: 1 }])
  })

  it('completes first-day rate correction refresh while preserving final attendance', async () => {
    const world = await seedRoutingWorld(app, [`${PERIOD}-01`], { clientFinal: true, n: 2 })
    await finalizeClientSheet(world)
    const finalBefore = await attendanceSnapshot(world.records[0]!.id)
    const mutable = await addMutableDay(world, `${PERIOD}-03`)
    const { rows: contractRows } = await ownerPool().query<{ effective_from: string }>(
      'SELECT effective_from::text AS effective_from FROM employment_contract WHERE id = $1',
      [world.contract.id],
    )
    const user = await seedUser({
      login: `pf-int-rate-refresh-${ulid()}`,
      roles: [{ code: 'hr', permissions: [...PERMISSIONS] }],
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    })

    const corrected = await createContractService().correctRateFromStart(
      world.contract.id,
      {
        effective_from: contractRows[0]!.effective_from,
        changes: { pay_rate: '21.0000' },
        reason: 'تصحيح الأجر الأصلي للعقد',
        correction_from_start: true,
      },
      contractScope(world, user.id),
    )

    expect(corrected.kind).toBe('correction')
    expect(await attendanceSnapshot(world.records[0]!.id)).toEqual(finalBefore)
    expect((await attendanceSnapshot(mutable.id)).day_classification_id).toBeTruthy()
    const { rows: runRows } = await ownerPool().query<{ client_final_skipped: number }>(
      `SELECT client_final_skipped FROM classification_run
        WHERE scope_kind = 'contract' AND scope_ref = $1 AND period = $2
        ORDER BY started_at DESC LIMIT 1`,
      [world.contract.id, PERIOD],
    )
    expect(runRows).toEqual([{ client_final_skipped: 1 }])
  })

  it('holds punches resolved by badge reprocessing for a final day and records a batch warning', async () => {
    const world = await seedRoutingWorld(app, [`${PERIOD}-04`], { clientFinal: true, n: 3 })
    await finalizeClientSheet(world)
    const recordId = world.records[0]!.id
    const finalBefore = await attendanceSnapshot(recordId)
    const mutable = await addMutableDay(world, `${PERIOD}-05`)
    const mutableBefore = await attendanceSnapshot(mutable.id)
    const serial = `PF-INT-${ulid()}`
    await ensureDeviceFixture(serial, { siteId: world.org.siteId })
    const batch = await seedImportBatchFixture({ siteId: world.org.siteId, windowStart: `${PERIOD}-04`, windowEnd: `${PERIOD}-05` })
    const badge = `PF-${ulid()}`
    await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: serial,
        rawBadge: badge,
        punchedAt: ammanInstant(`${PERIOD}-04`, '18:00'),
        punchState: 'check_in',
        resolutionStatus: 'quarantined',
        resolutionReason: 'unknown_badge',
        entryDateProvisional: `${PERIOD}-04`,
      },
      {
        deviceSerial: serial,
        rawBadge: badge,
        punchedAt: ammanInstant(`${PERIOD}-04`, '19:00'),
        punchState: 'check_out',
        resolutionStatus: 'quarantined',
        resolutionReason: 'unknown_badge',
        entryDateProvisional: `${PERIOD}-04`,
      },
      {
        deviceSerial: serial,
        rawBadge: badge,
        punchedAt: ammanInstant(`${PERIOD}-05`, '07:00'),
        punchState: 'check_in',
        resolutionStatus: 'quarantined',
        resolutionReason: 'unknown_badge',
        entryDateProvisional: `${PERIOD}-05`,
      },
      {
        deviceSerial: serial,
        rawBadge: badge,
        punchedAt: ammanInstant(`${PERIOD}-05`, '15:00'),
        punchState: 'check_out',
        resolutionStatus: 'quarantined',
        resolutionReason: 'unknown_badge',
        entryDateProvisional: `${PERIOD}-05`,
      },
    ], { deviceSiteId: world.org.siteId })
    await seedIdentifierFixture({
      personId: world.person.id,
      kind: 'client_badge',
      value: badge,
      scopeDeviceSerial: serial,
      validFrom: `${PERIOD}-01`,
    })

    const reprocessed = await reprocessBadge({
      value: badge,
      scope_device_serial: serial,
      scope_site_id: null,
      valid_from: `${PERIOD}-01`,
      valid_to: null,
    }, {
      actorId: world.preparer.userAccountId,
      actorRole: 'system',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: world.org.legalEntityId,
    } satisfies WriteContext)

    expect(reprocessed).toMatchObject({ punches_resolved: 4, batches_reprocessed: [batch.id], batches_pending: [] })
    await drainClassificationRequests()
    expect(await attendanceSnapshot(recordId)).toEqual(finalBefore)
    expect((await attendanceSnapshot(mutable.id)).payable_seconds).toBeGreaterThan(mutableBefore.payable_seconds)
    const { rows: heldPairs } = await ownerPool().query<{
      entry_date: string
      employment_contract_id: string | null
      attributed_records: number
    }>(
      `SELECT pp.entry_date::text AS entry_date, pp.employment_contract_id, count(ar.id)::int AS attributed_records
         FROM punch_pair pp
         LEFT JOIN attendance_record ar ON ar.punch_pair_id = pp.id
        WHERE pp.import_batch_id = $1
        GROUP BY pp.id ORDER BY pp.entry_date`,
      [batch.id],
    )
    expect(heldPairs).toHaveLength(2)
    expect(heldPairs.find((row) => row.entry_date === `${PERIOD}-04`)).toMatchObject({
      employment_contract_id: null,
      attributed_records: 0,
    })
    expect(heldPairs.find((row) => row.entry_date === `${PERIOD}-05`)).toMatchObject({
      employment_contract_id: world.contract.id,
      attributed_records: 0,
    })
    const { rows: batchRows } = await ownerPool().query<{ status: string; warnings: Array<{ code: string; detail: Record<string, unknown> }> }>(
      'SELECT status, warnings FROM import_batch WHERE id = $1', [batch.id],
    )
    expect(batchRows[0]?.status).toBe('completed_with_warnings')
    expect(batchRows[0]?.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'client_final_attendance_held',
        detail: expect.objectContaining({ daily_sheet_id: world.sheets[0]!.id, entry_date: `${PERIOD}-04` }),
      }),
    ]))
  })

  it('refuses T-6 repair before writing a pair on a client-final day', async () => {
    const entryDate = `${PERIOD}-09`
    const world = await seedRoutingWorld(app, [entryDate], { clientFinal: true, n: 7 })
    await finalizeClientSheet(world)
    const before = await attendanceSnapshot(world.records[0]!.id)
    const serial = `PF-INT-T6-${ulid()}`
    await ensureDeviceFixture(serial, { siteId: world.org.siteId })
    const batch = await seedImportBatchFixture({
      siteId: world.org.siteId,
      windowStart: entryDate,
      windowEnd: entryDate,
    })
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: serial,
        rawBadge: `PF-T6-${ulid()}`,
        punchedAt: ammanInstant(entryDate, '07:00'),
        punchState: 'check_in',
        resolutionStatus: 'resolved',
        resolutionReason: 'matched_identifier',
        personId: world.person.id,
        entryDateProvisional: entryDate,
        cleaningState: 'kept',
      },
      {
        deviceSerial: serial,
        rawBadge: `PF-T6-${ulid()}`,
        punchedAt: ammanInstant(entryDate, '15:00'),
        punchState: 'check_out',
        resolutionStatus: 'resolved',
        resolutionReason: 'matched_identifier',
        personId: world.person.id,
        entryDateProvisional: entryDate,
        cleaningState: 'kept',
      },
    ], { deviceSiteId: world.org.siteId })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: `PF_INT_T6_${ulid()}` })
    const { agent } = await app.asStaff()

    const response = await agent.post('/api/punches/pair').send({
      in_event_id: events[0]!.id,
      out_event_id: events[1]!.id,
      reason_code_id: reasonCodeId,
      note: null,
    })

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('DailySheetImmutable')
    expect(await attendanceSnapshot(world.records[0]!.id)).toEqual(before)
    const { rows: pairs } = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM punch_pair WHERE import_batch_id = $1', [batch.id],
    )
    expect(pairs).toEqual([{ count: 0 }])
  })

  it('holds an ordinary late upload for a final day while updating another open day in the same batch', async () => {
    const finalDate = `${PERIOD}-07`
    const mutableDate = `${PERIOD}-08`
    const world = await seedRoutingWorld(app, [finalDate], { clientFinal: true, n: 6 })
    await finalizeClientSheet(world)
    const finalRecordId = world.records[0]!.id
    const finalBefore = await attendanceSnapshot(finalRecordId)
    const mutable = await addMutableDay(world, mutableDate)
    const mutableBefore = await attendanceSnapshot(mutable.id)
    const serial = `PF-INT-IMPORT-${ulid()}`
    const device = await ensureDeviceFixture(serial, { siteId: world.org.siteId })
    const badge = `PF-IMPORT-${ulid()}`
    await seedIdentifierFixture({
      personId: world.person.id,
      kind: 'client_badge',
      value: badge,
      scopeDeviceSerial: serial,
      validFrom: `${PERIOD}-01`,
    })
    const file = buildCsvUploadFixture([
      { biotime_id: badge, date: finalDate, time: '07:00', punch_state: 'Check In', serial },
      { biotime_id: badge, date: finalDate, time: '15:00', punch_state: 'Check Out', serial },
      { biotime_id: badge, date: mutableDate, time: '07:00', punch_state: 'Check In', serial },
      { biotime_id: badge, date: mutableDate, time: '15:00', punch_state: 'Check Out', serial },
    ])

    const imported = await createImportService().upload(
      { source_kind: 'csv_upload', device_id: device.id },
      { bytes: file.buffer, contentType: 'text/csv', originalName: file.filename },
      {
        actorId: world.preparer.userAccountId,
        actorRole: 'system',
        realm: 'staff',
        requestId: ulid(),
        legalEntityId: world.org.legalEntityId,
      },
      world.org.legalEntityId,
    )

    expect(imported.result).toBe('accepted')
    expect(imported.batch.status).toBe('completed_with_warnings')
    await drainClassificationRequests()
    expect(await attendanceSnapshot(finalRecordId)).toEqual(finalBefore)
    const mutableAfter = await attendanceSnapshot(mutable.id)
    expect(mutableAfter.payable_seconds).toBeGreaterThan(mutableBefore.payable_seconds)
    expect(mutableAfter.day_classification_id).toBeTruthy()
    const { rows: batchRows } = await ownerPool().query<{ warnings: Array<{ code: string }> }>(
      'SELECT warnings FROM import_batch WHERE id = $1', [imported.batch.id],
    )
    expect(batchRows[0]?.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'client_final_attendance_held' }),
    ]))
  })

  it('1185 queues open and in-progress days but omits completed client-final days', async () => {
    const completed = await seedRoutingWorld(app, [`${PERIOD}-05`], { clientFinal: true, n: 4 })
    await finalizeClientSheet(completed)
    const inProgress = await seedRoutingWorld(app, [`${PERIOD}-06`], { n: 5 })
    // Seed a pre-refresh payable value before submission. The migration's queued re-price
    // then changes the fingerprint and must use changed_after_submit handling while this
    // internal approval is in flight.
    await withTransaction(async (tx) => {
      await tx.query("SELECT set_config('tajwal.payable_recompute', 'on', true)")
      await tx.query('UPDATE attendance_record SET payable_seconds = 1 WHERE id = $1', [inProgress.records[0]!.id])
      await tx.query("SELECT set_config('tajwal.payable_recompute', 'off', true)")
    })
    await createClassificationRunner().run(
      { scope: 'person', ref: inProgress.person.id, period: PERIOD },
      {
        actorId: 'pf-int-in-progress-fixture',
        actorRole: 'system',
        realm: 'staff',
        requestId: 'pf-int-in-progress-fixture',
        legalEntityId: inProgress.org.legalEntityId,
      },
    )
    const submitted = await inProgress.preparer.agent.post(`/api/daily-sheets/${inProgress.sheets[0]!.id}/sign`).send({
      signed_by: null, note: null, route: [inProgress.final.id],
    })
    expect(submitted.status, submitted.text).toBe(200)
    const finalBefore = await attendanceSnapshot(completed.records[0]!.id)
    const open = await seedRoutingWorld(app, [`${PERIOD}-07`], { n: 6 })

    const migration = readFileSync(new URL('../../../db/migrations/1185_od6_open_attendance_reprice.sql', import.meta.url), 'utf8')
    await ownerPool().query(migration)
    await drainClassificationRequests()

    const { rows } = await ownerPool().query<{ scope_ref: string }>(
      `SELECT scope_ref FROM classification_request
        WHERE source_ref = 'OD-6 no-rounding default' AND period = $1`,
      [PERIOD],
    )
    const queued = new Set(rows.map(({ scope_ref }) => scope_ref))
    expect(queued.has(completed.org.openDepartmentId)).toBe(false)
    expect(queued.has(inProgress.org.openDepartmentId)).toBe(true)
    expect(queued.has(open.org.openDepartmentId)).toBe(true)
    expect(await attendanceSnapshot(completed.records[0]!.id)).toEqual(finalBefore)
    expect((await attendanceSnapshot(inProgress.records[0]!.id)).payable_seconds).toBe(ATTENDED_SECONDS)
    const { rows: changedAfterSubmit } = await ownerPool().query<{ event_type: string; state: string }>(
      `SELECT ae.event_type, ai.state
         FROM approval_instance_event ae
         JOIN approval_instance ai ON ai.id = ae.instance_id
        WHERE ai.daily_sheet_id = $1 AND ae.event_type = 'changed_after_submit'`,
      [inProgress.sheets[0]!.id],
    )
    expect(changedAfterSubmit.length).toBeGreaterThan(0)
    expect(changedAfterSubmit.every(({ event_type, state }) => event_type === 'changed_after_submit' && state === 'at_station')).toBe(true)
  })
})
