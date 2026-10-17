import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  buildCsvUploadFixture,
  ensureDeviceFixture,
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
} from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { enqueueClassificationRequests } from '../../../src/operations/attendance/ingestion/classification-requests.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import { seedAccountingPeriodFixture, seedLeaveRequestFixture, seedLeaveTypesFixture } from '../../fixtures/p5/index.js'

/**
 * PD-542 — a real device import writes requests only after its stations have
 * committed, and the classification-side table consumer can finish them deterministically.
 * The upload, badge mapping and rerun all use HTTP so these assertions cover the production
 * call sites instead of a parallel test-only enqueue path.
 */

const PERIOD = '2026-08'
const ENTRY_DATE = '2026-08-05'
const SERIAL = 'CRQ-IMPORT-DEV-01'
const BADGE = 'CRQ-910'
const E4_CODES = ['identity.unresolved_badge.read', 'identity.unresolved_badge.map']

type ImportBody = { batch?: { id?: string } }
type RequestRow = {
  id: string
  scope_kind: string
  scope_ref: string
  period: string
  status: string
  source_kind: string
  source_ref: string | null
  attempts: number
  run_id: string | null
}

async function upload(agent: Agent, deviceId: string): Promise<string> {
  const file = buildCsvUploadFixture([
    { biotime_id: BADGE, date: ENTRY_DATE, time: '07:02', punch_state: 'Check In', serial: SERIAL },
    { biotime_id: BADGE, date: ENTRY_DATE, time: '15:05', punch_state: 'Check Out', serial: SERIAL },
  ])
  const response = await agent
    .post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', deviceId)
    .attach('file', file.buffer, file.filename)
  expect(response.status, response.text).toBe(201)
  const batchId = (response.body as ImportBody).batch?.id
  if (!batchId) throw new Error('upload returned no batch id')
  return batchId
}

async function seedWorld(options: { claimBadge: boolean }) {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: 1, nameAr: 'عامل طلب التصنيف' })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  if (options.claimBadge) {
    await seedIdentifierFixture({
      n: 1,
      personId: person.id,
      kind: 'biotime_id',
      value: BADGE,
      scopeSiteId: org.siteId,
      scopeDeviceSerial: null,
    })
  }
  const device = await ensureDeviceFixture(SERIAL, { siteId: org.siteId })
  await seedAttendanceRuleLayer()
  await ownerPool().query(`UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`)
  return { org, person, contract, device }
}

async function requestsForBatch(batchId: string): Promise<RequestRow[]> {
  const { rows } = await ownerPool().query<RequestRow>(
    `SELECT id, scope_kind, scope_ref, period, status, source_kind, source_ref, attempts, run_id
       FROM classification_request
      WHERE source_ref = $1 OR $1 = ANY(source_refs)
      ORDER BY requested_at, id`,
    [batchId],
  )
  return rows
}

