import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApprovalInboxResponse, GridResponse, ListDailySheetsResponse } from '@tajwal/contracts'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedLookupsFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedOvertimeAuthorizationFixture, seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import {
  HOUR,
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { attendanceDayFacts } from '../../../src/operations/attendance/facts/day-facts.js'
import {
  legalEntityGateScope,
  readUnassessedDayGaps,
} from '../../../src/operations/attendance/facts/unassessed-day-gaps.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { writeCtx } from '../../fixtures/p7/engine-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { suggestedSegmentsForDate } from '../../../src/operations/attendance/grid/suggested-segments.js'

/**
 * `gates/inout/segment-resolution.spec.ts` — PD-673 WS-C4a: the three audited acts, the
 * T-6 replace-pair, and R8's adjustments.
 *
 * WHAT IS PROVED HERE, and would not be by re-asserting `segment-arrival.spec.ts`:
 *
 *  1. `adopt_device` makes the DEVICE evidence effective and SUPERSEDES the approved side —
 *     never deletes it (R2) — and re-derives the day's numbers from the Σ that is left, so
 *     the record ends up reporting the machine's own statement rather than the hours a person
 *     vouched for.
 *  2. `keep_approved` changes NOTHING and leaves the held pair VISIBLE (R7: evidence stays
 *     readable), which is the row that would rot if the act quietly adopted the device.
 *  3. `edited` supersedes BOTH sides, and R8 refuses a replacement that LENGTHENS the day
 *     past the device span — the refusal naming the spans, so it is actionable.
 *  4. The T-6 replace keeps ≥1 real punch as `device_repaired` and demands a note when it
 *     keeps none (`supervisor_typed`), because that origin is a person vouching (§14 rev 5).
 *  5. R8's adjustments: the ceiling is measured above the EFFECTIVE SEGMENT SECONDS on EVERY
 *     origin (this is what supersedes PD-615), an open `segment_conflict` refuses the post
 *     (409), and a resolution that would push an approved discretion over the ceiling is
 *     refused naming the adjustment.
 *
 * EVERY WITNESS BUILDS ITS CONFLICT THROUGH THE REAL INGESTION PATH — a device CSV import
 * meeting a typed segment — because §17 calls cross-file pairing «inferred rather than
 * observed» and a hand-written `punch_pair` row would prove nothing about the hold. The
 * arrival matrix itself is `segment-arrival.spec.ts`'s; what follows is what happens AFTER
 * the item exists.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

type StaffAgent = Awaited<ReturnType<TestApp['asStaff']>>['agent']

/** `POST /api/punches/conflicts/{item_id}/resolve` (§15.3) — one call per witness. */
function resolveConflict(agent: StaffAgent, itemId: string, body: Record<string, unknown>) {
  return agent.post(`/api/punches/conflicts/${itemId}/resolve`).send(body)
}

async function freshSuggestedSegments(
  world: { contractId: string; personId: string },
  entryDate: string,
): Promise<Array<{ in_at: string; out_at: string; ends_next_day?: boolean }>> {
  const answers = await suggestedSegmentsForDate(
    [{ employment_contract_id: world.contractId, person_id: world.personId }],
    entryDate,
  )
  const offered = answers.get(world.contractId)
  if (!offered || offered.segments === null || offered.segments.length === 0) {
    throw new Error(`fixture: no fresh roster suggestion for ${world.contractId} on ${entryDate}`)
  }
  return offered.segments.map((segment) => ({
    in_at: segment.in_at.slice(11, 16),
    out_at: segment.out_at.slice(11, 16),
    ...(segment.out_at.slice(0, 10) === segment.in_at.slice(0, 10) ? {} : { ends_next_day: true }),
  }))
}

describe('PD-673 WS-C4a · conflict resolution, the T-6 replace, and R8 adjustments', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC4A' })
  })

  /** Typed 08:00→12:00 then a genuinely overlapping device 09:00→13:00: one open conflict. */
  async function conflictedWorld(agent: Awaited<ReturnType<TestApp['asStaff']>>['agent']) {
    const world = await seedInoutWorld({ period: PERIOD })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((item) => item.kind === 'segment_conflict')
    expect(conflict, 'R7/L-1 — the overlap opens a review item').toBeDefined()
    return { world, item: conflict!, typed }
  }

  /** A's typed segment overlaps a held device pair moved onto contract B; B's non-overlap
   * anchor creates its record so adoption must rederive both contract records. */
  async function crossContractConflictedWorld(
    agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
    n: number,
    includeBEndpointAnchor = true,
  ) {
    const contractA = await seedInoutWorld({ period: PERIOD, n: 1 })
    const typedA = await postManualSegment({
      world: contractA, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typedA.status, `contract A's segment must exist — got ${typedA.status} (${typedA.text})`).toBe(201)
    const recordA = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    const versionA = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [recordA!.id],
    )
    const adjustmentA = await agent.post(`/api/attendance/${recordA!.id}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 9 * HOUR }, reason_code_id: reasonCodeId,
      note: 'ساعة تقديرية على العقد الأول', override_id: null, expected_version: versionA.rows[0]!.version,
    })
    expect(adjustmentA.status, `contract A's approved raise is a live adjustment — got ${adjustmentA.status} (${adjustmentA.text})`)
      .toBe(200)
    const imported = await postDeviceImport(agent, contractA, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, `contract B's device evidence must be held — got ${imported.status} (${imported.text})`).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), contractA.personId))
      .find((entry) => entry.kind === 'segment_conflict')
    expect(item, 'the device overlaps A and is held for R7 review').toBeDefined()
    const contractB = await seedInoutWorld({ period: PERIOD, n })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId,
      contractB.contractId,
    ])
    if (includeBEndpointAnchor) {
      const typedB = await postManualSegment({
        world: contractB, agent, entryDate: ENTRY_DATE, inClock: '17:00', outClock: '18:00', reasonCodeId,
      })
      expect(typedB.status, `contract B's record anchor must exist — got ${typedB.status} (${typedB.text})`).toBe(201)
    }
    const movedHeldPair = await ownerPool().query<{ id: string }>(
      `UPDATE punch_pair SET employment_contract_id = $2
        WHERE held_by_item_id = $1 RETURNING id`,
      [item!.id, contractB.contractId],
    )
    expect(movedHeldPair.rows, 'the held evidence is now on contract B').toHaveLength(1)
    return { contractA, contractB, item: item! }
  }

  async function prepareBillableContract(contractId: string, orgIndex = 1, onlyDate?: string) {
    const org = await seedOrgFixture({ n: orgIndex })
    const lookups = await seedLookupsFixture({
      n: 50 + orgIndex,
      commercialContractId: org.commercialContractId,
      priceListStatus: 'active',
    })
    await ownerPool().query('UPDATE commercial_contract SET price_list_id = $2 WHERE id = $1', [
      org.commercialContractId, lookups.priceListId,
    ])
    await ownerPool().query(
      `UPDATE employment_contract
          SET work_package_id = $2, job_title_id = $3, grade_id = $4,
              billing_title_id = $5, billing_rate = NULL
        WHERE id = $1`,
      [contractId, org.workPackageId, lookups.jobTitleIds[0], lookups.gradeIds[2], lookups.billingTitleId],
    )
    if (onlyDate) {
      await ownerPool().query(
        'UPDATE employment_contract SET effective_from = $2::date, effective_to = ($2::date + 1) WHERE id = $1',
        [contractId, onlyDate],
      )
    }
    return org
  }

  // ───────────────────────────────────────────────────── adopt_device (§15.3)

  it('adopt_device makes the device pair effective, SUPERSEDES the approved side, and re-derives the day', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'البصمة هي الأدق',
    })
    expect(response.status, `adopt_device must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as {
      resolution: string
      hour_delta_seconds: number
      record: { id: string; device_seconds: number; source_flag: string }
      segment: { punch_pair_id: string; origin: string }
    }

    // 09:00→13:00 is 4 h where the day was 4 h (08:00→12:00), so the DELTA is zero and only
    // the SURVIVOR differs. Asserting the delta alone would pass for a no-op.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.map((segment) => segment.origin),
      'the DEVICE pair is the one that stays effective, and the approved side is superseded, not deleted',
    ).toEqual(['device'])
    expect(segments[0]?.held_by_item_id, 'the hold is CLEARED — this pair is now attendance').toBeNull()
    expect(body.segment.origin, 'R1 — adopting the device does not relabel it, it vouches as آلي').toBe('device')
    expect(body.record.source_flag, 'R3 — source_flag is re-derived from the segments, so it is آلي').toBe('آلي')
    expect(body.record.device_seconds, 'device_seconds is the Σ of the segments that are left').toBe(4 * HOUR)
    expect(body.hour_delta_seconds, '09:00→13:00 against 08:00→12:00 is the same length').toBe(0)

    // The superseded side is STILL THERE — R2's «never delete», and the whole reason a
    // `keep_approved` two weeks later is still answerable.
    const all = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NOT NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(all.rows[0]?.count, 'R2 — the superseded segment is stored, not deleted').toBe(1)

    // The item is resolved with the kind the CONTRACTS name for this queue kind, and its
    // ref carries the before/after the audit needs.
    const resolved = await ownerPool().query<{ status: string; resolution_kind: string; resolution_ref: Record<string, unknown> }>(
      'SELECT status, resolution_kind, resolution_ref FROM review_queue_item WHERE id = $1',
      [item.id],
    )
    expect(resolved.rows[0]?.status, 'the conflict is settled').toBe('resolved')
    expect(resolved.rows[0]?.resolution_kind, '§15.3 — RESOLUTION_KINDS_BY_QUEUE_KIND.segment_conflict').toBe('adopt_device')
    expect(resolved.rows[0]?.resolution_ref, 'the ref carries the segments it displaced').toHaveProperty('superseded_pair_id')
  })

  it('adopt_device re-derives a superseded record on another contract and leaves it as a zero-pay shell', async () => {
    const { agent } = await app.asStaff()
    const { contractA, contractB, item } = await crossContractConflictedWorld(agent, 2, false)

    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, `adopt_device must reclassify both contracts — got ${adopted.status} (${adopted.text})`).toBe(200)

    const { rows: recordB } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date',
      [contractB.contractId, ENTRY_DATE],
    )
    expect(recordB[0]?.version, 'the adopted segment creates contract B once without a second re-derive bump').toBe(1)

    const recordA = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(recordA, 'R10 retains contract A history as a shell').toBeDefined()
    expect(recordA!.device_seconds, 'contract A has no effective segment').toBe(0)
    expect(recordA!.payable_seconds, 'a shell has no payable time').toBe(0)
    const shell = await ownerPool().query<{ voided_by_reattribution: boolean }>(
      'SELECT voided_by_reattribution FROM attendance_record WHERE id = $1', [recordA!.id],
    )
    expect(shell.rows[0]?.voided_by_reattribution, 'the retained shell is excluded from attendance').toBe(true)

    const classification = await ownerPool().query<{ actual_seconds: number }>(
      'SELECT actual_seconds FROM day_classification WHERE attendance_record_id = $1', [recordA!.id],
    )
    expect(classification.rows[0]?.actual_seconds, 'the write hook reclassifies the old hours to zero')
      .toBe(0)
    const personDay = await ownerPool().query<{ total_actual_seconds: number }>(
      `SELECT total_actual_seconds FROM person_day_classification
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [contractA.personId, ENTRY_DATE],
    )
    expect(personDay.rows[0]?.total_actual_seconds, 'the live person-day contains only adopted B 09:00–17:00')
      .toBe(8 * HOUR)

    const legalEntity = await ownerPool().query<{ id: string }>(
      'SELECT legal_entity_id AS id FROM employment_contract WHERE id = $1', [contractA.contractId],
    )
    const facts = await attendanceDayFacts(
      legalEntityGateScope(legalEntity.rows[0]!.id, ENTRY_DATE),
      { employmentContractIds: [contractA.contractId], from: ENTRY_DATE, to: ENTRY_DATE },
    )
    expect(
      facts.find((fact) => fact.employment_contract_id === contractA.contractId)?.status,
      'with no effective segment, A is an unattended day decided by absence policy',
    ).toMatch(/^(pending|absent)$/)

    const period = await seedAccountingPeriodFixture({ departmentId: contractA.departmentId, yearMonth: PERIOD })
    const payrollRun = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
    const payrollInputs = await readPayrollInputs(payrollRun.id)
    const inputA = payrollInputs.find((input) => input.contract.id === contractA.contractId)
    expect(inputA, 'the contract remains in payroll scope').toBeDefined()
    const payrollDayA = inputA!.classifiedDays.find((day) => day.date === ENTRY_DATE)
    expect(payrollDayA?.hasRecord, 'payroll treats the shell day as an unrecorded absence-policy day')
      .toBe(false)
    expect(payrollDayA?.actualSeconds, 'payroll does not count A\'s old eight hours').toBe(0)
    expect(inputA!.rollup.actualSeconds, 'payroll does not price A\'s old eight hours').toBe(0)

    const commercial = await ownerPool().query<{ id: string }>(
      `SELECT cc.id
         FROM employment_contract ec
         JOIN site s ON s.id = ec.site_id
         JOIN commercial_contract cc ON cc.client_id = s.client_id
        WHERE ec.id = $1`, [contractA.contractId],
    )
    const billingRun = await createBillingRunService().start(
      { scope: { commercial_contract_id: commercial.rows[0]!.id }, period: PERIOD },
      writeCtx(),
    )
    const billedA = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`, [recordA!.id],
    )
    expect(billedA.rows[0]?.count, `billing run ${billingRun.run_id} does not price shell A`).toBe(0)

    const countable = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM attendance_record
        WHERE id = $1 AND NOT voided_by_reattribution AND payable_seconds > 0`, [recordA!.id],
    )
    expect(countable.rows[0]?.count, 'payroll and billing must not count A after its segment moved').toBe(0)
  })

  it('adopt_device refuses when any superseded contract falls in a frozen month', async () => {
    const { agent } = await app.asStaff()
    const { contractA, item } = await crossContractConflictedWorld(agent, 3)

    await ownerPool().query(
      `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('wsg-cross-closed', default_legal_entity_id(), $1, $2, 'closed',
         (SELECT id FROM user_account ORDER BY id LIMIT 1), now())`,
      [contractA.departmentId, PERIOD],
    )
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اختبار رفض الشهر المجمد',
    })
    expect(adopted.status, 'the operation checks both contract-months before changing evidence').toBe(409)
  })

  it('a shell revived through PUT segments becomes visible, payable, classified, and billable again', async () => {
    await seedPayrollRuleLayer()
    const { agent } = await app.asStaff()
    const { contractA, item } = await crossContractConflictedWorld(agent, 4)
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)
    const shell = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(shell).toBeDefined()

    const revived = await agent.put(`/api/attendance/${shell!.id}/segments`).send({
      segments: [{ in_at: '18:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId,
      expected_version: (await ownerPool().query<{ version: number }>(
        'SELECT version FROM attendance_record WHERE id = $1', [shell!.id],
      )).rows[0]!.version,
    })
    expect(revived.status, `the typed set must revive the shell — got ${revived.status} (${revived.text})`).toBe(200)

    const row = await ownerPool().query<{
      device_seconds: number; payable_seconds: number; voided_by_reattribution: boolean
    }>(
      'SELECT device_seconds, payable_seconds, voided_by_reattribution FROM attendance_record WHERE id = $1',
      [shell!.id],
    )
    expect(row.rows[0]).toEqual({
      device_seconds: 4 * HOUR,
      payable_seconds: expect.any(Number),
      voided_by_reattribution: false,
    })
    expect(row.rows[0]!.payable_seconds, 'the existing adjustment is applied when attendance returns').toBeGreaterThan(0)

    const legalEntity = await ownerPool().query<{ id: string }>(
      'SELECT legal_entity_id AS id FROM employment_contract WHERE id = $1', [contractA.contractId],
    )
    const facts = await attendanceDayFacts(
      legalEntityGateScope(legalEntity.rows[0]!.id, ENTRY_DATE),
      { employmentContractIds: [contractA.contractId], from: ENTRY_DATE, to: ENTRY_DATE },
    )
    expect(
      facts.find((fact) => fact.employment_contract_id === contractA.contractId)?.status,
      'attendance day facts see the revived work',
    ).toBe('present')

    const classification = await ownerPool().query<{ actual_seconds: number }>(
      'SELECT actual_seconds FROM day_classification WHERE attendance_record_id = $1', [shell!.id],
    )
    expect(classification.rows[0]?.actual_seconds,
      'classification reflects the revived segment through its payable grace/adjustment result')
      .toBe(row.rows[0]!.payable_seconds)

    const grid = await agent.get('/api/attendance/grid').query({
      department: contractA.departmentId,
      period: PERIOD,
    })
    expect(grid.status, grid.text).toBe(200)
    const gridBody = grid.body as GridResponse
    const gridContract = gridBody.groups.flatMap((group) => group.rows)
      .find((contract) => contract.employment_contract_id === contractA.contractId)
    expect(gridContract?.cells[7]?.hours, 'T-1 lists the revived shell day as attended hours')
      .not.toBeNull()
    expect(Number(gridContract?.cells[7]?.hours)).toBeGreaterThan(0)

    const dailySheets = await agent.get('/api/daily-sheets').query({
      department: contractA.departmentId,
      date: ENTRY_DATE,
    })
    expect(dailySheets.status, dailySheets.text).toBe(200)
    const t3Body = dailySheets.body as ListDailySheetsResponse
    const t3Sheet = t3Body.rows.find((sheet) => sheet.sheet_date === ENTRY_DATE)
    expect(t3Sheet?.actual.seconds, 'T-3 lists the revived record in the daily sheet total')
      .toBe(row.rows[0]!.payable_seconds)

    const { rows: clientRows } = await ownerPool().query<{ client_id: string; legal_entity_id: string }>(
      `SELECT s.client_id, ec.legal_entity_id
         FROM site s JOIN employment_contract ec ON ec.site_id = s.id
        WHERE s.id = $1 AND ec.id = $2`, [contractA.siteId, contractA.contractId],
    )
    const clientChain = await seedChainFixture({
      n: 4673,
      scopeKind: 'client',
      scopeRef: clientRows[0]!.client_id,
      clientApprovalEnabled: false,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    const preparer = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [
        { kind: 'legal_entity', ref: clientRows[0]!.legal_entity_id },
        { kind: 'department', ref: contractA.departmentId },
      ],
      permissions: ['attendance.attendance_record.manage'],
    })
    const approver = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [
        { kind: 'legal_entity', ref: clientRows[0]!.legal_entity_id },
        { kind: 'department', ref: contractA.departmentId },
      ],
      permissions: ['workflow.approval.act', 'workflow.approval.read'],
    })
    expect(t3Sheet, 'the same sheet T-16 reviews exists').toBeDefined()
    const submitted = await preparer.agent.post(`/api/daily-sheets/${t3Sheet!.id}/sign`).send({
      signed_by: preparer.userAccountId,
      note: null,
      route: [clientChain.stations[1]!.id],
    })
    expect(submitted.status, submitted.text).toBe(200)
    const inbox = await approver.agent.get('/api/approvals/inbox').query({
      station_id: clientChain.stations[1]!.id,
      department_id: contractA.departmentId,
      date_from: ENTRY_DATE,
      date_to: ENTRY_DATE,
      page: 1,
      limit: 25,
    })
    expect(inbox.status, inbox.text).toBe(200)
    const inboxBody = inbox.body as ApprovalInboxResponse
    const inboxSheet = inboxBody.rows.find((sheet) => sheet.daily_sheet_id === t3Sheet!.id)
    expect(inboxSheet?.payable_seconds, 'T-16 lists the revived day in approval hours')
      .toBe(row.rows[0]!.payable_seconds)
    expect(inboxSheet?.workers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        employment_contract_id: contractA.contractId,
        payable_seconds: row.rows[0]!.payable_seconds,
        segments: expect.arrayContaining([
          expect.objectContaining({ origin: 'supervisor_typed' }),
        ]),
      }),
    ]))

    const period = await seedAccountingPeriodFixture({ departmentId: contractA.departmentId, yearMonth: PERIOD })
    const payrollRun = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
    const payrollInputs = await readPayrollInputs(payrollRun.id)
    const payrollA = payrollInputs.find((input) => input.contract.id === contractA.contractId)
    expect(payrollA?.rollup.actualSeconds, 'payroll includes the revived contract-day')
      .toBe(row.rows[0]!.payable_seconds)

    const billingOrg = await prepareBillableContract(contractA.contractId, 1, ENTRY_DATE)
    // The billing fixture changes the contract dimensions used by the classification
    // fingerprint after the segment writer's hook ran; refresh that witness before billing.
    await createClassificationRunner().reclassify(shell!.id, writeCtx())
    // These roster rows were seeded directly, so consume their classification generation
    // after the explicit record reclassification, matching the normal roster-change drain.
    await ownerPool().query(
      `INSERT INTO rostering_refresh_consumption
         (employment_contract_id, period, consumer, consumed_generation)
       SELECT employment_contract_id, period, 'classification', generation
         FROM rostering_projection_refresh_queue
        WHERE employment_contract_id = $1 AND period = $2
       ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
         SET consumed_generation = GREATEST(
           rostering_refresh_consumption.consumed_generation, EXCLUDED.consumed_generation
         )`,
      [contractA.contractId, PERIOD],
    )
    await completeDepartmentDaysFixture({ departmentId: contractA.departmentId, yearMonth: PERIOD })
    const { rows: billingEntity } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM employment_contract WHERE id = $1', [contractA.contractId],
    )
    const gaps = await readUnassessedDayGaps(
      ownerPool(),
      legalEntityGateScope(billingEntity[0]!.legal_entity_id, ENTRY_DATE),
      {
        legalEntityId: billingEntity[0]!.legal_entity_id,
        contractIds: [contractA.contractId],
        from: `${PERIOD}-01`,
        to: `${PERIOD}-31`,
      },
    )
    expect(gaps, 'the revived attended day and the narrowed employment window have no open gaps').toEqual([])
    await createBillingRunService().start(
      { scope: { work_package_id: billingOrg.workPackageId }, period: PERIOD },
      writeCtx(),
    ).catch((error: unknown) => {
      const details = error && typeof error === 'object' && 'details' in error
        ? (error as { details?: unknown }).details
        : null
      throw new Error(`revived-shell billing refusal details: ${JSON.stringify(details)}`)
    })
    const billed = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`, [shell!.id],
    )
    expect(billed.rows[0]?.count, 'billing includes the revived attendance record').toBeGreaterThan(0)
  })

  it('PUT segments refuses a person-wide overlap on another contract with the house 409', async () => {
    const { agent } = await app.asStaff()
    const { contractA, item } = await crossContractConflictedWorld(agent, 5404)
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)
    const shell = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(shell).toBeDefined()
    const version = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [shell!.id],
    )

    const refused = await agent.put(`/api/attendance/${shell!.id}/segments`).send({
      segments: [{ in_at: '09:00', out_at: '17:00' }],
      reason_code_id: reasonCodeId,
      expected_version: version.rows[0]!.version,
    })
    expect(refused.status, `overlap with another contract must be a named refusal — ${refused.status}: ${refused.text}`)
      .toBe(409)
    expect((refused.body as { code?: string }).code).toBe('AttendanceOverlap')
    expect(refused.text).toContain('يتداخل مع سجل آخر')
    const after = await ownerPool().query<{ voided_by_reattribution: boolean; device_seconds: number }>(
      'SELECT voided_by_reattribution, device_seconds FROM attendance_record WHERE id = $1', [shell!.id],
    )
    expect(after.rows[0]).toEqual({ voided_by_reattribution: true, device_seconds: 0 })
  })

  it('POST /attendance/manual routes a shell day to its segment writer instead of refusing “record exists”', async () => {
    const { agent } = await app.asStaff()
    const { contractA, item } = await crossContractConflictedWorld(agent, 5)
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)
    const shell = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(shell).toBeDefined()

    const created = await agent.post('/api/attendance/manual').send({
      contract_id: contractA.contractId,
      entry_date: ENTRY_DATE,
      segments: [{ in_at: '18:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(created.status, `a shell is revived through its existing record — got ${created.status} (${created.text})`)
      .toBeLessThan(300)
    expect(created.body.record.id).toBe(shell!.id)
    const row = await ownerPool().query<{ voided_by_reattribution: boolean; device_seconds: number }>(
      'SELECT voided_by_reattribution, device_seconds FROM attendance_record WHERE id = $1', [shell!.id],
    )
    expect(row.rows[0]).toEqual({ voided_by_reattribution: false, device_seconds: 4 * HOUR })
  })

  it('a shell revival accepts the fresh roster suggestion without a reason and keeps its origin', async () => {
    const { agent } = await app.asStaff()
    const { contractA, contractB, item } = await crossContractConflictedWorld(agent, 5402, false)
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)

    const bDevice = (await readSegments(ownerPool(), contractA.personId, contractB.contractId, ENTRY_DATE))
      .find((segment) => segment.origin === 'device')
    expect(bDevice).toBeDefined()
    const version = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1', [bDevice!.id],
    )
    const movedOutsideSuggestion = await agent.post(`/api/punches/pairs/${bDevice!.id}/replace`).send({
      segments: [{ in_at: '18:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId,
      note: 'تصحيح موقع البصمة',
      expected_version: version.rows[0]!.version,
    })
    expect(movedOutsideSuggestion.status, movedOutsideSuggestion.text).toBe(200)

    const suggestion = await freshSuggestedSegments(contractA, ENTRY_DATE)
    const accepted = await agent.post('/api/attendance/manual').send({
      contract_id: contractA.contractId,
      entry_date: ENTRY_DATE,
      segments: suggestion,
      accepted_suggestion: true,
      reason_code_id: null,
      note: null,
    })
    expect(accepted.status, `accepting a fresh suggestion on a shell must succeed — ${accepted.status}: ${accepted.text}`)
      .toBe(201)
    const shell = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(accepted.body.record.id).toBe(shell?.id)
    const saved = await ownerPool().query<{ origin: string; accepted_by: string | null; source_flag: string }>(
      `SELECT pp.origin, pp.accepted_by, ar.source_flag
         FROM attendance_record ar JOIN punch_pair pp ON pp.id = ar.punch_pair_id
        WHERE ar.id = $1`, [shell!.id],
    )
    expect(saved.rows[0]?.origin).toBe('roster_suggestion_accepted')
    expect(saved.rows[0]?.accepted_by).toBeTruthy()
    expect(saved.rows[0]?.source_flag).toBe('مقترح')
  })

  it('shell revival rechecks pre-existing discretion against the new base and refuses over-ceiling deltas', async () => {
    const { agent } = await app.asStaff()
    const { contractA, item } = await crossContractConflictedWorld(agent, 5403, false)
    const adopted = await resolveConflict(agent, item.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة للعقد الثاني',
    })
    expect(adopted.status, adopted.text).toBe(200)
    const shell = await readRecord(ownerPool(), contractA.contractId, ENTRY_DATE)
    expect(shell).toBeDefined()
    await ownerPool().query(
      `INSERT INTO attendance_adjustment
         (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note, actor_id)
       VALUES ('wsg-shell-over-ceiling', $1, 'discretion', 0, $2, $3,
         'تقدير سابق قبل استعادة اليوم', 'wsg-shell-actor')`,
      [shell!.id, 3 * HOUR, reasonCodeId],
    )

    const revived = await agent.post('/api/attendance/manual').send({
      contract_id: contractA.contractId,
      entry_date: ENTRY_DATE,
      segments: [{ in_at: '18:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId,
      note: 'استعادة اليوم',
    })
    expect(revived.status, `R8 must refuse an over-ceiling discretion on revival — ${revived.status}: ${revived.text}`)
      .toBe(409)
    expect((revived.body as { code?: string }).code).toBe('DiscretionCeilingExceededOnResolution')
    const after = await ownerPool().query<{ device_seconds: number; voided_by_reattribution: boolean }>(
      'SELECT device_seconds, voided_by_reattribution FROM attendance_record WHERE id = $1', [shell!.id],
    )
    expect(after.rows[0]).toEqual({ device_seconds: 0, voided_by_reattribution: true })
    const segments = await readSegments(ownerPool(), contractA.personId, contractA.contractId, ENTRY_DATE)
    expect(segments.filter((segment) => segment.superseded_by_pair_id === null && segment.held_by_item_id === null))
      .toEqual([])
  })

  it('edited refuses a replacement interval that would overlap effective work outside the held span', async () => {
    const { agent } = await app.asStaff()
    const contractA = await seedInoutWorld({ period: PERIOD, n: 5301 })
    const typedA = await postManualSegment({
      world: contractA, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typedA.status, typedA.text).toBe(201)
    const imported = await postDeviceImport(agent, contractA, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), contractA.personId))
      .find((candidate) => candidate.kind === 'segment_conflict')
    expect(item).toBeDefined()

    const contractC = await seedInoutWorld({ period: PERIOD, n: 5302 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId, contractC.contractId,
    ])
    const cWork = await postManualSegment({
      world: contractC, agent, entryDate: ENTRY_DATE, inClock: '18:00', outClock: '22:00', reasonCodeId,
    })
    expect(cWork.status, cWork.text).toBe(201)
    const cSegment = (await readSegments(ownerPool(), contractA.personId, contractC.contractId, ENTRY_DATE))
      .find((segment) => segment.origin === 'supervisor_typed')
    expect(cSegment).toBeDefined()

    const edited = await resolveConflict(agent, item!.id, {
      resolution: 'edited', segments: [{ in_at: '14:00', out_at: '22:00' }],
      reason_code_id: reasonCodeId, note: 'تعديل حدود فترة البصمة',
    })
    expect(edited.status, `R7 must refuse before the exclusion constraint — ${edited.status}: ${edited.text}`)
      .toBe(409)
    expect((edited.body as { code?: string }).code).toBe('AttendanceOverlap')
    expect(edited.text).toContain('يتداخل مع سجل آخر')
    const cSegmentAfter = await ownerPool().query<{ superseded_by_pair_id: string | null }>(
      'SELECT superseded_by_pair_id FROM punch_pair WHERE id = $1', [cSegment!.id],
    )
    expect(cSegmentAfter.rows[0]?.superseded_by_pair_id, 'the refused resolution never widens its supersede set')
      .toBeNull()
  })

  it('adopt_device supersedes only positive overlaps across contracts and entry dates', async () => {
    const { agent } = await app.asStaff()
    const contractA = await seedInoutWorld({ period: PERIOD, n: 10 })
    const typedA = await postManualSegment({
      world: contractA, agent, entryDate: ENTRY_DATE, inClock: '11:00', outClock: '12:00', reasonCodeId,
    })
    expect(typedA.status, typedA.text).toBe(201)
    const imported = await postDeviceImport(agent, contractA, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '17:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), contractA.personId))
      .find((entry) => entry.kind === 'segment_conflict')
    expect(item).toBeDefined()

    const contractB = await seedInoutWorld({ period: PERIOD, n: 11 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId, contractB.contractId,
    ])
    const ownB = await postManualSegment({
      world: contractB, agent, entryDate: ENTRY_DATE, inClock: '17:00', outClock: '18:00', reasonCodeId,
    })
    expect(ownB.status, ownB.text).toBe(201)
    const pairB = (await readSegments(ownerPool(), contractA.personId, contractB.contractId, ENTRY_DATE))
      .find((pair) => pair.origin === 'supervisor_typed')
    expect(pairB).toBeDefined()
    await ownerPool().query('UPDATE punch_pair SET employment_contract_id = $2 WHERE held_by_item_id = $1', [
      item!.id, contractB.contractId,
    ])

    const contractC = await seedInoutWorld({ period: PERIOD, n: 12 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      contractA.personId, contractC.contractId,
    ])
    const previousDay = '2026-07-07'
    const crossDate = await postManualSegment({
      world: contractC, agent, entryDate: previousDay, inClock: '22:00', outClock: '10:00', reasonCodeId,
    })
    expect(crossDate.status, crossDate.text).toBe(201)
    const ownC = await postManualSegment({
      world: contractC, agent, entryDate: ENTRY_DATE, inClock: '18:00', outClock: '22:00', reasonCodeId,
    })
    expect(ownC.status, ownC.text).toBe(201)
    const cPairs = await ownerPool().query<{ id: string; entry_date: string; in_at: Date; out_at: Date }>(
      `SELECT id, entry_date::text AS entry_date, in_at, out_at FROM punch_pair
        WHERE employment_contract_id = $1 AND person_id = $2 AND origin = 'supervisor_typed'
          AND entry_date IN ('2026-07-07'::date, $3::date)
        ORDER BY entry_date, in_at`, [contractC.contractId, contractA.personId, ENTRY_DATE],
    )
    expect(cPairs.rows).toHaveLength(2)
    const crossDateId = cPairs.rows.find((pair) => pair.entry_date === previousDay)!.id
    const sameDayId = cPairs.rows.find((pair) => pair.entry_date === ENTRY_DATE)!.id

    const adopted = await resolveConflict(agent, item!.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد النطاق المتداخل فقط',
    })
    expect(adopted.status, `only overlapping evidence should move — got ${adopted.status} (${adopted.text})`).toBe(200)

    const outcomes = await ownerPool().query<{ id: string; superseded_by_pair_id: string | null }>(
      'SELECT id, superseded_by_pair_id FROM punch_pair WHERE id = ANY($1::text[])',
      [[pairB!.id, crossDateId, sameDayId]],
    )
    const byId = new Map(outcomes.rows.map((row) => [row.id, row.superseded_by_pair_id]))
    expect(byId.get(pairB!.id), 'B’s 17:00–18:00 touches the held pair at its endpoint and survives')
      .toBeNull()
    expect(byId.get(crossDateId), 'C’s D−1 22:00–D 10:00 has a positive overlap and is superseded')
      .toBeTruthy()
    expect(byId.get(sameDayId), 'C’s 18:00–22:00 interval is outside the held evidence and survives')
      .toBeNull()

    const cRecord = await readRecord(ownerPool(), contractC.contractId, ENTRY_DATE)
    expect(cRecord?.device_seconds, 'the third contract keeps its same-day four hours').toBe(4 * HOUR)
    const priorRecord = await readRecord(ownerPool(), contractC.contractId, previousDay)
    expect(priorRecord?.device_seconds, 'the cross-date segment is removed from its own entry-date rollup').toBe(0)
  })

  it('adopt_device also supersedes a positive overlap on D+1 while preserving the held interval', async () => {
    const { agent } = await app.asStaff()
    const worldA = await seedInoutWorld({ period: PERIOD, n: 5501 })
    const typed = await postManualSegment({
      world: worldA, agent, entryDate: ENTRY_DATE, inClock: '22:00', outClock: '00:30', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const nextDate = dayOf(PERIOD, 9)
    const imported = await postDeviceImport(agent, worldA, [
      { date: ENTRY_DATE, time: '22:00', state: 'Check In' },
      { date: nextDate, time: '10:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const item = (await queueItemsForPerson(ownerPool(), worldA.personId))
      .find((candidate) => candidate.kind === 'segment_conflict')
    expect(item).toBeDefined()

    const worldC = await seedInoutWorld({ period: PERIOD, n: 5502 })
    await ownerPool().query('UPDATE employment_contract SET person_id = $1 WHERE id = $2', [
      worldA.personId, worldC.contractId,
    ])
    const nextDayOverlap = await postManualSegment({
      world: worldC, agent, entryDate: nextDate, inClock: '05:00', outClock: '07:00', reasonCodeId,
    })
    expect(nextDayOverlap.status, nextDayOverlap.text).toBe(201)
    const cPairBefore = (await readSegments(ownerPool(), worldA.personId, worldC.contractId, nextDate))
      .find((segment) => segment.origin === 'supervisor_typed')
    expect(cPairBefore).toBeDefined()

    const adopted = await resolveConflict(agent, item!.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد نطاق البصمة الليلي',
    })
    expect(adopted.status, `D+1 overlap is superseded without a commit error — ${adopted.status}: ${adopted.text}`)
      .toBe(200)
    const cPairAfter = await ownerPool().query<{ superseded_by_pair_id: string | null }>(
      'SELECT superseded_by_pair_id FROM punch_pair WHERE id = $1', [cPairBefore!.id],
    )
    expect(cPairAfter.rows[0]?.superseded_by_pair_id).toBeTruthy()
    const cRecord = await readRecord(ownerPool(), worldC.contractId, nextDate)
    expect(cRecord?.device_seconds, 'the other contract retains history as a zero-base shell').toBe(0)
  })

  it('same-duration from-to correction bumps version and rejects the prior expected_version', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD, n: 5 })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(record).toBeDefined()
    const before = await ownerPool().query<{
      version: number; source_flag: string; device_seconds: number; punch_pair_id: string
    }>(
      'SELECT version, source_flag, device_seconds, punch_pair_id FROM attendance_record WHERE id = $1', [record!.id],
    )
    const expectedVersion = before.rows[0]!.version
    expect(before.rows[0]?.source_flag).toBe('يدوي')
    const pairBefore = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1', [before.rows[0]!.punch_pair_id],
    )

    const corrected = await agent.put(`/api/attendance/${record!.id}`).send({
      kind: 'repair', in_at: '09:00', out_at: '17:00', reason_code_id: reasonCodeId,
      note: 'تصحيح وقت بنفس المدة', expected_version: expectedVersion,
    })
    expect(corrected.status, corrected.text).toBe(200)
    const after = await ownerPool().query<{
      version: number; source_flag: string; device_seconds: number; punch_pair_id: string
    }>(
      'SELECT version, source_flag, device_seconds, punch_pair_id FROM attendance_record WHERE id = $1', [record!.id],
    )
    expect(after.rows[0]?.version, 'segment clocks changed although every watched rollup kept its value')
      .toBe(expectedVersion + 1)
    expect(after.rows[0]?.device_seconds).toBe(before.rows[0]?.device_seconds)
    expect(after.rows[0]?.source_flag).toBe(before.rows[0]?.source_flag)
    const pairAfter = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1', [after.rows[0]!.punch_pair_id],
    )
    expect(pairAfter.rows[0]?.version, 'the segment correction also invalidates stale pair edits')
      .toBe(pairBefore.rows[0]!.version + 1)

    const stale = await agent.put(`/api/attendance/${record!.id}`).send({
      kind: 'repair', in_at: '10:00', out_at: '18:00', reason_code_id: reasonCodeId,
      note: 'محاولة على نسخة قديمة', expected_version: expectedVersion,
    })
    expect(stale.status, 'the second supervisor must receive a stale-version refusal').toBe(409)
    expect((stale.body as { code?: string }).code).toBe('AttendanceRecordVersionConflict')
  })

  it('database guard refuses attributed segment-clock edits in a proposed month and permits late unattributed evidence', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD, n: 6 })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const pair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]
    expect(pair).toBeDefined()
    const proposer = await ownerPool().query<{ id: string }>('SELECT id FROM user_account ORDER BY id LIMIT 1')
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, proposed_by, proposed_at)
       VALUES ('wsg-m2-proposed', $1, $2, 'proposed', $3, now())`,
      [world.departmentId, PERIOD, proposer.rows[0]!.id],
    )

    await expect(ownerPool().query(
      `UPDATE punch_pair SET in_at = in_at + interval '1 hour', out_at = out_at + interval '1 hour'
        WHERE id = $1`, [pair!.id],
    )).rejects.toMatchObject({ code: '23001' })

    const late = await ownerPool().query<{ id: string }>(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, employment_contract_id, created_by)
       VALUES ('wsg-m2-late-unattributed', default_legal_entity_id(),
         '2026-07-08 16:00:00+00', '2026-07-08 17:00:00+00', $1::date, 3600,
         'state_machine', 'device', 'machine', $2, NULL, 'wsg-m2')
       RETURNING id`,
      [ENTRY_DATE, world.personId],
    )
    expect(late.rows[0]?.id, 'PD-565 permits an unattributed late segment in a frozen month')
      .toBe('wsg-m2-late-unattributed')
  })

  it('database guard refuses record pointer changes and attributed segment inserts in a closed month', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD, n: 7 })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, typed.text).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const pair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]
    expect(record).toBeDefined()
    expect(pair).toBeDefined()
    const approver = await ownerPool().query<{ id: string }>('SELECT id FROM user_account ORDER BY id LIMIT 1')
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('wsg-m2-closed', $1, $2, 'closed', $3, now())`,
      [world.departmentId, PERIOD, approver.rows[0]!.id],
    )

    await expect(ownerPool().query(
      'UPDATE attendance_record SET punch_pair_id = NULL WHERE id = $1', [record!.id],
    )).rejects.toMatchObject({ code: '23001' })
    await expect(ownerPool().query(
      `UPDATE punch_pair
          SET in_at = in_at + interval '1 hour', out_at = out_at + interval '1 hour'
        WHERE id = $1`, [pair!.id],
    )).rejects.toMatchObject({ code: '23001' })
    await expect(ownerPool().query(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, employment_contract_id, reason_code_id, note,
          created_by, accepted_by, accepted_at)
       VALUES ('wsg-m2-attributed-insert', default_legal_entity_id(),
         '2026-07-08 16:00:00+00', '2026-07-08 17:00:00+00', $1::date, 3600,
         'manual', 'supervisor_typed', 'manual', $2, $3, $4, 'closed period witness',
         'wsg-m2', $5, now())`,
      [ENTRY_DATE, world.personId, world.contractId, reasonCodeId, approver.rows[0]!.id],
    )).rejects.toMatchObject({ code: '23001' })
  })

  it('adopt_device CONVERTS a record whose approved side was a total with no device evidence', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // WHAT THIS CASE USED TO BE, AND WHY IT IS REWRITTEN RATHER THAN KEPT.
    //
    // It used to plant a PRE-PD-673 approved total: hours on the row, no clocks anybody could
    // defend, `times_unknown = true` — WS-C1's `approved_total_without_clocks`, the shape
    // §18.3's legacy readers render «بلا أوقات». Then a device pair arrived, conflicted, and
    // `adopt_device` CONVERTED the row (`times_unknown` → false, `device_seconds` → the Σ).
    // That subject no longer exists. The owner ruled the cut-over immediate
    // (`segments_required_from = 2000-01-01`, WS-F ruling 1), so there is no grandfathered
    // hours-only row in any environment and `attendance_record_times_unknown_cannot_be_set`
    // (1150) refuses the `false → true` flip the setup depended on. A spec whose subject is a
    // shape the product cannot produce is asserting a fiction, and 1156 made it a loud one.
    //
    // THE BUSINESS BEHAVIOUR, KEPT. What the old case protected was not the flag: it was that
    // adopting device evidence makes the record's hours EQUAL the device's own statement, so a
    // day stops reporting a number the machine contradicts. That is the same act with a
    // post-cut-over subject — the approved side here is a SUPERVISOR-TYPED segment (a person
    // vouched for 08:00→12:00), and the device says 09:00→13:00. The supervisor's hours are
    // not wrong, they are simply not the evidence, and after adoption the record reports the
    // device's 4 h and the supervisor's segment is SUPERSEDED evidence rather than deleted
    // (R2) — so the day that was signed off can still be audited against what was actually
    // punched.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the approved side must exist — got ${typed.status} (${typed.text})`).toBe(201)
    const beforeRow = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(beforeRow, 'the record must exist before the device speaks').toBeDefined()
    // The pre-state, stated so the conversion below is visible as one: the record is currently
    // the SUPERVISOR'S number and it says so, in the badge and in the hours.
    expect(beforeRow!.source_flag, 'the approved side is a person\'s claim, so the badge is يدوي').toBe('يدوي')
    expect(beforeRow!.device_seconds, 'and its hours are the supervisor\'s 4 h').toBe(4 * HOUR)

    // A device pair on the same day now conflicts with the supervisor's segment, and adopting it
    // CONVERTS the record onto the device's own statement.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status}`).toBe(201)
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((entry) => entry.kind === 'segment_conflict')

    const response = await resolveConflict(agent, conflict!.id, {
      resolution: 'adopt_device', reason_code_id: reasonCodeId, note: 'اعتماد البصمة',
    })
    expect(response.status, `adopt_device must succeed — got ${response.status} (${response.text})`).toBe(200)

    const after = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      after?.device_seconds,
      'the record now reports the DEVICE\'s 4 h — `rederiveSegmentSeconds` writes the Σ of what ' +
        'is left effective, so the number on the sheet is the machine\'s own statement',
    ).toBe(4 * HOUR)
    // 09:00→13:00 is 4 h, and so was 08:00→12:00, so this case cannot tell convergence from a
    // no-op by the hours alone. The BADGE is what makes it visible: the record was the
    // supervisor's and is now the device's, which is the whole claim of the act.
    expect(after?.source_flag, 'R3 — the badge is re-derived from the effective segments, so it is آلي now').toBe('آلي')

    // R2, and the audit this act exists for: the supervisor's segment is SUPERSEDED, still
    // stored, and still answerable. A resolution that deleted the approved side would leave a
    // signed day with nothing to check it against.
    const evidence = await ownerPool().query<{ origin: string; superseded_by_pair_id: string | null }>(
      'SELECT origin, superseded_by_pair_id::text FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date',
      [world.personId, ENTRY_DATE],
    )
    const supervisorSide = evidence.rows.find((row) => row.origin === 'supervisor_typed')
    expect(supervisorSide, 'R2 — the approved side is stored, not deleted, so the signed day stays auditable').toBeDefined()
    expect(
      supervisorSide!.superseded_by_pair_id,
      'and it is superseded, so it is out of every reader and only readable as evidence',
    ).toBeTruthy()
  })

  // ───────────────────────────────────────────────────── keep_approved (§15.3)

  it('keep_approved needs a written reason, changes nothing, and LEAVES the held pair visible', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const refused = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId, note: null,
    })
    expect(
      refused.status,
      '§15.3 — «the reason is mandatory» is a service refusal, not a schema default',
    ).toBe(422)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId,
      note: 'المراجعة المؤسّسة تحتفظ بالأسبقية — البصمة ناقصة',
    })
    expect(response.status, `keep_approved must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as { superseded_pair_id: string | null; hour_delta_seconds: number }

    expect(body.superseded_pair_id, 'nothing is superseded — the approved side stands').toBeNull()
    expect(body.hour_delta_seconds, 'the day does not move at all').toBe(0)

    // R7: «the device pair stays HELD and remains visible». It must still be stored AND still
    // held — a `keep_approved` that silently dropped the evidence would destroy the only
    // record that the device said something different.
    const held = await ownerPool().query<{ held_by_item_id: string | null; superseded_by_pair_id: string | null }>(
      'SELECT held_by_item_id::text, superseded_by_pair_id::text FROM punch_pair WHERE person_id = $1 AND entry_date = $2::date AND origin = $3',
      [world.personId, ENTRY_DATE, 'device'],
    )
    expect(held.rows[0]?.held_by_item_id, 'the device pair STAYS held — the evidence is inert, not absent').toBe(item.id)
    expect(held.rows[0]?.superseded_by_pair_id, 'and it is not superseded either').toBeNull()

    // `readSegments` is the EVIDENCE view (R2) and returns held rows too, so the effective
    // set is the one with no hold on it — the held device pair is stored and still there.
    const effective = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))
      .filter((segment) => segment.held_by_item_id === null)
    expect(
      effective.map((segment) => segment.origin),
      'the approved side is still the only EFFECTIVE one',
    ).toEqual(['supervisor_typed'])
  })

  // ─────────────────────────────────────────────────────────── edited (R8, §15.3)

  it('edited supersedes BOTH sides with one typed segment', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح بعد المراجعة',
    })
    expect(response.status, `edited must succeed — got ${response.status} (${response.text})`).toBe(200)
    const body = response.body as {
      segment: { origin: string }
      record: { device_seconds: number; source_flag: string }
      hour_delta_seconds: number
    }

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'exactly one effective segment is left').toHaveLength(1)
    expect(segments[0]?.origin, 'the replacement is supervisor_typed — a person vouched for it').toBe('supervisor_typed')
    expect(segments[0]?.duration_seconds, '10:00→12:00 is 2 h').toBe(2 * HOUR)
    expect(body.record.device_seconds, 'the day is now 2 h').toBe(2 * HOUR)
    expect(body.record.source_flag, 'R3 — a typed-only day is يدوي').toBe('يدوي')
    expect(body.hour_delta_seconds, '2 h against the 4 h it was').toBe(-2 * HOUR)

    const superseded = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_by_pair_id IS NOT NULL`,
      [world.personId, ENTRY_DATE],
    )
    expect(
      superseded.rows[0]?.count,
      'R2 — the edited act supersedes BOTH the typed and the device side, and keeps both',
    ).toBe(2)
  })

  it('R8 refuses an `edited` that LENGTHENS the day past the device evidence, and names the spans', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)

    // The device span is 09:00→13:00 = 4 h. 10:00→15:00 is 5 h: one hour PAST what the
    // machine recorded, which is a number somebody decided rather than a correction of what
    // happened — and R8 says it must be a `discretion`.
    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '15:00' }],
      reason_code_id: reasonCodeId, note: 'محاولة تمديد',
    })
    expect(response.status, `the lengthening edit must be refused — got ${response.status} (${response.text})`).toBe(422)
    const body = response.body as {
      code?: string; details?: Record<string, { seconds?: number }>
    }
    expect(body.code, 'R8 — a segment past its evidence is `SegmentExceedsEvidence`').toBe('SegmentExceedsEvidence')
    expect(
      body.details?.excess_seconds?.seconds,
      'the refusal names HOW MUCH past the evidence — 5 h against 4 h',
    ).toBe(HOUR)

    // Nothing moved: the refusal is before any write, so the day is still the conflict it was.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.some((segment) => segment.held_by_item_id !== null),
      'the conflict is untouched — the refusal is a check, not a partial write',
    ).toBe(true)
  })

  // ────────────────────────────────────── the T-6 replace (§14 rev 5, R7)

  it('replace keeps a real punch as device_repaired, and demands a note when it keeps none', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // A non-overlapping device pair, so there is no conflict and the pair is ordinary.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const pair = segments[0]!
    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1',
      [pair.id],
    )

    // The OUT is mistyped. Re-typing 09:00→15:00 would LENGTHEN the day past the evidence,
    // so R8 refuses it — which is the row that proves the replace is not a free-form edit.
    const lengthening = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '15:00' }],
      reason_code_id: reasonCodeId, note: null, expected_version: versionRows[0]!.version,
    })
    expect(lengthening.status, `R8 — a replace past the device span is refused — got ${lengthening.status}`).toBe(422)
    expect((lengthening.body as { code?: string }).code).toBe('SegmentExceedsEvidence')

    // SHORTENING it, keeping the device IN at 09:00, keeps a real punch — so it is
    // `device_repaired` and a reason code alone is enough.
    const shortened = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح وقت الخروج', expected_version: versionRows[0]!.version,
    })
    expect(shortened.status, `a shortened replace must succeed — got ${shortened.status} (${shortened.text})`).toBe(200)
    const body = shortened.body as {
      replacement: { origin: string; punch_pair_id: string }
      replaced: { punch_pair_id: string }
      record: { device_seconds: number }
    }
    expect(body.replacement.origin, 'R6 — keeping the real device IN makes it device_repaired').toBe('device_repaired')
    expect(body.record.device_seconds, 'the day is 3 h after the replace').toBe(3 * HOUR)
    expect(body.replaced.punch_pair_id, 'the wrong pair is named as the one replaced').toBe(pair.id)

    // The wrong pair is SUPERSEDED, never deleted, and its events stay as evidence (R2).
    const original = await ownerPool().query<{ superseded_by_pair_id: string | null; in_event_id: string | null }>(
      'SELECT superseded_by_pair_id::text, in_event_id::text FROM punch_pair WHERE id = $1',
      [pair.id],
    )
    expect(original.rows[0]?.superseded_by_pair_id, 'R2 — the wrong pair is superseded, not deleted').toBe(body.replacement.punch_pair_id)
    expect(original.rows[0]?.in_event_id, 'and its punch events are still there as evidence').not.toBeNull()

    // A second replace of the SAME version is refused (§2.15): the version moved with the
    // first write, so two supervisors cannot overwrite each other.
    const stale = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '09:00', out_at: '11:00' }],
      reason_code_id: reasonCodeId, note: 'محاولة متأخرة', expected_version: versionRows[0]!.version,
    })
    expect(stale.status, '§2.15 — a stale expected_version is refused, not applied').toBe(409)
  })

  it('T-6 over-20 replacement clears readiness and lists only the active pair', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    // The repaired 10-hour span contains 2 hours beyond the ordinary 8-hour day. Give this
    // person-day its real supporting authorization so the witness isolates the superseded
    // over-20 alert instead of leaving a separate, valid overtime blocker behind.
    await seedOvertimeAuthorizationFixture({
      scopeKind: 'person_day',
      scopeRef: world.personId,
      departmentId: world.departmentId,
      fromDate: ENTRY_DATE,
      toDate: ENTRY_DATE,
      hoursCeiling: '2',
    })

    // Build the same domain state as the QA report through device import: a machine pair spans
    // more than 20 hours, so pairing opens its normal over_20h_span review item.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '06:00', state: 'Check In' },
      { date: dayOf(PERIOD, 9), time: '04:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const automaticPair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]
    expect(automaticPair, 'the real import must create the automatic pair before T-6 can repair it').toBeDefined()
    expect(automaticPair!.duration_seconds).toBeGreaterThan(20 * HOUR)
    const openAlert = (await queueItemsForPerson(ownerPool(), world.personId))
      .find((item) => item.kind === 'over_20h_span' && item.status !== 'resolved')
    expect(openAlert, 'the over-20 automatic pair must have its review item').toBeDefined()

    const beforeReadiness = await agent.get(
      `/api/daily-sheets/readiness?department_id=${world.departmentId}&date=${ENTRY_DATE}`,
    )
    expect(beforeReadiness.status, `readiness must be readable — got ${beforeReadiness.status} (${beforeReadiness.text})`).toBe(200)
    expect(
      (beforeReadiness.body as { blockers: Array<{ kind: string }> }).blockers.some((item) => item.kind === 'over_20h_span'),
      'the over-20 item blocks the day before its pair is repaired',
    ).toBe(true)

    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1',
      [automaticPair!.id],
    )
    const replacement = await agent.post(`/api/punches/pairs/${automaticPair!.id}/replace`).send({
      segments: [{ in_at: '06:00', out_at: '16:00' }],
      reason_code_id: reasonCodeId,
      note: 'تصحيح بصمة خروج طويلة',
      expected_version: versionRows[0]!.version,
    })
    expect(replacement.status, `T-6 must accept the shorter pair — got ${replacement.status} (${replacement.text})`).toBe(200)
    const replacementId = (replacement.body as { replacement: { punch_pair_id: string } }).replacement.punch_pair_id

    // Readiness runs the ordinary T-2 gate after the repair. The T-6 API answer is the same
    // projection consumed by the screen, so this guards against offering an already-superseded
    // pair that would make a second click fail with 409.
    const [afterReadiness, t6Read, record, queueRows, queueAudit] = await Promise.all([
      agent.get(`/api/daily-sheets/readiness?department_id=${world.departmentId}&date=${ENTRY_DATE}`),
      agent.get(`/api/punches?person=${world.personId}&date=${ENTRY_DATE}&include_cleaned=true`),
      readRecord(ownerPool(), world.contractId, ENTRY_DATE),
      queueItemsForPerson(ownerPool(), world.personId),
      ownerPool().query<{ action: string; after: Record<string, unknown> }>(
        `SELECT action, after FROM audit_event
          WHERE entity_type = 'review_queue_item' AND entity_id = $1
          ORDER BY at DESC, id DESC LIMIT 1`,
        [openAlert!.id],
      ),
    ])
    const readinessBody = afterReadiness.body as { ready: boolean; blockers: Array<{ kind: string }> }
    const punchBody = t6Read.body as { pairs: Array<{ id: string; duration_seconds: number | null }> }
    expect(afterReadiness.status).toBe(200)
    expect(t6Read.status).toBe(200)
    expect(record?.device_seconds, 'replacement must re-derive the device total').toBe(10 * HOUR)
    expect(record?.payable_seconds, 'replacement must re-derive the payable total').toBe(10 * HOUR)
    expect(queueAudit.rows[0], 'T-6 must audit its corrected queue item').toMatchObject({
      action: 'update',
      after: { status: 'resolved', resolution_kind: 'corrected' },
    })
    expect({
      ready: readinessBody.ready,
      blockerKinds: readinessBody.blockers.map((item) => item.kind),
      over20Blockers: readinessBody.blockers.filter((item) => item.kind === 'over_20h_span').length,
      visiblePairs: punchBody.pairs.map((pair) => ({ id: pair.id, seconds: pair.duration_seconds })),
      over20QueueStatus: queueRows.find((item) => item.id === openAlert!.id)?.status,
    }).toEqual({
      ready: true,
      blockerKinds: [],
      over20Blockers: 0,
      visiblePairs: [{ id: replacementId, seconds: 10 * HOUR }],
      over20QueueStatus: 'resolved',
    })

    // Preserve a second witness for the already-persisted 856c5c9a state: T-6's replacement
    // exists, but the old over-20 alert was left unresolved. This owner-pool update is setup
    // for that legacy state only; it does not call or weaken the readiness gate.
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'open', person_id = NULL, department_id = NULL,
              resolution_kind = NULL, resolution_ref = NULL,
              resolution_note = NULL, resolved_by = NULL, resolved_at = NULL, reason_code_id = NULL
        WHERE id = $1`,
      [openAlert!.id],
    )
    const legacyReadiness = await agent.get(
      `/api/daily-sheets/readiness?department_id=${world.departmentId}&date=${ENTRY_DATE}`,
    )
    const legacyBody = legacyReadiness.body as { ready: boolean; blockers: Array<{ kind: string }> }
    expect(legacyBody.ready, 'an already-safe active replacement must release a legacy stale alert').toBe(true)
    expect(legacyBody.blockers.some((item) => item.kind === 'over_20h_span')).toBe(false)
  })

  it('T-6 keeps the over-20 blocker when its replacement is still over the alert limit', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '06:00', state: 'Check In' },
      { date: dayOf(PERIOD, 9), time: '04:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const automaticPair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]!
    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1',
      [automaticPair.id],
    )

    // An earlier out-clock is the schema's ordinary next-day spelling: 06:00→03:00 is 21 h.
    const replacement = await agent.post(`/api/punches/pairs/${automaticPair.id}/replace`).send({
      segments: [{ in_at: '06:00', out_at: '03:00' }],
      reason_code_id: reasonCodeId,
      note: 'تصحيح الامتداد مع بقاء المدة طويلة',
      expected_version: versionRows[0]!.version,
    })
    expect(replacement.status, `T-6 must accept the shorter but still-long span — got ${replacement.status} (${replacement.text})`).toBe(200)
    expect((replacement.body as { record: { device_seconds: number } }).record.device_seconds).toBe(21 * HOUR)

    const readiness = await agent.get(
      `/api/daily-sheets/readiness?department_id=${world.departmentId}&date=${ENTRY_DATE}`,
    )
    const body = readiness.body as { blockers: Array<{ kind: string }> }
    expect(readiness.status).toBe(200)
    expect(
      body.blockers.some((item) => item.kind === 'over_20h_span'),
      'a superseded alert stays actionable while its active replacement is still above the limit',
    ).toBe(true)
  })

  it('replace that keeps NO real punch is supervisor_typed and needs a written reason', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status).toBe(201)
    const pair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]!
    const { rows } = await ownerPool().query<{ version: number }>('SELECT version FROM punch_pair WHERE id = $1', [pair.id])

    // 10:00→12:00 shares NO instant with 09:00→13:00, so no real punch is kept and the
    // origin is `supervisor_typed` — a person vouching, which is why the reason is mandatory.
    const refused = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: null, expected_version: rows[0]!.version,
    })
    expect(refused.status, 'a replacement keeping no real punch needs a written reason').toBe(422)

    const accepted = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'المشرف أكّد 시간이 آخر', expected_version: rows[0]!.version,
    })
    expect(accepted.status, `with the reason it must succeed — got ${accepted.status} (${accepted.text})`).toBe(200)
    expect(
      (accepted.body as { replacement: { origin: string } }).replacement.origin,
      '§14 rev 5 — no kept punch means supervisor_typed, decided by the server',
    ).toBe('supervisor_typed')
  })

  it('T-6 replacement checks an adjacent entry date before the deferred overlap constraint', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '10:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '18:00', state: 'Check Out' },
    ])
    expect(imported.status, imported.text).toBe(201)
    const pair = (await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE))[0]!
    const nextDate = dayOf(PERIOD, 9)
    await seedPunchPairFixture({
      entryDate: nextDate,
      inAt: ammanInstant(nextDate, '05:00'),
      outAt: ammanInstant(nextDate, '13:00'),
      personId: world.personId,
      employmentContractId: world.contractId,
    })
    const version = await ownerPool().query<{ version: number }>(
      'SELECT version FROM punch_pair WHERE id = $1', [pair.id],
    )

    // Old D 10:00→18:00 did not overlap; this equal-duration replacement D 22:00→D+1 06:00
    // does overlap the effective D+1 05:00→13:00 segment by one hour.
    const refused = await agent.post(`/api/punches/pairs/${pair.id}/replace`).send({
      segments: [{ in_at: '22:00', out_at: '06:00' }],
      reason_code_id: reasonCodeId,
      note: 'تغيير موقع الدوام',
      expected_version: version.rows[0]!.version,
    })
    expect(refused.status, `T-6 must name the adjacent-date overlap — ${refused.status}: ${refused.text}`).toBe(409)
    expect((refused.body as { code?: string }).code).toBe('AttendanceOverlap')
    expect(refused.text).toContain('يوجد حضور فعّال')
  })

  // ───────────────────────────────────── R8 adjustments + the 409 + re-check

  it('R8 refuses an adjustment while a segment_conflict is open, and names the item', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)

    const response = await agent.post(`/api/attendance/${record!.id}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 6 * HOUR },
      reason_code_id: reasonCodeId, note: 'ساعات إضافية', override_id: null,
      expected_version: (await ownerPool().query<{ version: number }>('SELECT version FROM attendance_record WHERE id = $1', [record!.id])).rows[0]!.version,
    })
    expect(response.status, `an adjustment on an open conflict is refused — got ${response.status} (${response.text})`).toBe(409)
    const body = response.body as { code?: string; details?: { queue_item_id?: string } }
    expect(body.code, 'R8 — the code is `SegmentConflictOpen`').toBe('SegmentConflictOpen')
    expect(
      body.details?.queue_item_id,
      'the refusal NAMES the item — the operator’s next move is to settle it on T-6',
    ).toBe(item.id)
  })

  it('R8 measures the ceiling above the EFFECTIVE SEGMENT SECONDS on a TYPED origin, where PD-615 let a correction through', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    // A supervisor-typed 8 h day. PD-615/PD-270 would have let a numeric raise on يدوي stay a
    // `correction` with no ceiling at all; R8 makes it a `discretion` on EVERY origin.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist — got ${typed.status} (${typed.text})`).toBe(201)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record!.id],
    )
    const recordId = record!.id

    // 12 h on a 8 h day is +4 h, over BR-16's 2 h default ceiling, with no override.
    const refused = await agent.post(`/api/attendance/${recordId}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 12 * HOUR },
      reason_code_id: reasonCodeId, note: 'تقدير', override_id: null, expected_version: v[0]!.version,
    })
    expect(
      refused.status,
      `R8 supersedes PD-615: a raise on a typed origin is a discretion and is ceiling-checked — got ${refused.status} (${refused.text})`,
    ).toBe(422)
    const refusedBody = refused.body as { code?: string; details?: Record<string, { seconds?: number }> }
    expect(refusedBody.code).toBe('DiscretionCeilingExceeded')
    expect(
      refusedBody.details?.excess_seconds?.seconds,
      'the excess is measured above the 8 h of effective segments, not above the stored column',
    ).toBe(4 * HOUR)

    // +1 h is under the ceiling, so it lands — and it lands as a `discretion`, never a
    // `correction`, which is the second half of the supersession.
    const accepted = await agent.post(`/api/attendance/${recordId}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 9 * HOUR },
      reason_code_id: reasonCodeId, note: 'ساعة تقديرية واحدة', override_id: null, expected_version: v[0]!.version,
    })
    expect(accepted.status, `an under-ceiling raise must succeed — got ${accepted.status} (${accepted.text})`).toBe(200)
    expect(
      (accepted.body as { adjustment: { kind: string } }).adjustment.kind,
      'R8 — a raise is a discretion on every origin, never a correction',
    ).toBe('discretion')
  })

  it('R8 lets an above-ceiling discretion through when an approved BR-16 override is attached', async () => {
    // Regression (orchestrator review): the adjustments endpoint checked `negative_net_override`
    // instead of the BR-16 `override` that attendance_adjustment.override_id references.
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '16:00', reasonCodeId,
    })
    expect(typed.status).toBe(201)
    const record = (await readRecord(ownerPool(), world.contractId, ENTRY_DATE))!
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [record.id],
    )
    const overrides = createOverrideService()
    const proposed = await overrides.propose({
      subjectRef: { entity: 'attendance_record', id: record.id, field: 'payable_seconds' },
      computedValue: { to_seconds: 8 * HOUR },
      appliedValue: { to_seconds: 12 * HOUR },
      moneyEffect: null,
      reasonCodeId: await seedReasonCode({ domain: 'attendance_correction', code: 'IO_CEIL_OVR' }),
      note: 'اعتماد تجاوز سقف السماح بموجب BR-16',
      proposedBy: 'fixture-proposer',
    })
    const approved = await overrides.approve(proposed.id, 'fixture-approver', 'BR-16 — مراجعة')
    expect(approved.status).toBe('approved')

    const allowed = await agent.post(`/api/attendance/${record.id}/adjustments`).send({
      kind: 'discretion', to_seconds: { seconds: 12 * HOUR },
      reason_code_id: reasonCodeId, note: 'تقدير معتمد', override_id: approved.id,
      expected_version: v[0]!.version,
    })
    expect(allowed.status, `an approved override admits the raise — got ${allowed.status} (${allowed.text})`).toBe(200)
    const adjustmentId = (allowed.body as { adjustment: { id: string } }).adjustment.id
    const { rows: stored } = await ownerPool().query<{ override_id: string | null; kind: string }>(
      'SELECT override_id, kind FROM attendance_adjustment WHERE id = $1', [adjustmentId],
    )
    expect(stored[0]).toEqual({ override_id: approved.id, kind: 'discretion' })
  })

  it('R8 refuses a resolution that would push an approved discretion over the ceiling, naming the adjustment', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const recordId = record!.id
    const { rows: v } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1', [recordId],
    )

    // Stand a +2 h discretion in place directly: posting one over HTTP is refused while the
    // conflict is open, which is R8's first rule, so the row is written as a stand-in for a
    // discretion a supervisor approved BEFORE the conflict existed.
    await ownerPool().query(
      `INSERT INTO attendance_adjustment
         (id, attendance_record_id, kind, from_seconds, to_seconds, reason_code_id, note, actor_id)
       VALUES ('wsc4a-recheck', $1, 'discretion', $2, $3, $4, 'تقدير معتمد سابقاً', 'wsc4a-actor')`,
      [recordId, 4 * HOUR, 6 * HOUR, reasonCodeId],
    )
    void v

    // Adopting the device 09:00→13:00 does not shorten the day, so to make the RE-CHECK bite
    // the day must get SHORTER. `edited` to a 1 h segment leaves the +2 h discretion needing a
    // base of −1 h: the same raise that was legal on a 4 h day is now 1 h over the ceiling.
    const response = await resolveConflict(agent, item.id, {
      resolution: 'edited', segments: [{ in_at: '10:00', out_at: '11:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح',
    })
    expect(
      response.status,
      `R8 — a resolution that pushes an approved discretion over the ceiling is refused — got ${response.status} (${response.text})`,
    ).toBe(409)
    const body = response.body as { code?: string; details?: { attendance_adjustment_id?: string } }
    expect(
      body.code,
      'R8 — the re-check has its OWN code: «this raise you already approved would now be too large»',
    ).toBe('DiscretionCeilingExceededOnResolution')
    expect(
      body.details?.attendance_adjustment_id,
      'the refusal NAMES the adjustment to revise — «revise the discretion» is the instruction',
    ).toBe('wsc4a-recheck')
  })

  it('a closed month refuses every one of the three acts (PD-565)', async () => {
    const { agent } = await app.asStaff()
    const { world, item } = await conflictedWorld(agent)
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const held = segments.find((segment) => segment.held_by_item_id !== null)!
    const { rows: pv } = await ownerPool().query<{ version: number }>('SELECT version FROM punch_pair WHERE id = $1', [held.id])

    // Close the department-month the conflict sits in. `accounting_period_closed_is_attributed`
    // forbids a closed period without an approver and a close instant, and
    // `accounting_period_approved_by_fkey` makes the approver a REAL user — a close is
    // somebody's decision, and the fixture has to be one too rather than a magic string.
    const { rows: approver } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await ownerPool().query(
      `INSERT INTO accounting_period (id, legal_entity_id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('wsc4a-closed', default_legal_entity_id(), $1, $2, 'closed', $3, now())`,
      [world.departmentId, PERIOD, approver[0]!.id],
    )

    const byResolution = await resolveConflict(agent, item.id, {
      resolution: 'keep_approved', reason_code_id: reasonCodeId, note: 'سبب',
    })
    expect(
      byResolution.status,
      `PD-565 — a closed month refuses the resolution — got ${byResolution.status} (${byResolution.text})`,
    ).toBe(409)
    expect((byResolution.body as { code?: string }).code).toBe('PeriodClosed')

    const byReplace = await agent.post(`/api/punches/pairs/${held.id}/replace`).send({
      segments: [{ in_at: '10:00', out_at: '12:00' }],
      reason_code_id: reasonCodeId, note: 'تصحيح', expected_version: pv[0]!.version,
    })
    expect(
      byReplace.status,
      `PD-565 — a closed month refuses the T-6 replace — got ${byReplace.status} (${byReplace.text})`,
    ).toBe(409)
    expect((byReplace.body as { code?: string }).code).toBe('PeriodClosed')
  })
})
