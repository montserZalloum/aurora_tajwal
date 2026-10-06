import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import { ulid } from 'ulid'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedIdentifierFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { buildCsvUploadFixture, ensureDeviceFixture, seedAttendanceAdjustmentFixture } from '../../fixtures/p3/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import type { Agent } from 'supertest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { createPayableService } from '../../../src/operations/attendance/records.factories.js'
import {
  attendanceSheetChangeHooks,
  publishAttendanceSheetChange,
  withAttendanceSheetChangeBatch,
  type AttendanceSheetChangeEvent,
} from '../../../src/operations/attendance/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { closeBlockers } from '../../../src/money/payroll/close/periods.service.js'
import { readAttendanceDayApprovalPredicate } from '../../../src/kernel/approval/index.js'
import { reconcileLiveApprovalSheets } from '../../../src/surfaces/workflow/sheet-recheck.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

const SHEET_DATE = '2026-09-01'

async function sign(world: Awaited<ReturnType<typeof seedRoutingWorld>>, route = [world.final.id]) {
  const sheet = world.sheets[0]!
  const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
    signed_by: null,
    note: null,
    route,
  })
  expect(response.status, response.text).toBe(200)
  return sheet
}

async function reasonCode() {
  return seedReasonCode({ domain: 'attendance_correction', code: 'P4_APPROVAL_CHANGE' })
}

async function resetReconciliationCursor() {
  await ownerPool().query(
    `INSERT INTO approval_reconciliation_checkpoint (id)
     VALUES ('attendance_sheet_instances')
     ON CONFLICT (id) DO UPDATE
       SET last_sheet_date = NULL, last_department_id = NULL, last_instance_id = NULL, updated_at = now()`,
  )
}

/**
 * The post-submit edit every test in this file makes: «8 h were credited, N seconds are
 * payable». PD-673 R4/R8 retired the hours-only `to_seconds` arm of `PUT /attendance/{id}` and
 * moved a payable target to `POST /attendance/{id}/adjustments`, which still takes one — and
 * the surviving kind for a CUT is `approved_reduction` (`correction` is retired, and a raise
 * would be a `discretion` carrying BR-16's ceiling). R8 measures the base ABOVE THE DAY'S
 * EFFECTIVE SEGMENT SECONDS, so the world fixture must seed `segmentSeconds: 28_800`: every
 * target here is below 28 800 s, and against the legacy totals-only day (base 0) each one
 * would be refused as a reduction that reduces nothing. `note` is optional for this kind but
 * supplied, because R8's reduction is «a reduction somebody approved» and the reason is the
 * part a reader needs later.
 */
async function adjust(
  agent: Agent,
  recordId: string,
  reasonCodeId: string,
  toSeconds = 25_200,
) {
  const { rows } = await ownerPool().query<{ version: number }>(
    'SELECT version FROM attendance_record WHERE id = $1',
    [recordId],
  )
  return agent.post(`/api/attendance/${recordId}/adjustments`).send({
    kind: 'approved_reduction',
    to_seconds: { seconds: toSeconds },
    reason_code_id: reasonCodeId,
    note: 'خصم متفق عليه',
    override_id: null,
    expected_version: rows[0]!.version,
  })
}

async function approve(world: Awaited<ReturnType<typeof seedRoutingWorld>>, sheetId: string) {
  const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
    subject_kind: 'daily_sheet',
    subject_ref: sheetId,
    decision: 'approve',
    route: [],
  })
  expect(response.status, response.text).toBe(200)
  return response
}

async function reject(
  world: Awaited<ReturnType<typeof seedRoutingWorld>>,
  stationId: string,
  sheetId: string,
  reasonCodeId: string,
) {
  const response = await world.approver.agent.post(`/api/approvals/daily_sheet/${sheetId}/reject`).send({
    station_id: stationId,
    reason_code_id: reasonCodeId,
    note: null,
  })
  expect(response.status, response.text).toBe(200)
  return response
}

async function addLatePunchRecord(
  world: Awaited<ReturnType<typeof seedRoutingWorld>>,
  n: number,
  app: TestApp,
) {
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: world.org.siteId,
    departmentId: world.org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-09', hours: 8, restWeekdays: [] })
  const serial = `P4-IMPORT-${n}`
  const badge = `P4BADGE${n}`
  const device = await ensureDeviceFixture(serial, { siteId: world.org.siteId })
  await seedIdentifierFixture({
    n,
    personId: person.id,
    kind: 'biotime_id',
    value: badge,
    scopeSiteId: world.org.siteId,
    scopeDeviceSerial: serial,
  })
  const file = buildCsvUploadFixture([
    { biotime_id: badge, date: SHEET_DATE, time: '12:00', punch_state: 'Check In', serial },
    { biotime_id: badge, date: SHEET_DATE, time: '13:00', punch_state: 'Check Out', serial },
  ])
  const { agent } = await app.asStaff()
  const imported = await agent.post('/api/imports')
    .field('source_kind', 'csv_upload')
    .field('device_id', device.id)
    .attach('file', file.buffer, file.filename)
  expect(imported.status, imported.text).toBe(201)
  expect(imported.body.result).toBe('accepted')
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
    [contract.id, SHEET_DATE],
  )
  expect(rows).toHaveLength(1)
  return { person, recordId: rows[0]!.id }
}

