import type { ManualPairResult } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type SecondLegalEntity, type TestApp } from '../../support/app.js'

const DAY = '2026-09-25'
const PERIOD = DAY.slice(0, 7)

type PunchSeed = { state: 'check_in' | 'check_out'; time: string; day?: string }
type RepairWorld = Awaited<ReturnType<typeof seedRepairWorld>>
type AmbiguousRepairWorld = RepairWorld & {
  secondOrg: Awaited<ReturnType<typeof seedOrgFixture>>
  secondContract: Awaited<ReturnType<typeof seedContractFixture>>
}

let fixtureN = 9610

async function seedRepairWorld(punches: readonly PunchSeed[]) {
  const n = fixtureN++
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = DATE '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n, nameAr: `إصلاح بصمة ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [], siteId: org.siteId })
  const batch = await seedImportBatchFixture({ siteId: org.siteId })
  const { events } = await seedPunchEventsFixture(
    batch.id,
    punches.map(({ state, time, day }) => ({
      deviceSerial: `T6-REPAIR-DEV-${n}`,
      rawBadge: `T6-REPAIR-BADGE-${n}`,
      punchedAt: ammanInstant(day ?? DAY, time),
      punchState: state,
      entryDateProvisional: day ?? DAY,
      cleaningState: 'kept' as const,
      personId: person.id,
      resolutionStatus: 'resolved' as const,
      resolutionReason: 'matched_identifier' as const,
    })),
    { deviceSiteId: org.siteId },
  )
  return { org, person, contract, batch, punches: events }
}

