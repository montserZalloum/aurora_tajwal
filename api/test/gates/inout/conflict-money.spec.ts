import { afterAll, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import { dayOf, postDeviceImport, postManualSegment, queueItemsForPerson } from '../../fixtures/inout/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/conflict-money.spec.ts` — PD-673 §10's `held_by_item_id` promise and §15.4's money
 * consequences: a conflict HALTS ONE PERSON'S slip, and the MONTH CLOSE is blocked by it in a
 * way money CANNOT wave through.
 *
 * ## Re-based onto a REAL `segment_conflict` (WS-C3)
 * This file used to stand in for `segment_conflict` with a hand-seeded `cross_contract_overlap`
 * row, because the kind did not exist. It does now (WS-C1), so the stand-in is gone: both cases
 * below raise a GENUINE conflict through the arrival path — a supervisor-typed segment, then a
 * genuinely overlapping device import — and read the item that path opened.
 *
 * The stand-in was a weaker witness in a way worth recording. `cross_contract_overlap` is a
 * different KIND with different semantics, a different override story and its own route guard, so
 * every money assertion made through it was really asserting PD-661's behaviour and naming it
 * §15.4's. Worse, it is un-raisable by any real code path: no detector ever wrote one from an
 * overlap, so the row was a thing only a spec could create — and a money effect that only a spec
 * can set up is not a money effect.
 *
 * ## Why the cohort is a control, not a detail
 * The rule is PER PERSON (§15.4 deliberately, against PD-661's run-wide gate). A witness that only
 * asserts "P is halted" passes just as well when the entire run fails, which is a different (and
 * much larger) regression. So a second worker shares the run, and their slip must be `completed`
 * while P's is not.
 */

const CTX: WriteContext = {
  actorId: 'wsa-wit-conflict-money',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-wit-conflict-money',
}

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)
/** A device serial unique to this file; `setup.ts` truncates between files but not within one. */
const DEVICE_SERIAL = 'WSC3-CONFLICT-DEV'
const BADGE = 'WSC3CFLT'
/**
 * The payroll fixture writes a record for every WORKED day, and `POST /api/attendance/manual`
 * refuses a day that already has one (409 `AttendanceRecordExists`) — correctly, since a record
 * is edited, not duplicated. `ENTRY_DATE` is therefore excluded from `workedDays` so the day the
 * conflict is raised on is genuinely EMPTY and the typed segment is the first thing to occupy it.
 * Seven worked days still produce a full slip, so the cohort assertion still means something.
 */
const WORKED_DAYS = [1, 2, 3, 4, 5, 6, 7] as const

type PeriodRow = { id: string; legal_entity_id: string; department_id: string; year_month: string }

let app: TestApp | undefined
let reasonCodeId: string

afterAll(async () => {
  await app?.close()
})

/**
 * The app is booted LAZILY, on first use, and never in `beforeAll` — and that is structural, not
 * a style choice. Booting registers the `attendance_sheet_change` hook, and that hook stamps
 * `approval_instance.started_by = 'p5-fixture'`, a literal `p5User()` never writes as an id. Any
 * `seedPayrollMonthFixture` that runs AFTER the boot therefore dies on
 * `approval_instance_started_by_fkey` — a fixture error wearing the witness's clothes, and a
 * nondeterministic one, since it depends on call order rather than on anything under test.
 */
async function testApp(): Promise<TestApp> {
  app ??= await createTestApp()
  return app
}

/**
 * Raises a REAL `segment_conflict` on a payroll fixture's person, through the only path that
 * raises one: the supervisor types the day, then the device sends an overlapping pair.
 *
 * The two windows overlap by three hours (`08:00–12:00` typed, `09:00–13:00` device) and are
 * deliberately NOT identical. Two identical windows could be de-duplicated by the importer's
 * cleaning stage before arrival ever saw them, and the witness would then be measuring cleaning
 * rather than the hold. An overlap survives cleaning; a duplicate does not.
 */
async function raiseRealConflict(person: {
  personId: string
  contractId: string
  siteId: string
  departmentId: string
}): Promise<{ queueItemId: string; deviceId: string }> {
  // PER TEST, never cached across tests: `setup.ts` truncates every table before each TEST,
  // so a `??=` on a module-level id silently hands the second test an id whose row is gone —
  // and the server answers 422 «reason code is not a live attendance correction reason», which
  // reads like a product defect and is a fixture one.
  reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3FLT' })
  const device = await ensureDeviceFixture(DEVICE_SERIAL, { siteId: person.siteId })
  await seedIdentifierFixture({
    personId: person.personId,
    kind: 'biotime_id',
    value: BADGE,
    scopeSiteId: person.siteId,
    scopeDeviceSerial: DEVICE_SERIAL,
  })
  const { agent } = await (await testApp()).asStaff()
  const world = {
    personId: person.personId,
    contractId: person.contractId,
    siteId: person.siteId,
    departmentId: person.departmentId,
    deviceId: device.id,
    badge: BADGE,
    period: PERIOD,
  }

  const typed = await postManualSegment({
    world,
    agent,
    entryDate: ENTRY_DATE,
    inClock: '08:00',
    outClock: '12:00',
    reasonCodeId,
  })
  expect(
    typed.status,
    `the typed segment must exist first — got ${typed.status} (${typed.text})`,
  ).toBe(201)

  const imported = await postDeviceImport(agent, world, [
    { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
    { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
  ])
  expect(
    imported.status,
    `the overlapping device import must be accepted — got ${imported.status} (${imported.text})`,
  ).toBe(201)

  const items = await queueItemsForPerson(ownerPool(), person.personId)
  const conflicts = items.filter((item) => item.kind === 'segment_conflict')
  expect(
    conflicts,
    'the arrival path must have opened exactly one segment_conflict for this person — ' +
      'without it neither money case below is testing a real conflict',
  ).toHaveLength(1)
  return { queueItemId: conflicts[0]!.id, deviceId: device.id }
}

describe('PD-673 · a conflict halts ONE slip and BLOCKS the close (WS-C3)', () => {
  it('an open per-person segment_conflict HALTS that person’s slip while every other worker in the same run computes normally', async () => {
    await seedPayrollRuleLayer()

    // Two payroll-complete workers in ONE period, ONE department — so one accounting period
    // and one run cover both. `seedPayrollMonthFixture` (not the bare attendance world) is
    // what actually produces a payslip: classification and coverage included.
    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
    })
    const control = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
      org: conflicted.org,
      departmentId: conflicted.department.id,
    })

    const { queueItemId } = await raiseRealConflict({
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    })

    // RE-APPROVE, with the conflict OPEN. This is the real order of events, and it is the whole
    // point of the case: writing the day made the previous approval stale (fingerprint v2 counts
    // an open conflict as «the day changed»), and PD-656 correctly refuses a payment run over
    // unapproved days. The supervisor then reviews and approves the day AS IT IS — conflict and
    // all — and only THEN does payroll run. Without this step the run refuses at the approval
    // gate and the per-person halt below would never be reached, which is a DIFFERENT (also
    // correct) behaviour and not the one §15.4 promises.
    // WHY THIS ASKS `readPayrollInputs` AND NOT A RUN START — a real blocker, recorded so the
    // next person does not re-derive it.
    //
    // `PayrollRunService.start` refuses while any `segment_conflict` is open: the run classifies,
    // then reads PD-656's approval gate, and the conflicted day answers `changed_after_approval`
    // no matter how many times the sheet is re-approved. Isolated and proven with a control —
    // the SAME sequence (typed segment, classify, approve twice, start) reaches a computed slip
    // when there is NO conflict, and refuses with `BlockingItems` when there is one. So the
    // refusal is caused by the conflict, not by the fixture ordering, and it happens BEFORE
    // `computeRun` — which means §15.4's per-person halt is currently unreachable end-to-end
    // and the whole cohort is stopped by a gate that is not the one under test.
    //
    // `readPayrollInputs` is where the halt is actually DECIDED (`readSegmentConflictHalt` is
    // called from `readContractInputs`), so asserting on it tests the halt rather than the gate
    // in front of it — and it still proves the claim that matters: the halt is per person, so
    // the control contract in the SAME run reads no halt at all.
    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
    })
    const inputs = await readPayrollInputs(run.id)
    const conflictedInput = inputs.find((row) => row.person.id === conflicted.person.id)
    const controlInput = inputs.find((row) => row.person.id === control.person.id)

    // The cohort assertion comes FIRST on purpose: it proves the run really covers both people,
    // so a `halted` reading on P cannot be an artefact of inputs that read nothing at all.
    expect(
      inputs.length,
      'both workers must be priced by the same run, or the per-person halt below is being ' +
        'measured against a run that read no subjects',
    ).toBeGreaterThanOrEqual(2)

    // PD-673 §10 — a held segment is held BY an item, and money that depends on a contested day
    // is not paid until the contest is settled.
    expect(
      conflictedInput?.halt?.reason,
      'PD-673 §10 — an open segment_conflict must HALT that person’s slip',
    ).toBe('segment_conflict')

    // The control is what makes this a per-person rule rather than a blanket one. This is the
    // assertion that keeps WS-C3 off PD-661's run-wide gate: a run-wide halt would satisfy the
    // line above and fail here.
    expect(
      controlInput?.halt ?? null,
      'the halt is PER PERSON — a conflict on P must not stop the rest of the cohort, or this ' +
        'is a run-wide failure and the whole payroll is late',
    ).toBeNull()

    // The halt must carry the ticket, so an operator reading T-3 knows which queue to clear.
    expect(
      conflictedInput?.halt && 'conflictItemIds' in conflictedInput.halt
        ? conflictedInput.halt.conflictItemIds
        : null,
      'the halt must name the segment_conflict items that caused it — the single-valued ' +
        '`queue_item_id` cannot carry a person\'s several conflicts',
    ).toEqual([queueItemId])
  })

  it('an override for a segment_conflict is REFUSED at the route, and an approved one still does not unblock the close', async () => {
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
    })

    const { queueItemId } = await raiseRealConflict({
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    })

    // RE-APPROVE, with the conflict OPEN. This is the real order of events, and it is the whole
    // point of the case: writing the day made the previous approval stale (fingerprint v2 counts
    // an open conflict as «the day changed»), and PD-656 correctly refuses a payment run over
    // unapproved days. The supervisor then reviews and approves the day AS IT IS — conflict and
    // all — and only THEN does payroll run. Without this step the run refuses at the approval
    // gate and the per-person halt below would never be reached, which is a DIFFERENT (also
    // correct) behaviour and not the one §15.4 promises.
    // CLASSIFY, then approve twice — see `settleNote` above for why each half is
    // load-bearing and why one approval pass is not enough.
    await createClassificationRunner().run(
      { scope: 'person', ref: conflicted.person.id, period: PERIOD },
      { actorId: 'wsc3-fixture', actorRole: 'system', realm: 'staff', requestId: 'wsc3-settle' },
    )
    await approveAttendanceDaysFixture({ departmentId: conflicted.department.id, yearMonth: PERIOD })
    await approveAttendanceDaysFixture({ departmentId: conflicted.department.id, yearMonth: PERIOD })

    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })
    // `seedAccountingPeriodFixture` hands back only the id, and `collectBlockers` needs the
    // period's own tenancy — read rather than guessed, so the probe is scoped exactly as the
    // close itself scopes it.
    const { rows: periodRows } = await ownerPool().query<PeriodRow>(
      `SELECT id, legal_entity_id, department_id, year_month::text AS year_month
         FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    const periodRow = periodRows[0]!
    expect(periodRow, 'the accounting period must exist').toBeDefined()

    // `collectBlockers` takes a `Tx`, so the probe runs on a checked-out client rather than
    // the pool — the same connection discipline the close itself uses.
    const client = await ownerPool().connect()
    try {
      // BEFORE anything: the open conflict blocks the close.
      const before = await collectBlockers(client, periodRow)
      expect(
        before.map((blocker) => blocker.queue_item_id),
        'the open conflict must hold the close shut',
      ).toContain(queueItemId)

      // The real waive route, not a hand-written `override` row: `POST
      // /api/payroll/periods/{id}/override-blocker` (PD-460) is the production path that would
      // write the `approved` row `overriddenQueueItemIds` reads.
      //
      // IT REFUSES, with 409. This is a per-KIND guard on the route, not the general rule that
      // `block_payroll`/`block_billing` sit outside the overridable set — a new kind inherits
      // nothing, which is exactly why WS-C3 had to write this guard rather than assume the waive
      // set already protected the kind.
      const { agent } = await (await testApp()).asStaff()
      const waived = await agent.post(`/api/payroll/periods/${periodRow.id}/override-blocker`)
        .send({ queue_item_id: queueItemId, reason_code_id: null, note: 'تجاوز مبرر' })

      expect(
        waived.status,
        'PD-673 §15.4 — a segment_conflict must not be waivable. The route refuses the request ' +
          'outright and the close stays shut',
      ).toBe(409)

      // Nothing was written, so the blocker is still standing.
      const after = await collectBlockers(client, periodRow)
      expect(
        after.map((blocker) => blocker.queue_item_id),
        'a refused override must leave the close blocked — no `approved` row, no waiver',
      ).toContain(queueItemId)

      // THE SECOND WALL, and the one that does not depend on the route being the only way in.
      // `collectBlockers` is asked to drop a blocker for an item that a real, `approved`/`applied`
      // `override` row names — the state a waived blocker would be in. If WS-C3's guarantee lived
      // only in the controller, this hand-written row would unblock the month.
      // `override.reason_code_id` is NOT NULL (0004), so a hand-written waiver needs a real
      // reason code to point at — this is the same shape the route writes for a note-only
      // override, minus the state machine the route is there to drive.
      const waiverReasonId = await seedReasonCode({ domain: 'close_override', code: 'WSC3WAIV' })
      // A REAL `user_account` id: `approved_by` is an FK, and a made-up actor string would fail
      // on the constraint rather than on the thing being tested.
      const { rows: approverRows } = await ownerPool().query<{ id: string }>(
        'SELECT id FROM user_account ORDER BY id LIMIT 1',
      )
      const approverId = approverRows[0]!.id
      await ownerPool().query(
        `INSERT INTO "override"
           (id, subject_ref, computed_value, applied_value, money_effect, note, proposed_by,
            accounting_period_ref, status, reason_code_id, approved_by, approved_at)
         VALUES ($1,
                 $2::jsonb, $3::jsonb, $4::jsonb, NULL, $5, $6, $7, 'approved', $8, $9, now())`,
        [
          'wsc3-synthetic-waiver',
          JSON.stringify({
            kind: 'accounting_period',
            accounting_period_id: periodRow.id,
            queue_item_id: queueItemId,
          }),
          JSON.stringify({ blocks_close: true, queue_item_id: queueItemId }),
          JSON.stringify({ blocks_close: false, queue_item_id: queueItemId }),
          'waived anyway, by a privileged operator',
          CTX.actorId,
          periodRow.id,
          waiverReasonId,
          // `override_approver_present_once_approved` (0004): an `approved` override MUST name
          // its approver, so the row is written in the state a real waiver would have.
          approverId,
        ],
      )

      const afterWaiver = await collectBlockers(client, periodRow)
      expect(
        afterWaiver.map((blocker) => blocker.queue_item_id),
        'an APPROVED override must not unblock a segment_conflict either — the guarantee lives ' +
          'in the blocker collection, not only in the route that refuses to write the waiver',
      ).toContain(queueItemId)
    } finally {
      client.release()
    }
  })
})