async function changeRows(sheetId: string) {
  const { rows } = await ownerPool().query<{
    event_type: string
    actor_id: string | null
    source: string
    reason_code_id: string | null
    details: Record<string, any>
  }>(
    `SELECT event_type, actor_id, source, reason_code_id, details
       FROM approval_instance_event
      WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1 AND state <> 'superseded')
      ORDER BY created_at, id`,
    [sheetId],
  )
  return rows
}

describe('X · attendance approval sheet change handling', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  beforeEach(resetReconciliationCursor)
  afterAll(async () => { await app?.close() })

  it('coalesces a multi-sheet transaction into one unlocked live-instance lookup', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    const events: AttendanceSheetChangeEvent[] = []
    const observerName = `p4_sheet_batch_observer_${ulid()}`
    const previousObserver = attendanceSheetChangeHooks.register(observerName, async (event) => {
      events.push(event)
    })
    const originalQuery = pg.Client.prototype.query
    let existenceLookups = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pg.Client.prototype.query = function patched(this: pg.Client, ...args: any[]) {
      const sql = typeof args[0] === 'string' ? args[0] : args[0]?.text
      if (typeof sql === 'string' && sql.includes(
        'FROM unnest($1::text[], $2::date[]) AS touched(department_id, sheet_date)',
      ) && sql.includes('JOIN approval_instance ai')) existenceLookups += 1
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any
      return (originalQuery as any).apply(this, args)
    } as typeof originalQuery

    try {
      await withTransaction((tx) => withAttendanceSheetChangeBatch(tx, {
        legalEntityId: world.org.legalEntityId,
        actorId: world.preparer.userAccountId,
        source: 'user',
      }, async () => {
        for (const record of world.records) {
          await publishAttendanceSheetChange({
            tx,
            legalEntityId: world.org.legalEntityId,
            attendanceRecordIds: [record.id],
            actorId: world.preparer.userAccountId,
            source: 'user',
          })
        }
      }))
    } finally {
      pg.Client.prototype.query = originalQuery
      if (previousObserver) attendanceSheetChangeHooks.register(observerName, previousObserver)
      else attendanceSheetChangeHooks.unregister(observerName)
    }

    expect(events).toHaveLength(1)
    expect(events[0]?.sheetKeys).toHaveLength(2)
    expect(events[0]?.sheetChanges).toHaveLength(2)
    expect(existenceLookups).toBe(1)
  })

  it('X1 · keeps an in-chain sheet at its station, stores a row diff and notifies the pool once', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    const reasonCodeId = await reasonCode()
    const otherPoolMember = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })

    const edited = await adjust(world.approver.agent, world.records[0]!.id, reasonCodeId)
    expect(edited.status, edited.text).toBe(200)

    const { rows: instance } = await ownerPool().query<{
      id: string
      state: string
      current_station_id: string
      submitted_fingerprint: string
    }>(
      'SELECT id, state, current_station_id, submitted_fingerprint FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]).toMatchObject({ state: 'at_station', current_station_id: world.final.id })
    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      event_type: 'changed_after_submit',
      actor_id: world.approver.userAccountId,
      source: 'user',
      reason_code_id: reasonCodeId,
    })
    expect(events[0]!.details.rows[0]).toMatchObject({
      attendance_record_id: world.records[0]!.id,
      before: { payable_seconds: 28_800 },
      after: { payable_seconds: 25_200 },
    })
    const { rows: notified } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM notification_dedupe
        WHERE dedupe_key LIKE $1`,
      [`approval-changed:${instance[0]!.id}:1:%`],
    )
    expect(notified[0]?.count).toBe(1)
    const { rows: recipientRows } = await ownerPool().query<{ recipient_user_id: string; link: string }>(
      `SELECT recipient_user_id, link FROM notification WHERE dedupe_key LIKE $1`,
      [`approval-changed:${instance[0]!.id}:1:%`],
    )
    expect(recipientRows.map((row) => row.recipient_user_id)).toContain(otherPoolMember.userAccountId)
    expect(recipientRows.map((row) => row.recipient_user_id)).not.toContain(world.approver.userAccountId)
    expect(recipientRows[0]?.link).toBe(`/attendance/approval-inbox?sheet_id=${sheet.id}`)

    const response = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(response.status, response.text).toBe(200)
    expect(response.body.change_events[0]).toMatchObject({
      actor_id: world.approver.userAccountId,
      actor_display_name: expect.any(String),
      reason_ar: expect.any(String),
    })
    expect(response.body.change_events[0].rows[0]).toMatchObject({
      attendance_record_id: world.records[0]!.id,
      before: { payable_seconds: 28_800 },
      after: { payable_seconds: 25_200 },
    })

    const changedInbox = await world.approver.agent.get(
      `/api/approvals/inbox?station_id=${world.final.id}&department_id=${world.org.openDepartmentId}&date_from=${sheet.entryDate}&date_to=${sheet.entryDate}&changed=true`,
    )
    expect(changedInbox.status, changedInbox.text).toBe(200)
    expect(changedInbox.body.total_row_count).toBe(1)
    expect(changedInbox.body.rows[0]).toMatchObject({ daily_sheet_id: sheet.id, has_changes: true })
    const unchangedInbox = await world.approver.agent.get(
      `/api/approvals/inbox?station_id=${world.final.id}&department_id=${world.org.openDepartmentId}&date_from=${sheet.entryDate}&date_to=${sheet.entryDate}&changed=false`,
    )
    expect(unchangedInbox.status, unchangedInbox.text).toBe(200)
    expect(unchangedInbox.body.total_row_count).toBe(0)

    await approve(world, sheet.id)
    const completed = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(completed.body.change_events).toEqual([])
  })

  it('X2 · a late punch attribution adding a worker records the new worker in the diff', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)

    const added = await addLatePunchRecord(world, 8201, app)

    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ event_type: 'changed_after_submit', actor_id: null, source: 'job' })
    expect(events[0]!.details.rows).toContainEqual(expect.objectContaining({
      attendance_record_id: added.recordId,
      before: null,
      after: expect.objectContaining({ person_name_ar: expect.any(String) }),
    }))
  })

  it('D7 · a 500-pair import rechecks each sheet once per pair, with the unsigned path staying cheap', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'], { n: 8750 })
    // This sheet's signed baseline contains the one employee who exists at that point. The
    // bulk-import population is introduced after sign so the case can exercise pair-level
    // change-hook cost without signing an already incomplete 500-person department-day.
    const currentSheet = world.sheets[1]!
    const signed = await world.preparer.agent.post(`/api/daily-sheets/${currentSheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(signed.status, signed.text).toBe(200)

    const extra = await Promise.all(Array.from({ length: 499 }, async (_, index) => {
      const n = 10_000 + index
      const person = await seedPersonFixture({ n })
      const contract = await seedContractFixture({
        n,
        personId: person.id,
        siteId: world.org.siteId,
        departmentId: world.org.openDepartmentId,
        jobTitleId: world.contract.jobTitleId,
      })
      return { person, contract }
    }))
    const contractIds = [world.contract.id, ...extra.map(({ contract }) => contract.id)]
    await seedRosterCoverFixture({ contractIds: contractIds.slice(1), period: '2026-09', hours: 8, restWeekdays: [] })

    const serial = 'P4-D7-500-PAIR'
    const device = await ensureDeviceFixture(serial, { siteId: world.org.siteId })
    const people = [world.person, ...extra.map(({ person }) => person)]
    const badges = people.map((_, index) => `P4D7BADGE${String(index + 1).padStart(4, '0')}`)
    await ownerPool().query(
      `INSERT INTO person_identifier
         (id, person_id, kind, value, scope_device_serial, scope_site_id, valid_from, source, created_by)
       SELECT source.id, source.person_id, 'biotime_id', source.value, $4, $5, '2010-01-01', 'fixture', 'fixture'
         FROM unnest($1::text[], $2::text[], $3::text[]) AS source(id, person_id, value)`,
      [
        people.map(() => ulid()),
        people.map((person) => person.id),
        badges,
        serial,
        world.org.siteId,
      ],
    )

    const rechecks = new Map<string, number>()
    const counterName = 'p4_d7_sheet_recheck_counter'
    const previousCounter = attendanceSheetChangeHooks.register(counterName, async (event) => {
      for (const key of event.sheetKeys ?? []) {
        const index = `${key.departmentId}|${key.sheetDate}`
        rechecks.set(index, (rechecks.get(index) ?? 0) + 1)
      }
    })
    const { agent } = await app.asStaff()
    const importDay = async (date: string) => {
      const punches = badges.flatMap((biotime_id) => [
        { biotime_id, date, time: '08:00', punch_state: 'Check In' as const, serial },
        { biotime_id, date, time: '17:00', punch_state: 'Check Out' as const, serial },
      ])
      const file = buildCsvUploadFixture(punches)
      const imported = await agent.post('/api/imports')
        .field('source_kind', 'csv_upload')
        .field('device_id', device.id)
        .attach('file', file.buffer, file.filename)
      expect(imported.status, imported.text).toBe(201)
      expect(imported.body.result).toBe('accepted')
      const { rows } = await ownerPool().query<{ count: number }>(
        // PD-673 R7 (study §11, §15 L-1): «one effective segment per contract» is the effective
        // PREDICATE, and a device pair that collides with a standing typed segment is stored
        // HELD — kept as evidence, never counted, never summed. `superseded_by_pair_id IS NULL`
        // alone is no longer that predicate: it would count the held pair and report 501 for
        // the world's own contract, which is the collision D7 is about rather than a second
        // landed day.
        `SELECT count(*)::int AS count FROM punch_pair
          WHERE employment_contract_id = ANY($1::text[])
            AND entry_date = $2::date AND superseded_by_pair_id IS NULL
            AND held_by_item_id IS NULL AND out_at IS NOT NULL`,
        [contractIds, date],
      )
      expect(rows[0]?.count).toBe(500)
    }

    try {
      await importDay('2026-09-01')
      await importDay('2026-09-02')
    } finally {
      if (previousCounter) attendanceSheetChangeHooks.register(counterName, previousCounter)
      else attendanceSheetChangeHooks.unregister(counterName)
    }

    const sheetCounter = (date: string) => rechecks.get(`${world.org.openDepartmentId}|${date}`) ?? 0
    expect(sheetCounter('2026-09-01')).toBe(500)
    expect(sheetCounter('2026-09-02')).toBe(500)
  }, 180_000)

  it('X3 · the payable recompute hook rechecks a roster-derived record change in its transaction', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await ownerPool().query(
      `UPDATE attendance_record SET source_flag = 'مصلح' WHERE id = $1`,
      [world.records[0]!.id],
    )

    await createPayableService().payable(world.records[0]!.id)

    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]!.event_type).toBe('changed_after_submit')
    expect(events[0]!.details.rows[0]).toMatchObject({
      before: { source_flag: 'آلي' },
      after: { source_flag: 'مصلح' },
    })
  })

  it('single-record reclassification publishes its changed day_classification to the submitted sheet', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)

    const { rows: before } = await ownerPool().query<{ actual_seconds: number; basic_seconds: number }>(
      `SELECT actual_seconds, basic_seconds FROM day_classification WHERE attendance_record_id = $1`,
      [world.records[0]!.id],
    )
    expect(before).toEqual([{ actual_seconds: 28_800, basic_seconds: 28_800 }])

    const reasonCodeId = await reasonCode()
    await seedAttendanceAdjustmentFixture({
      attendanceRecordId: world.records[0]!.id,
      kind: 'approved_reduction',
      fromSeconds: 28_800,
      toSeconds: 25_200,
      reasonCodeId,
      note: 'خصم معتمد لإثبات إعادة التصنيف',
      actorId: world.preparer.userAccountId,
      approvedBy: world.approver.userAccountId,
    })

    // Recompute payable seconds and reclassify in one sheet-change batch. The reclassification
    // has a real attendance input change, while the approval trail records one user-attributed
    // post-submit event with the final before/after classification rows.
    const reclassified = await withTransaction((tx) => withAttendanceSheetChangeBatch(tx, {
      legalEntityId: world.org.legalEntityId,
      actorId: world.approver.userAccountId,
      source: 'user',
    }, async () => {
      await createPayableService().payable(world.records[0]!.id)
      return createClassificationRunner().reclassify(world.records[0]!.id, {
        actorId: world.approver.userAccountId,
        actorRole: 'department_head',
        realm: 'staff',
        requestId: ulid(),
        legalEntityId: world.org.legalEntityId,
      })
    }))
    expect(reclassified.day_classification).toMatchObject({
      actual_seconds: 25_200,
      basic_seconds: 25_200,
      overtime_seconds: 0,
    })

    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      event_type: 'changed_after_submit',
      actor_id: world.approver.userAccountId,
      source: 'user',
    })
    expect(events[0]!.details.rows).toContainEqual(expect.objectContaining({
      attendance_record_id: world.records[0]!.id,
      before: expect.objectContaining({ actual_seconds: 28_800, basic_seconds: 28_800 }),
      after: expect.objectContaining({ actual_seconds: 25_200, basic_seconds: 25_200 }),
    }))
  })

  it('single-record reclassification with unchanged attendance keeps the submitted sheet current', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)

    await createClassificationRunner().reclassify(world.records[0]!.id, {
      actorId: world.approver.userAccountId,
      actorRole: 'department_head',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: world.org.legalEntityId,
    })

    const events = await changeRows(sheet.id)
    // A ready-to-sign sheet already has a current classification. Re-running the same
    // classifier with unchanged inputs is a no-op and must not fabricate a post-submit change.
    expect(events).toEqual([])
    const { rows: current } = await ownerPool().query<{ state: string; cycle: number }>(
      'SELECT state, cycle FROM approval_instance WHERE daily_sheet_id = $1 AND state <> \'superseded\'',
      [sheet.id],
    )
    expect(current).toEqual([{ state: 'at_station', cycle: 1 }])
  })

  it('X4 · a correction after completion supersedes the approval and restarts cycle 2 at the preparer', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    const reasonCodeId = await reasonCode()

    const edited = await adjust(world.approver.agent, world.records[0]!.id, reasonCodeId)
    expect(edited.status, edited.text).toBe(200)

    const { rows } = await ownerPool().query<{
      cycle: number
      state: string
      current_station_id: string | null
      completed_at: Date | null
      approved_fingerprint: string | null
    }>(
      'SELECT cycle, state, current_station_id, completed_at, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ cycle: 1, state: 'superseded', current_station_id: null })
    expect(rows[0]!.completed_at).not.toBeNull()
    expect(rows[0]!.approved_fingerprint).not.toBeNull()
    expect(rows[1]).toMatchObject({ cycle: 2, state: 'returned', current_station_id: world.origin.id })
    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ event_type: 'change_reconciled', source: 'user' })
    expect(events[0]!.details.reason_ar).toBe('تغيّر بعد اكتمال الاعتماد')
    expect(events[0]!.details.previous_cycle).toBe(1)
    expect(events[0]!.details.rows).toHaveLength(1)
    expect(events[0]!.details.rows[0]!.before.payable_seconds).toBe(28_800)
    expect(events[0]!.details.rows[0]!.after.payable_seconds).toBe(25_200)
    const restartedView = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(restartedView.status, restartedView.text).toBe(200)
    expect(restartedView.body).toMatchObject({ cycle: 2, state: 'returned' })
    expect(restartedView.body.change_events[0]).toMatchObject({
      event_type: 'change_reconciled', reason_ar: 'تغيّر بعد اكتمال الاعتماد', actor_display_name: expect.any(String),
      rows: [expect.objectContaining({ before: expect.objectContaining({ payable_seconds: 28_800 }), after: expect.objectContaining({ payable_seconds: 25_200 }) })],
    })
  })

  it('T-8 · a project-manager correction below positive device time invalidates a completed sheet via the HTTP route', async () => {
    const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8231 })
    const sheet = await sign(world)
    await approve(world, sheet.id)
    const projectManager = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [
        { kind: 'department', ref: world.org.openDepartmentId },
        { kind: 'legal_entity', ref: world.org.legalEntityId },
      ],
    })
    const reasonCodeId = await reasonCode()
    const { rows: [record] } = await ownerPool().query<{ device_seconds: number }>(
      'SELECT device_seconds FROM attendance_record WHERE id = $1',
      [world.records[0]!.id],
    )
    expect(record?.device_seconds).toBeGreaterThan(0)
    const targetSeconds = record!.device_seconds - 900
    expect(targetSeconds).toBeLessThan(record!.device_seconds)

    // This is the T-8 form's real PUT /api/attendance/:id route. Keep the target tied to
    // positive device time so a zero-to-zero audit adjustment cannot masquerade as a change.
    const edited = await adjust(projectManager.agent, world.records[0]!.id, reasonCodeId, targetSeconds)
    expect(edited.status, edited.text).toBe(200)

    const { rows: instances } = await ownerPool().query<{
      cycle: number
      state: string
      current_station_id: string | null
    }>(
      'SELECT cycle, state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(instances).toEqual([
      { cycle: 1, state: 'superseded', current_station_id: null },
      { cycle: 2, state: 'returned', current_station_id: world.origin.id },
    ])
    const predicate = await readAttendanceDayApprovalPredicate(ownerPool(), {
      legalEntityId: world.org.legalEntityId,
      attendanceRecordIds: [world.records[0]!.id],
    })
    expect(predicate).toHaveLength(1)
    expect(predicate[0]?.approved).toBe(false)
    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      event_type: 'change_reconciled',
      actor_id: projectManager.userAccountId,
      source: 'user',
      reason_code_id: reasonCodeId,
    })
  })

  it('X5 · a late import after completion starts the same preparer cycle', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)

    const added = await addLatePunchRecord(world, 8202, app)

    const { rows } = await ownerPool().query<{ cycle: number; state: string; current_station_id: string | null }>(
      'SELECT cycle, state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.state).toBe('superseded')
    expect(rows[1]).toMatchObject({ cycle: 2, state: 'returned', current_station_id: world.origin.id })
    expect((await changeRows(sheet.id))[0]!.details.rows).toContainEqual(expect.objectContaining({
      attendance_record_id: added.recordId,
      before: null,
    }))
  })

  it('X6 · an identical fingerprint survives the reconciliation sweep unchanged', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    await ownerPool().query('UPDATE attendance_record SET source_flag = source_flag WHERE id = $1', [world.records[0]!.id])

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))

    const { rows } = await ownerPool().query<{ state: string; cycle: number }>(
      'SELECT state, cycle FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(rows).toEqual([{ state: 'completed', cycle: 1 }])
    expect(await changeRows(sheet.id)).toEqual([])
    const { rows: notifications } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM notification_dedupe
        WHERE dedupe_key LIKE 'approval-changed:%' OR dedupe_key LIKE 'approval-restarted:%'`,
    )
    expect(notifications[0]?.count).toBe(0)
  })

  it('X7 · a no-hook SQL edit is repaired by the reconciliation sweep at the instance layer', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[0]!.id, 'مصلح'])

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))

    const { rows } = await ownerPool().query<{ cycle: number; state: string; current_station_id: string | null }>(
      'SELECT cycle, state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]?.state).toBe('superseded')
    expect(rows[1]).toMatchObject({ cycle: 2, state: 'returned', current_station_id: world.origin.id })
    expect((await changeRows(sheet.id))[0]?.event_type).toBe('change_reconciled')
    const { rows: reopen } = await ownerPool().query<{ actor_id: string | null }>(
      `SELECT action.actor_id FROM approval_action action
        JOIN approval_instance instance ON instance.id = action.instance_id
       WHERE instance.daily_sheet_id = $1 AND instance.cycle = 2 AND action.decision = 'reopen'`,
      [sheet.id],
    )
    expect(reopen[0]?.actor_id).toBe('system')
  })

  it('a user correction after the chain is retired succeeds, invalidates completion, and starts no new cycle', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    await ownerPool().query("UPDATE approval_chain SET valid_to = '2026-08-31'::date WHERE id = $1", [world.chain.chainId])

    const corrected = await adjust(world.approver.agent, world.records[0]!.id, await reasonCode())
    expect(corrected.status, corrected.text).toBe(200)

    const { rows: instances } = await ownerPool().query<{
      cycle: number
      state: string
      completed_at: Date | null
      approved_fingerprint: string | null
    }>(
      'SELECT cycle, state, completed_at, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(instances).toHaveLength(1)
    expect(instances[0]).toMatchObject({ cycle: 1, state: 'superseded' })
    expect(instances[0]?.completed_at).not.toBeNull()
    expect(instances[0]?.approved_fingerprint).not.toBeNull()
    const { rows: invalidated } = await ownerPool().query<{ event_type: string; details: Record<string, any> }>(
      `SELECT event_type, details FROM approval_instance_event
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)`,
      [sheet.id],
    )
    expect(invalidated).toHaveLength(1)
    expect(invalidated[0]).toMatchObject({
      event_type: 'approval_invalidated',
      details: expect.objectContaining({ reason_ar: 'بلا سلسلة اعتماد' }),
    })
    const { rows: sheetState } = await ownerPool().query<{ status: string; supervisor_signed_by: string | null }>(
      'SELECT status, supervisor_signed_by FROM daily_sheet WHERE id = $1',
      [sheet.id],
    )
    expect(sheetState[0]).toEqual({ status: 'open', supervisor_signed_by: null })
    expect(invalidated[0]?.details.rows).toHaveLength(1)
    const approval = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(approval.status, approval.text).toBe(200)
    expect(approval.body).toMatchObject({ state: 'no_chain', chain_status: 'missing' })
    expect(approval.body.change_events).toContainEqual(expect.objectContaining({
      event_type: 'approval_invalidated', actor_display_name: expect.any(String), reason_ar: 'بلا سلسلة اعتماد',
      rows: [expect.objectContaining({ before: expect.any(Object), after: expect.any(Object) })],
    }))
  })

  it('reopens an invalid-chain sheet, blocks payroll as no_chain, then completes it in cycle 2 after repair', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRoutingWorld(app, ['2026-09-01'], { n: 77401 })
    const sheet = await sign(world)
    await approve(world, sheet.id)
    const period = await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId,
      yearMonth: '2026-09',
    })
    const payrollUser = await app.asStaffWith(['payroll.period.read'])

    const preparerRoleId = world.chain.stations[0]!.roleId
    const managePermission = 'attendance.attendance_record.manage'
    await ownerPool().query(
      `DELETE FROM role_permission rp USING permission p
        WHERE rp.permission_id = p.id AND rp.role_id = $1 AND p.code = $2`,
      [preparerRoleId, managePermission],
    )
    try {
      const corrected = await adjust(world.approver.agent, world.records[0]!.id, await reasonCode())
      expect(corrected.status, corrected.text).toBe(200)

      const { rows: reopened } = await ownerPool().query<{
        status: string
        supervisor_signed_by: string | null
        client_signed_by: string | null
      }>(
        'SELECT status, supervisor_signed_by, client_signed_by FROM daily_sheet WHERE id = $1',
        [sheet.id],
      )
      expect(reopened[0]).toEqual({ status: 'open', supervisor_signed_by: null, client_signed_by: null })

      const blockers = await closeBlockers(period.id, {
        actorId: payrollUser.userAccountId,
        actorRole: 'payroll_accountant',
        realm: 'staff',
        requestId: `invalid-chain-${sheet.id}`,
        legalEntityId: world.org.legalEntityId,
      })
      const dayBlocker = blockers.items.find((item) => item.kind === 'unapproved_days')
      expect(dayBlocker).toMatchObject({
        owner_role: 'super_admin',
        owner_permission: 'workflow.approval_chain.update',
        reason_counts: { no_chain: 1 },
        reason_owners: { no_chain: 'super_admin' },
        reason_permissions: { no_chain: 'workflow.approval_chain.update' },
        days: [expect.objectContaining({ reason: 'no_chain', reason_owner_role: 'super_admin' })],
      })
      expect(dayBlocker?.subject).toContain('بلا سلسلة اعتماد سارية: 1')

      await ownerPool().query(
        `INSERT INTO role_permission (role_id, permission_id)
         SELECT $1, id FROM permission WHERE code = $2 ON CONFLICT DO NOTHING`,
        [preparerRoleId, managePermission],
      )
    } finally {
      await ownerPool().query(
        `INSERT INTO role_permission (role_id, permission_id)
         SELECT $1, id FROM permission WHERE code = $2 ON CONFLICT DO NOTHING`,
        [preparerRoleId, managePermission],
      )
    }

    const resigned = await sign(world)
    expect(resigned.id).toBe(sheet.id)
    const completed = await approve(world, sheet.id)
    expect(completed.status, completed.text).toBe(200)
    const { rows: cycles } = await ownerPool().query<{ cycle: number; state: string }>(
      'SELECT cycle, state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(cycles).toEqual([
      { cycle: 1, state: 'superseded' },
      { cycle: 2, state: 'completed' },
    ])

    const unblocked = await closeBlockers(period.id, {
      actorId: payrollUser.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: `repaired-chain-${sheet.id}`,
      legalEntityId: world.org.legalEntityId,
    })
    expect(unblocked.items.some((item) => item.kind === 'unapproved_days')).toBe(false)
  })

  it('a proposed month is skipped by reconciliation even when a stale completion is present', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[0]!.id, 'مصلح'])
    await ownerPool().query(
      `INSERT INTO accounting_period
         (id, legal_entity_id, department_id, year_month, status, proposed_by, proposed_at)
       VALUES ($1, $2, $3, '2026-09', 'proposed', $4, now())`,
      [ulid(), world.org.legalEntityId, world.org.openDepartmentId, world.approver.userAccountId],
    )

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))

    const { rows } = await ownerPool().query<{ state: string; cycle: number }>(
      'SELECT state, cycle FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id],
    )
    expect(rows).toEqual([{ state: 'completed', cycle: 1 }])
    expect(await changeRows(sheet.id)).toEqual([])
  })

  it('a poisoned sweep item rolls back to its savepoint, advances the cursor, and lets later instances restart', async () => {
    const poisoned = await seedRoutingWorld(app, ['2026-09-01'], { n: 8211 })
    const good = await seedRoutingWorld(app, ['2026-09-02'], { n: 8212 })
    const beyondPage = await seedRoutingWorld(app, ['2026-09-03'], { n: 8213 })
    for (const world of [poisoned, good, beyondPage]) {
      const sheet = await sign(world)
      await approve(world, sheet.id)
      await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[0]!.id, 'مصلح'])
    }
    await ownerPool().query(
      `UPDATE approval_sheet_snapshot SET rows = '[null]'::jsonb
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1)`,
      [poisoned.sheets[0]!.id],
    )
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    let loggedFailures: unknown[][] = []
    try {
      await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 2))
      loggedFailures = [...errorLog.mock.calls]
    } finally {
      errorLog.mockRestore()
    }

    expect(loggedFailures).toContainEqual(['approval reconciliation item failed', expect.objectContaining({
      event: 'approval_reconciliation_item_failed',
      instanceId: expect.any(String),
    })])
    const { rows: poisonedState } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1', [poisoned.sheets[0]!.id],
    )
    expect(poisonedState).toEqual([{ state: 'completed' }])
    const { rows: goodState } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle DESC LIMIT 1', [good.sheets[0]!.id],
    )
    expect(goodState).toEqual([{ state: 'returned' }])
    const { rows: cursor } = await ownerPool().query<{
      last_sheet_date: string
      last_department_id: string
      last_instance_id: string
    }>(
      `SELECT last_sheet_date::text AS last_sheet_date, last_department_id, last_instance_id
         FROM approval_reconciliation_checkpoint WHERE id = 'attendance_sheet_instances'`,
    )
    expect(cursor[0]).toMatchObject({
      last_sheet_date: '2026-09-02',
      last_department_id: good.org.openDepartmentId,
    })
    const { rows: beyondState } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1', [beyondPage.sheets[0]!.id],
    )
    expect(beyondState).toEqual([{ state: 'completed' }])
  })

  it('bounds reconciliation pages and advances its durable cursor to later live sheets', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const submitted = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [world.final.id],
      })
      expect(submitted.status, submitted.text).toBe(200)
      await approve(world, sheet.id)
    }
    await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[1]!.id, 'مصلح'])

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 1))
    const { rows: firstPage } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1',
      [world.sheets[0]!.id],
    )
    expect(firstPage[0]?.state).toBe('completed')

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 1))
    const { rows: secondPage } = await ownerPool().query<{ state: string }>(
      'SELECT state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle DESC LIMIT 1',
      [world.sheets[1]!.id],
    )
    expect(secondPage[0]?.state).toBe('returned')
  })

  it('X8 · a closed-period refusal leaves the running instance and event history untouched', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    const reasonCodeId = await reasonCode()
    await ownerPool().query(
      `INSERT INTO accounting_period
         (id, legal_entity_id, department_id, year_month, status, approved_by, closed_at)
       VALUES ($1, $2, $3, '2026-09', 'closed', $4, now())`,
      [ulid(), world.org.legalEntityId, world.org.openDepartmentId, world.approver.userAccountId],
    )

    const edited = await adjust(world.approver.agent, world.records[0]!.id, reasonCodeId)

    expect(edited.status).toBe(409)
    expect(edited.body.code).toBe('PeriodClosed')
    const { rows } = await ownerPool().query<{ state: string; current_station_id: string }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(rows[0]).toEqual({ state: 'at_station', current_station_id: world.final.id })
    expect(await changeRows(sheet.id)).toEqual([])
  })

  it('X9 · a returned holder correction is hidden from the holder and shown to the next approver after send', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8203, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'hr' },
      { sequence: 3, stationKind: 'custom', roleCode: 'department_head' },
    ])
    const holder = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject'],
    })
    const [middle, final] = [chain.stations[1], chain.stations[2]]
    if (!middle || !final) throw new Error('X9 chain is incomplete')
    const sheet = await sign(world, [middle.id])
    const advanced = await holder.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(advanced.status, advanced.text).toBe(200)
    const rejectReasonId = await seedReasonCode({ domain: 'workflow', code: 'P4_X9_RETURN' })
    const returned = await reject(world, final.id, sheet.id, rejectReasonId)
    expect(returned.body.moved_to_station.id).toBe(middle.id)
    // Reject carries a snapshot as the new baseline: the first sweep must not manufacture
    // an empty change event just because the sheet was returned.
    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))
    expect(await changeRows(sheet.id)).toEqual([])

    const correctionReasonId = await reasonCode()
    const edited = await adjust(holder.agent, world.records[0]!.id, correctionReasonId)
    expect(edited.status, edited.text).toBe(200)
    const holderView = await holder.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(holderView.status, holderView.text).toBe(200)
    expect(holderView.body.change_events).toEqual([])
    const { rows: holderNotifications } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification
        WHERE dedupe_key LIKE 'approval-returned-edit:%'`,
    )
    expect(holderNotifications.map((row) => row.recipient_user_id)).not.toContain(holder.userAccountId)

    const resent = await holder.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(resent.status, resent.text).toBe(200)
    const nextView = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(nextView.status, nextView.text).toBe(200)
    expect(nextView.body.change_events.filter((event: { event_type: string }) => event.event_type === 'returned_holder_edit'))
      .toHaveLength(1)
    expect(nextView.body.change_events).toContainEqual(expect.objectContaining({
      event_type: 'returned_holder_edit',
      rows: [expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        before: expect.objectContaining({ payable_seconds: 28_800 }),
        after: expect.objectContaining({ payable_seconds: 25_200 }),
      })],
    }))
    const completedAtFinal = await world.approver.agent.post(`/api/approvals/${final.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
    })
    expect(completedAtFinal.status, completedAtFinal.text).toBe(200)
    const completed = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(completed.body.change_events).toEqual([])
  })

  it('static and job corrections during return notify the holder, then hand off one aggregate diff', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8204, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'hr' },
      { sequence: 3, stationKind: 'custom', roleCode: 'department_head' },
    ])
    const holder = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.read', 'workflow.approval.reject'],
    })
    const staticEditor = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })
    const middle = chain.stations[1]!
    const final = chain.stations[2]!
    const sheet = await sign(world, [middle.id])
    const advanced = await holder.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(advanced.status, advanced.text).toBe(200)
    const returned = await reject(world, final.id, sheet.id,
      await seedReasonCode({ domain: 'workflow', code: 'P4_X9B_RETURN' }))
    expect(returned.body.moved_to_station.id).toBe(middle.id)

    const edited = await adjust(staticEditor.agent, world.records[0]!.id, await reasonCode())
    expect(edited.status, edited.text).toBe(200)
    await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[0]!.id, 'مصلح'])
    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))

    const events = await changeRows(sheet.id)
    expect(events).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({ event_type: 'returned_holder_edit', actor_id: staticEditor.userAccountId, source: 'user' }))
    expect(events).toContainEqual(expect.objectContaining({ event_type: 'returned_holder_edit', actor_id: null, source: 'job' }))
    const { rows: recipients } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT DISTINCT recipient_user_id FROM notification
        WHERE dedupe_key LIKE 'approval-returned-edit:%'`,
    )
    expect(recipients.map((row) => row.recipient_user_id)).toContain(holder.userAccountId)
    expect(recipients.map((row) => row.recipient_user_id)).not.toContain(staticEditor.userAccountId)

    const sent = await holder.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [final.id],
    })
    expect(sent.status, sent.text).toBe(200)
    const nextView = await world.approver.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(nextView.status, nextView.text).toBe(200)
    const handoff = nextView.body.change_events.filter((event: { event_type: string }) => event.event_type === 'returned_holder_edit')
    expect(handoff).toHaveLength(1)
    expect(handoff[0]).toMatchObject({
      reason_ar: 'عُدِّل بعد الإرجاع',
      rows: [expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        before: expect.objectContaining({ payable_seconds: 28_800, source_flag: 'آلي' }),
        after: expect.objectContaining({ payable_seconds: 25_200, source_flag: 'مصلح' }),
      })],
    })
  })

  it('X10 · a post-completion change invalidates the attendance instance without rewriting its completed evidence', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = await sign(world)
    await approve(world, sheet.id)
    const { rows: before } = await ownerPool().query<{ completed_at: Date; approved_fingerprint: string }>(
      'SELECT completed_at, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    await ownerPool().query('UPDATE attendance_record SET source_flag = $2 WHERE id = $1', [world.records[0]!.id, 'مصلح'])

    await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))

    const { rows: after } = await ownerPool().query<{
      cycle: number
      state: string
      completed_at: Date | null
      approved_fingerprint: string | null
    }>(
      'SELECT cycle, state, completed_at, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheet.id],
    )
    expect(after[0]).toMatchObject({ cycle: 1, state: 'superseded', completed_at: before[0]!.completed_at,
      approved_fingerprint: before[0]!.approved_fingerprint })
    expect(after[1]).toMatchObject({ cycle: 2, state: 'returned', completed_at: null, approved_fingerprint: null })
  })
})