describe('queued classification after attendance import', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('POST /imports queues one department-month request and the explicit drain classifies touched records', async () => {
    const world = await seedWorld({ claimBadge: true })
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id)

    const before = await requestsForBatch(batchId)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({
      scope_kind: 'department',
      scope_ref: world.org.openDepartmentId,
      period: PERIOD,
      status: 'pending',
      source_kind: 'import',
      source_ref: batchId,
      attempts: 0,
      run_id: null,
    })
    const pendingBatch = await agent.get(`/api/imports/${batchId}`)
    expect(pendingBatch.status, pendingBatch.text).toBe(200)
    expect(pendingBatch.body.classification).toMatchObject({ status: 'pending', counts: { pending: 1, running: 0 } })

    await drainClassificationRequests()

    const after = await requestsForBatch(batchId)
    expect(after[0]).toMatchObject({ status: 'complete', source_kind: 'import', source_ref: batchId })
    expect(after[0]?.run_id).toBeTruthy()
    const completedBatch = await agent.get(`/api/imports/${batchId}`)
    expect(completedBatch.status, completedBatch.text).toBe(200)
    expect(completedBatch.body.classification).toMatchObject({ status: 'complete', counts: { complete: 1, failed: 0 } })
    const { rows: records } = await ownerPool().query<{ id: string; legal_entity_id: string }>(
      `SELECT id, legal_entity_id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contract.id, ENTRY_DATE],
    )
    expect(records.length).toBeGreaterThan(0)
    const { rows: missingDays } = await ownerPool().query<{ id: string }>(
      `SELECT ar.id FROM attendance_record ar
        LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
       WHERE ar.id = ANY($1::text[]) AND dc.id IS NULL`,
      [records.map((row) => row.id)],
    )
    expect(missingDays).toEqual([])

    const { rows: run } = await ownerPool().query<{ trigger_kind: string }>(
      'SELECT trigger_kind FROM classification_run WHERE id = $1',
      [after[0]?.run_id],
    )
    expect(run[0]?.trigger_kind).toBe('import')

    // A later attempt for the same batch/scope supersedes an earlier failed attempt in the
    // T-5 summary, even though the old request remains in the audit history.
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'failed', finished_at = now(),
              last_error_code = 'error', last_error = 'historical attempt failed'
        WHERE id = $1`,
      [after[0]?.id],
    )
    const legalEntityId = records[0]?.legal_entity_id
    if (!legalEntityId) throw new Error('imported attendance record had no legal entity')
    await enqueueClassificationRequests(records.map((record) => record.id), {
      sourceKind: 'import_rerun',
      sourceRef: batchId,
      actorId: null,
      legalEntityId,
    })
    await drainClassificationRequests()
    const retriedBatch = await agent.get(`/api/imports/${batchId}`)
    expect(retriedBatch.status, retriedBatch.text).toBe(200)
    expect(retriedBatch.body.classification).toMatchObject({
      status: 'complete',
      counts: { pending: 0, running: 0, complete: 1, failed: 0 },
      first_error: null,
    })
  })

  it('late T-5 import after approved sick leave retains attendance and raises the measured T-7 conflict after durable classification drain', async () => {
    const world = await seedWorld({ claimBadge: true })
    const leaveTypes = await seedLeaveTypesFixture()
    const sickTypeId = leaveTypes.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const leave = await seedLeaveRequestFixture({
      personId: world.person.id,
      contractId: world.contract.id,
      leaveTypeId: sickTypeId,
      from: ENTRY_DATE,
      to: ENTRY_DATE,
      days: '1.00',
      status: 'approved',
    })
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id)

    const { rows: beforeDrain } = await ownerPool().query<{ id: string; entry_date: string; retained: boolean }>(
      `SELECT id, entry_date::text, NOT voided_by_reattribution AS retained FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contract.id, ENTRY_DATE],
    )
    expect(beforeDrain.length, 'the real T-5 importer must retain both imported attendance records').toBeGreaterThan(0)
    expect(beforeDrain.every((record) => record.retained)).toBe(true)
    expect(await requestsForBatch(batchId)).toMatchObject([{ status: 'pending', source_kind: 'import', source_ref: batchId }])

    const { rows: measuredBeforeClassification } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict'
          AND person_id = $1 AND subject_ref->>'entry_date' = $2
          AND status <> 'resolved'`,
      [world.person.id, ENTRY_DATE],
    )
    // The T-5 importer deliberately persists `payable_seconds = 0` until the durable
    // classification drain performs the pricing station, so this pre-drain evidence is not
    // yet payroll-effective attendance under the positive-payable predicate.
    expect(measuredBeforeClassification, 'pending T-5 attribution is not yet positive-payable attendance')
      .toHaveLength(0)

    await drainClassificationRequests()

    const { rows: classified } = await ownerPool().query<{ id: string; basic_seconds: string }>(
      `SELECT ar.id, dc.basic_seconds::text
         FROM attendance_record ar
         JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date AND NOT ar.voided_by_reattribution
        ORDER BY ar.id`,
      [world.contract.id, ENTRY_DATE],
    )
    expect(classified.length).toBeGreaterThan(0)
    expect(classified.some((record) => Number(record.basic_seconds) > 0), 'the import must classify to payroll basic hours').toBe(true)
    expect((await requestsForBatch(batchId))[0]?.status).toBe('complete')

    const { rows: conflicts } = await ownerPool().query<{
      id: string
      kind: string
      status: string
      blocks_close: boolean
      subject_ref: { person_id?: string; entry_date?: string }
      evidence: Record<string, unknown>
    }>(
      `SELECT id, kind, status, blocks_close, subject_ref, evidence
         FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict'
          AND person_id = $1 AND subject_ref->>'entry_date' = $2
          AND status <> 'resolved'`,
      [world.person.id, ENTRY_DATE],
    )
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({
      kind: 'sick_leave_attendance_conflict',
      status: 'open',
      blocks_close: true,
      subject_ref: { person_id: world.person.id, entry_date: ENTRY_DATE },
    })
    expect(conflicts[0]?.evidence['leave_request_ids']).toEqual([leave.id])
    expect(conflicts[0]?.evidence['attendance_record_ids']).toEqual(expect.arrayContaining(classified.map((record) => record.id)))
    expect(beforeDrain.map((record) => record.id).sort()).toEqual(classified.map((record) => record.id).sort())
  })

  it('badge mapping and import rerun enqueue with their own source kinds', async () => {
    const world = await seedWorld({ claimBadge: false })
    const leaveTypes = await seedLeaveTypesFixture()
    const sickTypeId = leaveTypes.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    await seedLeaveRequestFixture({
      personId: world.person.id, contractId: world.contract.id, leaveTypeId: sickTypeId,
      from: ENTRY_DATE, to: ENTRY_DATE, days: '1.00', status: 'approved',
    })
    const { agent: importer } = await app.asStaff()
    const batchId = await upload(importer, world.device.id)
    expect(await requestsForBatch(batchId), 'unresolved punches have no attendance records to classify').toEqual([])

    const { rows: sightings } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM unresolved_badge_sighting WHERE raw_badge = $1 AND device_serial = $2`,
      [BADGE, SERIAL],
    )
    const sightingId = sightings[0]?.id
    if (!sightingId) throw new Error('upload did not create the unresolved badge sighting')
    const { agent: mapper } = await app.asStaffWith(E4_CODES)
    const mapping = await mapper
      .post(`/api/identity/unresolved-badges/${sightingId}/map`)
      .send({ person_id: world.person.id, valid_from: ENTRY_DATE })
    expect([200, 201], mapping.text).toContain(mapping.status)

    const afterMapping = await requestsForBatch(batchId)
    expect(afterMapping).toHaveLength(1)
    expect(afterMapping[0]).toMatchObject({ source_kind: 'badge_reprocess', status: 'pending', source_ref: batchId })
    await drainClassificationRequests()
    expect((await requestsForBatch(batchId))[0]?.status).toBe('complete')

    const retained = await ownerPool().query<{ n: string; positive: boolean }>(
      `SELECT count(*)::text AS n, bool_or(payable_seconds > 0 AND NOT voided_by_reattribution) AS positive
         FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contract.id, ENTRY_DATE],
    )
    expect(Number(retained.rows[0]?.n)).toBeGreaterThan(0)
    expect(retained.rows[0]?.positive).toBe(true)
    const conflict = await ownerPool().query<{ kind: string; status: string }>(
      `SELECT kind, status FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = $2 AND status <> 'resolved'`,
      [world.person.id, ENTRY_DATE],
    )
    expect(conflict.rows).toEqual([{ kind: 'sick_leave_attendance_conflict', status: 'open' }])

    const rerun = await importer.post(`/api/imports/${batchId}/rerun`).send({ reason: 'تحقق من الاستيراد' })
    expect(rerun.status, rerun.text).toBe(200)
    const afterRerun = await requestsForBatch(batchId)
    expect(afterRerun).toHaveLength(2)
    expect(afterRerun[1]).toMatchObject({ source_kind: 'import_rerun', status: 'pending', source_ref: batchId })
  })

  it.each(['proposed', 'closed'] as const)('keeps late T-5 evidence only for an approved sick day in a %s month', async (periodStatus) => {
    const world = await seedWorld({ claimBadge: true })
    const period = await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId, yearMonth: PERIOD, status: periodStatus,
    })
    const leaveTypes = await seedLeaveTypesFixture()
    const sickTypeId = leaveTypes.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    await seedLeaveRequestFixture({
      personId: world.person.id, contractId: world.contract.id, leaveTypeId: sickTypeId,
      from: ENTRY_DATE, to: ENTRY_DATE, days: '1.00', status: 'approved',
    })
    const { agent } = await app.asStaff()
    const batchId = await upload(agent, world.device.id)
    await drainClassificationRequests()

    const evidence = await ownerPool().query<{ punch_count: string; attendance_count: string }>(
      `SELECT
          (SELECT count(*)::text FROM punch_event pe WHERE pe.import_batch_id = $1) AS punch_count,
          (SELECT count(*)::text FROM attendance_record ar
            WHERE ar.employment_contract_id = $2 AND ar.entry_date = $3::date) AS attendance_count`,
      [batchId, world.contract.id, ENTRY_DATE],
    )
    expect(Number(evidence.rows[0]?.punch_count), 'captured punch evidence remains auditable').toBeGreaterThan(0)
    expect(evidence.rows[0]?.attendance_count, 'protected periods do not materialise payroll attendance').toBe('0')
    const conflict = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item WHERE kind = 'sick_leave_attendance_conflict'
        AND person_id = $1 AND subject_ref->>'entry_date' = $2 AND status <> 'resolved'`,
      [world.person.id, ENTRY_DATE],
    )
    expect(conflict.rows, 'evidence-only dates are not payroll-effective conflicts').toHaveLength(0)
    const periodAfter = await ownerPool().query<{ status: string }>(
      'SELECT status FROM accounting_period WHERE id = $1', [period.id],
    )
    expect(periodAfter.rows[0]?.status).toBe(periodStatus)
  })

  it('coalesces pending imports by department-month and sends null-department records to contract scope', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل نطاق التصنيف' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const first = await seedAttendanceRecordFixture({ employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: '2026-08-10' })
    const second = await seedAttendanceRecordFixture({ employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: '2026-08-11' })
    const noDepartment = await seedAttendanceRecordFixture({ employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: '2026-08-12' })
    await ownerPool().query('UPDATE attendance_record SET department_id = NULL WHERE id = $1', [noDepartment.id])
    const { rows: entityRows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM attendance_record WHERE id = $1',
      [first.id],
    )
    const legalEntityId = entityRows[0]?.legal_entity_id
    if (!legalEntityId) throw new Error('attendance fixture had no legal entity')

    await enqueueClassificationRequests([first.id], {
      sourceKind: 'import', sourceRef: 'BATCH-COALESCE-1', actorId: null, legalEntityId,
    })
    await enqueueClassificationRequests([second.id], {
      sourceKind: 'import_rerun', sourceRef: 'BATCH-COALESCE-2', actorId: null, legalEntityId,
    })
    await enqueueClassificationRequests([noDepartment.id], {
      sourceKind: 'badge_reprocess', sourceRef: 'BATCH-CONTRACT-1', actorId: null, legalEntityId,
    })

    const { rows: requests } = await ownerPool().query<RequestRow & { source_refs: string[] }>(
      `SELECT id, scope_kind, scope_ref, period, status, source_kind, source_ref, source_refs,
              attempts, run_id
         FROM classification_request ORDER BY scope_kind, scope_ref`,
    )
    expect(requests).toHaveLength(2)
    expect(requests.find((row) => row.scope_kind === 'department')).toMatchObject({
      scope_ref: org.openDepartmentId,
      period: PERIOD,
      status: 'pending',
      source_kind: 'import',
      source_ref: 'BATCH-COALESCE-1',
      source_refs: ['BATCH-COALESCE-1', 'BATCH-COALESCE-2'],
    })
    expect(requests.find((row) => row.scope_kind === 'contract')).toMatchObject({
      scope_ref: contract.id,
      period: PERIOD,
      source_kind: 'badge_reprocess',
      source_ref: 'BATCH-CONTRACT-1',
    })
  })
})