async function seedAmbiguousRepairWorld(punches: readonly PunchSeed[]): Promise<AmbiguousRepairWorld> {
  const n = fixtureN++
  await seedRoles()
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = DATE '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  const org = await seedOrgFixture({ n })
  const secondOrg = await seedOrgFixture({ n: fixtureN++ })
  const person = await seedPersonFixture({ n, nameAr: `إصلاح ملتبس ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  const secondContract = await seedContractFixture({
    n: fixtureN++,
    personId: person.id,
    siteId: secondOrg.siteId,
    departmentId: secondOrg.openDepartmentId,
  })
  const batch = await seedImportBatchFixture({ siteId: org.siteId })
  const { events } = await seedPunchEventsFixture(
    batch.id,
    punches.map(({ state, time }) => ({
      deviceSerial: `T6-AMBIG-DEV-${n}`,
      rawBadge: `T6-AMBIG-BADGE-${n}`,
      punchedAt: ammanInstant(DAY, time),
      punchState: state,
      entryDateProvisional: DAY,
      cleaningState: 'kept' as const,
      personId: person.id,
      resolutionStatus: 'resolved' as const,
      resolutionReason: 'matched_identifier' as const,
    })),
    { deviceSiteId: org.siteId },
  )
  // No work code is attached to the events and neither contract has a roster assignment,
  // so attribution must preserve both as candidates.
  return { org, secondOrg, person, contract, secondContract, batch, punches: events }
}

async function reason(code: string, requiresNote = false): Promise<string> {
  return seedReasonCode({ domain: 'attendance_correction', code, requiresNote })
}

async function noRepairWrites(world: RepairWorld, actorId?: string, existingRecords = 0): Promise<void> {
  const checks = await ownerPool().query<{
    pairs: string
    actions: string
    records: string
    audits: string
    queue_items: string
  }>(
    `SELECT
       (SELECT count(*) FROM punch_pair WHERE import_batch_id = $1)::text AS pairs,
       (SELECT count(*) FROM cleaning_action WHERE import_batch_id = $1 AND rule IN ('manual_pair','manual_completion'))::text AS actions,
       (SELECT count(*) FROM attendance_record WHERE person_id = $2 AND entry_date = $3::date)::text AS records,
       (SELECT count(*) FROM audit_event WHERE entity_type = 'punch_pair' AND ($4::text IS NULL OR actor_id = $4))::text AS audits,
       (SELECT count(*) FROM review_queue_item WHERE person_id = $2)::text AS queue_items`,
    [world.batch.id, world.person.id, DAY, actorId ?? null],
  )
  expect(checks.rows[0]).toEqual({ pairs: '0', actions: '0', records: String(existingRecords), audits: '0', queue_items: '0' })
}

async function postRepair(
  app: TestApp,
  body: Record<string, unknown>,
  agent?: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
) {
  const actor = agent ?? (await app.asStaff()).agent
  return actor.post('/api/punches/pair').send(body)
}

describe('T-6 manual punch repair', () => {
  let app: TestApp
  let second: SecondLegalEntity | null = null

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app.close()
  })

  it('completes a missing OUT from a typed time and updates attribution, classification, queue, and audit in one request', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]
    if (!inPunch) throw new Error('the repair fixture must have one IN punch')
    const reasonCode = `T6_TYPED_OUT_${fixtureN}`
    const reasonCodeId = await reason(reasonCode)
    const reviewItem = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: inPunch.id },
      personId: world.person.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      importBatchId: world.batch.id,
      period: PERIOD,
    })
    const { agent, userAccountId } = await app.asStaff()

    const response = await postRepair(app, {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
      note: null,
    }, agent)

    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair).toMatchObject({
      pairing_method: 'manual_completion',
      in_event_id: inPunch.id,
      out_event_id: null,
      reason_code: reasonCode,
      created_by: userAccountId,
    })
    expect(result.pair.created_by_name_ar).toBeTruthy()
    expect(result.cleaning_action).toMatchObject({ rule: 'manual_completion', action: 'paired', actor_id: userAccountId })
    expect(result.attribution.outcome).toBe('attributed')
    expect(result.record?.source_flag).toBe('مصلح')
    expect(result.resolved_review_item_ids).toContain(reviewItem.id)

    const { rows: rawRows } = await ownerPool().query<{ id: string; cleaning_state: string; punched_at: Date }>(
      'SELECT id, cleaning_state, punched_at FROM punch_event WHERE id = $1', [inPunch.id],
    )
    expect(rawRows[0]).toMatchObject({ id: inPunch.id, cleaning_state: 'kept' })
    expect(rawRows[0]?.punched_at.toISOString()).toBe(new Date(inPunch.punchedAt).toISOString())

    const { rows: records } = await ownerPool().query<{ id: string; source_flag: string; device_seconds: number }>(
      `SELECT id, source_flag, device_seconds FROM attendance_record
        WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
      [world.person.id, world.contract.id, DAY],
    )
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ source_flag: 'مصلح', device_seconds: 8 * 3600 })
    const { rows: classifications } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1', [records[0]?.id],
    )
    expect(Number(classifications[0]?.n ?? 0)).toBe(1)

    const { rows: queueRows } = await ownerPool().query<{ status: string; resolution_ref: { punch_pair_id?: string } }>(
      'SELECT status, resolution_ref FROM review_queue_item WHERE id = $1', [reviewItem.id],
    )
    expect(queueRows[0]?.status).toBe('resolved')
    expect(queueRows[0]?.resolution_ref?.punch_pair_id).toBe(result.pair.id)
    const { rows: queueAudits } = await ownerPool().query<{
      actor_id: string | null
      action: string
      before_status: string | null
      after_status: string | null
      after_resolved_by: string | null
      after_resolution_ref: { punch_pair_id?: string } | null
    }>(
      `SELECT actor_id, action, before->>'status' AS before_status,
              after->>'status' AS after_status, after->>'resolved_by' AS after_resolved_by,
              after->'resolution_ref' AS after_resolution_ref
         FROM audit_event
        WHERE entity_type = 'review_queue_item' AND entity_id = $1 AND action = 'update'`,
      [reviewItem.id],
    )
    expect(queueAudits).toEqual([{
      actor_id: 'system',
      action: 'update',
      before_status: 'open',
      after_status: 'resolved',
      after_resolved_by: 'system',
      after_resolution_ref: { punch_pair_id: result.pair.id },
    }])

    const { rows: auditRows } = await ownerPool().query<{
      actor_id: string; reason_code_id: string; before: unknown; after: Record<string, unknown>
    }>(
      `SELECT actor_id, reason_code_id, before, after FROM audit_event
        WHERE entity_type = 'punch_pair' AND entity_id = $1`, [result.pair.id],
    )
    expect(auditRows).toHaveLength(1)
    expect(auditRows[0]).toMatchObject({
      actor_id: userAccountId,
      reason_code_id: reasonCodeId,
      before: null,
      after: {
        typed_side: 'out',
        typed_at: ammanInstant(DAY, '15:00'),
        in_event_id: inPunch.id,
        out_event_id: null,
        attribution_outcome: 'attributed',
        attendance_record_id: records[0]?.id,
      },
    })

    const read = await agent.get(`/api/punches?person=${world.person.id}&date=${DAY}&include_cleaned=true`)
    expect(read.status, read.text).toBe(200)
    expect(read.body.pairs[0]).toMatchObject({ reason_code: reasonCode, created_by_name_ar: expect.any(String) })
  })

  it('completes a missing IN from a typed time and resolves an orphan_out item', async () => {
    const world = await seedRepairWorld([{ state: 'check_out', time: '15:00' }])
    const outPunch = world.punches[0]
    if (!outPunch) throw new Error('the repair fixture must have one OUT punch')
    const reasonCode = `T6_TYPED_IN_${fixtureN}`
    const reasonCodeId = await reason(reasonCode)
    const reviewItem = await seedReviewQueueItemFixture({
      kind: 'orphan_out', subjectRef: { punch_event_id: outPunch.id }, personId: world.person.id,
      siteId: world.org.siteId, departmentId: world.org.openDepartmentId, importBatchId: world.batch.id,
      period: PERIOD,
    })
    const response = await postRepair(app, {
      out_event_id: outPunch.id, in_at: ammanInstant(DAY, '07:00'), reason_code_id: reasonCodeId,
    })
    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair).toMatchObject({ pairing_method: 'manual_completion', in_event_id: null, out_event_id: outPunch.id })
    expect(result.record?.source_flag).toBe('مصلح')
    expect(result.resolved_review_item_ids).toContain(reviewItem.id)
    const { rows } = await ownerPool().query<{ status: string; resolution_ref: { punch_pair_id?: string } }>(
      'SELECT status, resolution_ref FROM review_queue_item WHERE id = $1', [reviewItem.id],
    )
    expect(rows[0]).toMatchObject({ status: 'resolved', resolution_ref: { punch_pair_id: result.pair.id } })
  })

  it('pairs two real device punches and updates the record and classification immediately', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }, { state: 'check_out', time: '15:00' }])
    const [inPunch, outPunch] = world.punches
    if (!inPunch || !outPunch) throw new Error('the repair fixture must have IN and OUT punches')
    const reasonCodeId = await reason(`T6_TWO_DEVICE_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: inPunch.id, out_event_id: outPunch.id, reason_code_id: reasonCodeId,
    })
    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair.pairing_method).toBe('manual_pair')
    expect(result.record?.source_flag).toBe('مصلح')
    const { rows } = await ownerPool().query<{ id: string; device_seconds: number }>(
      `SELECT ar.id, ar.device_seconds FROM attendance_record ar
        WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date`,
      [world.person.id, world.contract.id, DAY],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.device_seconds).toBe(8 * 3600)
    const classified = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1', [rows[0]?.id],
    )
    expect(Number(classified.rows[0]?.n)).toBe(1)
  })

  it('pairs an overnight IN with the next-day real OUT on the IN day and rejects a reversed real pair', async () => {
    const world = await seedRepairWorld([
      { state: 'check_in', time: '17:40' },
      { state: 'check_out', time: '06:36', day: '2026-09-26' },
      { state: 'check_out', time: '16:00' },
    ])
    const [inPunch, overnightOut, reversedOut] = world.punches
    if (!inPunch || !overnightOut || !reversedOut) throw new Error('overnight fixture incomplete')
    const reasonCodeId = await reason(`T6_OVERNIGHT_${fixtureN}`)
    const reversed = await postRepair(app, { in_event_id: inPunch.id, out_event_id: reversedOut.id, reason_code_id: reasonCodeId })
    expect(reversed.status, reversed.text).toBe(422)
    const response = await postRepair(app, { in_event_id: inPunch.id, out_event_id: overnightOut.id, reason_code_id: reasonCodeId })
    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair).toMatchObject({ entry_date: DAY, in_event_id: inPunch.id, out_event_id: overnightOut.id, crosses_midnight: true })
    expect(result.record?.device_seconds).toBe(46_560)
    const { rows } = await ownerPool().query<{ device_seconds: number }>(
      `SELECT device_seconds FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date`, [world.person.id, DAY],
    )
    expect(rows).toEqual([{ device_seconds: 46_560 }])
  })

  it('promotes a split-shift machine record to مصلح and keeps the summed duration', async () => {
    const world = await seedRepairWorld([
      { state: 'check_in', time: '07:00' }, { state: 'check_out', time: '11:00' },
      { state: 'check_in', time: '12:00' }, { state: 'check_out', time: '16:00' },
    ])
    const [machineIn, machineOut, manualIn, manualOut] = world.punches
    if (!machineIn || !machineOut || !manualIn || !manualOut) throw new Error('split shift needs four punches')
    const machinePair = await seedPunchPairFixture({
      inEventId: machineIn.id, inEventPunchedAt: machineIn.punchedAt,
      outEventId: machineOut.id, outEventPunchedAt: machineOut.punchedAt,
      inAt: ammanInstant(DAY, '07:00'), outAt: ammanInstant(DAY, '11:00'), entryDate: DAY,
      personId: world.person.id, importBatchId: world.batch.id, pairingMethod: 'state_machine',
    })
    const { createAttributionService } = await import('../../../src/operations/attendance/records.factories.js')
    const initialAttribution = await createAttributionService().attribute(machinePair.id)
    expect(initialAttribution.outcome).toBe('attributed')
    const reasonCodeId = await reason(`T6_SPLIT_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: manualIn.id, out_event_id: manualOut.id, reason_code_id: reasonCodeId,
    })
    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.record?.source_flag).toBe('مصلح')
    expect(result.record?.device_seconds).toBe(8 * 3600)
    const persisted = await ownerPool().query<{ source_flag: string; device_seconds: number }>(
      `SELECT source_flag, device_seconds FROM attendance_record
        WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
      [world.person.id, world.contract.id, DAY],
    )
    expect(persisted.rows[0]).toEqual({ source_flag: 'مصلح', device_seconds: 8 * 3600 })
  })

  it('refuses an existing يدوي record with 409 and writes nothing else', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    await seedAttendanceRecordFixture({
      employmentContractId: world.contract.id, departmentId: world.contract.departmentId!, entryDate: DAY,
      sourceFlag: 'يدوي',
    })
    const reasonCodeId = await reason(`T6_MANUAL_EXISTS_${fixtureN}`)
    const { agent, userAccountId } = await app.asStaff()
    const response = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('ManualRecordExists')
    const { rows } = await ownerPool().query<{ source_flag: string }>(
      `SELECT source_flag FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date`,
      [world.person.id, DAY],
    )
    expect(rows).toEqual([{ source_flag: 'يدوي' }])
    await noRepairWrites(world, userAccountId, 1)
  })

  it('refuses a closed month before creating a pair, cleaning action, record, or audit event', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const reasonCodeId = await reason(`T6_CLOSED_${fixtureN}`)
    await seedAccountingPeriodFixture({ departmentId: world.contract.departmentId!, yearMonth: PERIOD, status: 'closed' })
    const { agent, userAccountId } = await app.asStaff()
    const response = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodClosed')
    await noRepairWrites(world, userAccountId)
  })

  it('refuses a proposed month before any repair write; the same manual pair succeeds after withdrawClose', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const reasonCodeId = await reason(`T6_PROPOSED_${fixtureN}`)
    const period = await seedAccountingPeriodFixture({
      departmentId: world.contract.departmentId!, yearMonth: PERIOD, status: 'proposed',
    })
    const { agent, userAccountId } = await app.asStaff()
    const input = {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
    }
    const response = await postRepair(app, input, agent)
    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodProposed')
    await noRepairWrites(world, userAccountId)

    const withdrawn = await agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', `t6-proposed-withdraw-${fixtureN}`)
      .send({ note: 'سحب اقتراح الإقفال لإصلاح البصمة' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const retried = await postRepair(app, input, agent)
    expect(retried.status, retried.text).toBe(200)
  })

  it('requires at least one effective contract before an ambiguous repair and writes nothing otherwise', async () => {
    const world = await seedAmbiguousRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    await ownerPool().query(
      'UPDATE employment_contract SET effective_to = $2::date WHERE person_id = $1',
      [world.person.id, DAY],
    )
    const reasonCodeId = await reason(`T6_NO_CONTRACT_${fixtureN}`)
    const { agent, userAccountId } = await app.asStaff()
    const response = await postRepair(app, {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
    }, agent)

    expect(response.status, response.text).toBe(422)
    expect(response.body.details.fields).toContainEqual(expect.objectContaining({ code: 'no_effective_contract' }))
    await noRepairWrites(world, userAccountId)
  })

  it('refuses an ambiguous repair when a site-scoped supervisor is outside both candidate sites', async () => {
    const world = await seedAmbiguousRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const otherOrg = await seedOrgFixture({ n: fixtureN++ })
    const { id: userAccountId } = await seedUser({
      id: `T6AMBIGSCOPE${fixtureN}`,
      login: `t6-ambiguous-scope-${fixtureN}`,
      roles: [{ code: 'p0_t10_full_access', permissions: [...PERMISSIONS] }],
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'site', ref: otherOrg.siteId },
      ],
    })
    const agent = await app.as(userAccountId)
    const reasonCodeId = await reason(`T6_AMBIG_SCOPE_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
    }, agent)

    expect(response.status, response.text).toBe(404)
    await noRepairWrites(world, userAccountId)
  })

  it('refuses an ambiguous repair when any candidate department month is closed', async () => {
    const world = await seedAmbiguousRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    await seedAccountingPeriodFixture({
      departmentId: world.secondContract.departmentId!,
      yearMonth: PERIOD,
      status: 'closed',
    })
    const reasonCodeId = await reason(`T6_AMBIG_CLOSED_${fixtureN}`)
    const { agent, userAccountId } = await app.asStaff()
    const response = await postRepair(app, {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
    }, agent)

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodClosed')
    await noRepairWrites(world, userAccountId)
  })

  it('writes an ambiguous pair and raises the attribution item when the caller can write either candidate', async () => {
    const world = await seedAmbiguousRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const reasonCodeId = await reason(`T6_AMBIG_HAPPY_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: inPunch.id,
      out_at: ammanInstant(DAY, '15:00'),
      reason_code_id: reasonCodeId,
    })

    expect(response.status, response.text).toBe(200)
    const result = response.body as ManualPairResult
    expect(result.pair).toMatchObject({
      pairing_method: 'manual_completion',
      in_event_id: inPunch.id,
      out_event_id: null,
    })
    expect(result.attribution).toEqual({ outcome: 'ambiguous', record_id: null })
    const { rows } = await ownerPool().query<{
      kind: string
      status: string
      subject_ref: { person_id: string; entry_date: string }
      evidence: { candidate_contract_ids: string[] }
    }>(
      `SELECT kind, status, subject_ref, evidence FROM review_queue_item
        WHERE kind = 'attribution_ambiguous' AND person_id = $1`,
      [world.person.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'attribution_ambiguous',
      status: 'open',
      subject_ref: { person_id: world.person.id, entry_date: DAY },
    })
    expect(rows[0]?.evidence.candidate_contract_ids.toSorted()).toEqual(
      [world.contract.id, world.secondContract.id].toSorted(),
    )
  })

  it('returns 404 without writes for a site-scoped supervisor outside the contract site', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const otherOrg = await seedOrgFixture({ n: fixtureN++ })
    const { id: userAccountId } = await seedUser({
      id: `T6SCOPE${fixtureN}`,
      login: `t6-site-scope-${fixtureN}`,
      roles: [{ code: 'p0_t10_full_access', permissions: [...PERMISSIONS] }],
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'site', ref: otherOrg.siteId },
      ],
    })
    const agent = await app.as(userAccountId)
    const reasonCodeId = await reason(`T6_SCOPE_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(response.status, response.text).toBe(404)
    await noRepairWrites(world, userAccountId)
  })

  it('returns 404 without writes for a second-entity caller naming the first entity punch', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    second = await seedSecondLegalEntity()
    const { agent, userAccountId } = await app.asStaffOf(second.id)
    const reasonCodeId = await reason(`T6_OTHER_ENTITY_${fixtureN}`)
    const response = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(response.status, response.text).toBe(404)
    await noRepairWrites(world, userAccountId)
    await second.cleanup()
    second = null
  })

  it('rejects a typed side over max span and an OUT earlier than IN', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '04:00' }])
    const inPunch = world.punches[0]!
    const reasonCodeId = await reason(`T6_BAD_SPAN_${fixtureN}`)
    const { agent, userAccountId } = await app.asStaff()
    const tooLong = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant('2026-09-26', '02:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(tooLong.status, tooLong.text).toBe(422)
    const backwards = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '03:00'), reason_code_id: reasonCodeId,
    }, agent)
    expect(backwards.status, backwards.text).toBe(422)
    await noRepairWrites(world, userAccountId)
  })

  it('requires a live attendance_correction reason and a note when that reason demands one', async () => {
    const world = await seedRepairWorld([{ state: 'check_in', time: '07:00' }])
    const inPunch = world.punches[0]!
    const liveReason = await reason(`T6_REASON_LIVE_${fixtureN}`)
    const retiredReason = await reason(`T6_REASON_RETIRED_${fixtureN}`)
    const noteReason = await reason(`T6_REASON_NOTE_${fixtureN}`, true)
    await ownerPool().query('UPDATE reason_code SET retired_at = now() WHERE id = $1', [retiredReason])
    const { agent, userAccountId } = await app.asStaff()
    const missing = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'),
    }, agent)
    expect(missing.status, missing.text).toBe(422)
    const retired = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: retiredReason,
    }, agent)
    expect(retired.status, retired.text).toBe(422)
    const noteRequired = await postRepair(app, {
      in_event_id: inPunch.id, out_at: ammanInstant(DAY, '15:00'), reason_code_id: noteReason,
    }, agent)
    expect(noteRequired.status, noteRequired.text).toBe(422)
    expect(liveReason).not.toBe(retiredReason)
    await noRepairWrites(world, userAccountId)
  })
})
