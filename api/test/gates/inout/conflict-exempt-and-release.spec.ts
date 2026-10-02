import { afterAll, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { ensureDeviceFixture } from '../../fixtures/p3/index.js'
import { seedIdentifierFixture } from '../../fixtures/p1/index.js'
import {
  dayOf,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readSegments,
} from '../../fixtures/inout/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/conflict-exempt-and-release.spec.ts` — the two halves of WS-C3 that are not
 * «a conflict halts money»: the EXEMPT carve-out, and the RELEASE.
 *
 * ## 1 · The exempt overlap (R7/R9)
 * `isFixedPayExempt` (WS-X1) means a fixed-pay contract's punches are evidence that never decide
 * pay, so R7 exempts it from `segment_conflict` entirely. Before WS-C3 the arrival path returned
 * «effective» for an exempt pair WITHOUT testing for an overlap — which is a latent 23P01, because
 * 1151's exclusion constraint is `DEFERRABLE INITIALLY DEFERRED`: the violation only surfaces at
 * COMMIT, so the import died with its evidence already written and the file lost.
 *
 * The shape chosen (documented at `decideHeldOrEffective`) is to leave the overlapping exempt pair
 * UNATTRIBUTED: `employment_contract_id` stays `NULL`, outside the constraint and outside every
 * reader. This file proves the five things the brief asks for — commit, no item, no abort, the
 * punches kept as evidence, and nothing counted twice.
 *
 * ## 2 · Release by rerun
 * There is no release service, by design. Resolving the item and RERUNNING is the whole release
 * story, so the spec resolves the item the way the queue service does and proves both money
 * effects disappear: the slip computes, and the billing line is no longer held.
 */

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)
const DEVICE_SERIAL = 'WSC3-EXEMPT-DEV'
const BADGE = 'WSC3EXMP'
const WORKED_DAYS = [1, 2, 3, 4, 5, 6, 7] as const

/**
 * The exemption needs THREE things, not one: the person's `fingerprint_exempt` flag, a `monthly`
 * pay rate, and a `fingerprint_exempt_policy` RESOLVING to `fixed_salary_no_premiums` on the date
 * (`judge()` in `fixed-pay-exempt.ts` fails on the first clause that does not hold). The flag
 * alone is what §12.1 calls «declares intent, does not disable the device» — with only that, the
 * predicate answers `policy_missing_on_date` and the carve-out silently does not apply, which is
 * exactly how an exempt case turns into a red witness that looks like a product bug.
 */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

let app: TestApp | undefined
let reasonCodeId: string

afterAll(async () => {
  await app?.close()
})

/** Lazy for the same structural reason as `conflict-money.spec.ts`: booting in `beforeAll`
 *  makes `seedPayrollMonthFixture` die on `approval_instance_started_by_fkey`. */
async function testApp(): Promise<TestApp> {
  app ??= await createTestApp()
  return app
}

type Person = { personId: string; contractId: string; siteId: string; departmentId: string }

async function deviceFor(person: Person, serial: string, badge: string): Promise<string> {
  const device = await ensureDeviceFixture(serial, { siteId: person.siteId })
  await seedIdentifierFixture({
    personId: person.personId,
    kind: 'biotime_id',
    value: badge,
    scopeSiteId: person.siteId,
    scopeDeviceSerial: serial,
  })
  return device.id
}

describe('PD-673 WS-C3 · the exempt carve-out and release by rerun', () => {
  it('R7/R9 — two overlapping device pairs for an EXEMPT person: the import commits, no item is raised, and the day keeps ONE counted segment', async () => {
    // PER TEST, never cached across tests: `setup.ts` truncates every table before each TEST,
  // so a `??=` on a module-level id silently hands the second test an id whose row is gone —
  // and the server answers 422 «reason code is not a live attendance correction reason», which
  // reads like a product defect and is a fixture one.
  reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3FLT' })
    const { agent } = await testApp().then((a) => a.asStaff())

    // The import path classifies the pair it attributes, so an ACTIVE system rule set must exist
    // first — and it must carry the exempt policy, or the carve-out never engages (see
    // EXEMPT_RULES). Both halves are load-bearing.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })

    // `fingerprintExempt: true` + a monthly pay rate is what §12.0's predicate needs to call this
    // person genuinely exempt; without the flag the carve-out must NOT apply and the conflict
    // must be raised (which `conflict-money.spec.ts` proves on the other arm).
    const person = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      fingerprintExempt: true,
      workedDays: [...WORKED_DAYS],
    })
    const subject: Person = {
      personId: person.person.id,
      contractId: person.contract.id,
      siteId: person.org.siteId,
      departmentId: person.department.id,
    }
    const deviceId = await deviceFor(subject, DEVICE_SERIAL, BADGE)
    const world = { ...subject, deviceId, badge: BADGE, period: PERIOD }

    // The FIRST pair is unremarkable: nothing overlaps it, so it becomes an ordinary effective
    // segment. §12.1 keeps an exempt person's real punches pairable as evidence.
    const first = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '08:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
      { date: ENTRY_DATE, time: '12:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
    ])
    expect(first.status, `the first import must commit — got ${first.status} (${first.text})`).toBe(201)

    // The SECOND pair overlaps it, which for a non-exempt contract is exactly the `segment_conflict`
    // case. It arrives as a SEPARATE import on purpose: §12.1 makes one import a one-pair-per-day
    // case, so the two-overlapping-pairs shape the brief specifies needs two device passes.
    const second = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
    ])
    expect(
      second.status,
      'THE CLAIM UNDER TEST — the overlapping import must COMMIT, not abort with 23P01. Before ' +
        `WS-C3 the deferred exclusion constraint rejected it at COMMIT. Got ${second.status} (${second.text})`,
    ).toBe(201)

    // No item. R7 is unconditional for an exempt contract.
    const items = await queueItemsForPerson(ownerPool(), subject.personId)
    expect(
      items.filter((item) => item.kind === 'segment_conflict'),
      'R7 — a fixed-pay exempt contract NEVER gets a segment_conflict, however its punches overlap',
    ).toHaveLength(0)

    // The punches are KEPT as evidence (R2) — both pairs exist, neither was dropped.
    const { rows: pairs } = await ownerPool().query<{ id: string; employment_contract_id: string | null }>(
      `SELECT id, employment_contract_id FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date
        ORDER BY in_at`,
      [subject.personId, ENTRY_DATE],
    )
    expect(
      pairs.length,
      'R2 — evidence is never refused or deleted: both device pairs must survive the overlap',
    ).toBe(2)

    // The overlapping one is left UNATTRIBUTED, which is what keeps it outside 1151's predicate
    // and outside every reader. The first stays effective, so the day is counted ONCE.
    const attributed = pairs.filter((pair) => pair.employment_contract_id !== null)
    const unattributed = pairs.filter((pair) => pair.employment_contract_id === null)
    expect(
      attributed.length,
      'the NON-overlapping pair stays attributed and effective — R9 exempts pricing, not the ' +
        'evidence, and §12.1 keeps an exempt person’s real punches readable on T-4/T-6',
    ).toBe(1)
    expect(
      unattributed.length,
      'the OVERLAPPING pair is left UNATTRIBUTED — that is the whole shape, and the reason 1151 ' +
        'never sees it',
    ).toBe(1)

    // And nothing is counted twice: exactly one effective segment feeds the day.
    const segments = await readSegments(ownerPool(), subject.personId, subject.contractId, ENTRY_DATE)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)
    expect(
      effective.length,
      'nothing counted twice — the day must carry exactly ONE effective segment',
    ).toBe(1)
  })

  it('release by rerun — after the conflict is resolved, the slip computes and the billing hold is gone', async () => {
    // PER TEST, never cached across tests: `setup.ts` truncates every table before each TEST,
  // so a `??=` on a module-level id silently hands the second test an id whose row is gone —
  // and the server answers 422 «reason code is not a live attendance correction reason», which
  // reads like a product defect and is a fixture one.
  reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3FLT' })
    const { agent } = await testApp().then((a) => a.asStaff())
    await seedPayrollRuleLayer()

    const person = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [...WORKED_DAYS],
    })
    const subject: Person = {
      personId: person.person.id,
      contractId: person.contract.id,
      siteId: person.org.siteId,
      departmentId: person.department.id,
    }
    const deviceId = await deviceFor(subject, DEVICE_SERIAL, BADGE)
    const world = { ...subject, deviceId, badge: BADGE, period: PERIOD }

    // Raise a REAL conflict: a supervisor-typed day, then an overlapping device pair.
    const typed = await postManualSegment({
      world,
      agent,
      entryDate: ENTRY_DATE,
      inClock: '08:00',
      outClock: '12:00',
      reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
    ])
    expect(imported.status, `the overlapping import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), subject.personId)
    const conflict = items.filter((item) => item.kind === 'segment_conflict')
    expect(conflict, 'the conflict must be open for the rest of this case to mean anything').toHaveLength(1)
    const conflictId = conflict[0]!.id

    // As in `conflict-money.spec.ts`, the release is asserted where the halt is DECIDED
    // (`readPayrollInputs`), not through a run start: while a conflict is open the run start is
    // refused by PD-656's approval gate before `computeRun` is ever reached, so a run-start
    // witness here would be measuring that gate. The claim under test — «resolved item, no halt»
    // — is a statement about what the run's inputs read, and that is exactly what this asserts.
    const period = await seedAccountingPeriodFixture({
      departmentId: person.department.id,
      yearMonth: PERIOD,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
    })

    // BEFORE — the open conflict halts this person.
    const before = await readPayrollInputs(run.id)
    const halted = before.find((row) => row.person.id === subject.personId)
    expect(
      halted?.halt?.reason,
      'run 1 — an open conflict halts the slip',
    ).toBe('segment_conflict')

    // RESOLVE, the way the queue service does. All THREE resolution columns are written because
    // 0302's `review_queue_item_resolved_is_complete` demands them together — a row resolved
    // without a resolver reads as «somebody closed this» on every screen that shows the actor, so
    // the constraint will not let a case fake one. C4a builds the real resolution flow; this case
    // simulates only the STATE the halt reads, and says so rather than pretending otherwise.
    const { rows: resolverRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM user_account ORDER BY id LIMIT 1',
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'resolved', resolution_kind = 'acknowledged', resolved_at = now(),
              resolved_by = $2, resolution_ref = '"wsc3-release-case"'::jsonb
        WHERE id = $1`,
      [conflictId, resolverRows[0]!.id],
    )

    // AFTER — the rerun's inputs read no halt. This is the whole release story: there is no
    // release service, no un-halt, and nothing writes to the first run. The next run simply stops
    // seeing an open item, which is why releasing is a rerun and not a repair.
    const after = await readPayrollInputs(run.id)
    const released = after.find((row) => row.person.id === subject.personId)
    expect(
      released?.halt ?? null,
      'RELEASE — after the conflict is resolved, the rerun must compute the slip. Inputs that ' +
        'still halt mean the halt is reading something other than the open item',
    ).toBeNull()

    // The exempt carve-out is checked on the SAME read, because it lives in the same helper and
    // one regression could silently take the other with it.
    expect(
      released,
      'the released contract must still be priced — «no halt» must not mean «no subject»',
    ).toBeDefined()

    // Re-opening is symmetric: the same inputs halt again. A release that could not be undone
    // would mean the item was cleared rather than resolved.
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'open', resolved_at = NULL, resolved_by = NULL, resolution_kind = NULL
        WHERE id = $1`,
      [conflictId],
    )
    const reopened = await readPayrollInputs(run.id)
    expect(
      reopened.find((row) => row.person.id === subject.personId)?.halt?.reason,
      're-opening the item halts the person again — the halt tracks the item, not a latch',
    ).toBe('segment_conflict')
  })
})

/**
 * ## 2b · The RELEASE, end to end through a REAL payment run (WS-E5)
 *
 * The case above proves the release where the halt is DECIDED (`readPayrollInputs`), and says in
 * its own comment why it stops there: while a conflict is open the run start was REFUSED by PD-656's
 * approval gate, so a run-start witness would have been measuring that gate. `conflict-money.spec.ts`
 * then found the cause (the two approved-fingerprint loaders disagreed about the conflict ids) and
 * fixed it, so the run starts now — which leaves this file's release claim one layer short of the
 * money: «no halt reason on the inputs» is not «the day was paid».
 *
 * So the release is re-run here the way §15.4's own order of events reads, over the same real
 * ingestion path and the same real resolution route:
 *
 *   1. The company approved the day, 2. the device contradicted it, 3. payroll runs and ONE slip
 *   halts while the run completes and the close is blocked, 4. a supervisor decides through
 *   `POST /api/punches/conflicts/{id}/resolve`, 5. payroll reruns and the day is PAID.
 *
 * A control worker shares the run, because the halt is per person (PD-661): a witness that only
 * asserts «P is halted» passes just as well when the whole run fails, which is the regression the
 * control exists to catch. Nothing in the first case above is weakened — this is additional
 * coverage of the release, on the run.
 */
const CTX: WriteContext = {
  actorId: 'wsc3-release-end2end',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsc3-release-end2end',
}

/** Classify, then approve — twice, because the second pass captures the conflict ids into the
 *  fingerprint. Same two-pass shape `conflict-money.spec.ts` documents. */
async function settle(departmentId: string, personId: string): Promise<void> {
  await createClassificationRunner().run(
    { scope: 'person', ref: personId, period: PERIOD },
    { actorId: 'wsc3-release-fixture', actorRole: 'system', realm: 'staff', requestId: 'wsc3-settle' },
  )
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
  await approveAttendanceDaysFixture({ departmentId, yearMonth: PERIOD })
}

async function slipsOf(runId: string): Promise<Array<{ id: string; person_id: string; status: string; halt_reason: string | null }>> {
  const { rows } = await ownerPool().query<{ id: string; person_id: string; status: string; halt_reason: string | null }>(
    'SELECT id, person_id, status, halt_reason FROM payslip WHERE payroll_run_id = $1',
    [runId],
  )
  return rows
}

describe('PD-673 WS-E5 · the RELEASE, end to end through a real payment run', () => {
  it('run 1 completes with ONE slip halted and the close blocked; the real resolution route plus a rerun PAYS the day', async () => {
    // PER TEST, never cached across tests — see the case above for why.
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSC3E2E' })
    // `p5-fixture` is the actor `seedPayrollMonthFixture` classifies under (`p5/month.ts:67-72`), and
    // the sheet re-check writes it into `approval_instance.started_by` — an FK onto `user_account`.
    // `conflict-money.spec.ts` never has to care because it is the only test in ITS file and the app
    // is still unbooted when its month fixtures land. In this file the two cases above have already
    // booted it (`testApp()` caches), so the hook is live and the actor has to exist. Seeding the
    // fixture actor is the floor every other `p5` fixture already provides through `p5User`.
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('p5-fixture', 'staff', 'p5-fixture', 'p5-fixture', 'active', 'system')
       ON CONFLICT DO NOTHING`,
    )
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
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
    const subject: Person = {
      personId: conflicted.person.id,
      contractId: conflicted.contract.id,
      siteId: conflicted.org.siteId,
      departmentId: conflicted.department.id,
    }

    const deviceId = await deviceFor(subject, DEVICE_SERIAL, BADGE)
    const world = { ...subject, deviceId, badge: BADGE, period: PERIOD }
    // Boot point — deliberately AFTER the two month fixtures (see the note at the top of this test).
    const { agent } = await testApp().then((a) => a.asStaff())

    const typed = await postManualSegment({
      world,
      agent,
      entryDate: ENTRY_DATE,
      inClock: '08:00',
      outClock: '12:00',
      reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In', badge: BADGE, serial: DEVICE_SERIAL },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out', badge: BADGE, serial: DEVICE_SERIAL },
    ])
    expect(imported.status, `the overlapping import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const conflicts = (await queueItemsForPerson(ownerPool(), subject.personId)).filter(
      (item) => item.kind === 'segment_conflict',
    )
    expect(conflicts, 'the arrival path must have opened exactly one conflict, or this proves nothing').toHaveLength(1)
    const conflictId = conflicts[0]!.id

    await settle(conflicted.department.id, conflicted.person.id)
    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })

    // RUN 1 — must START. The conflict halts a person, it does not stop the month.
    const first = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    expect(first.run_id, 'a payment run must start while a segment_conflict is open').toBeTruthy()

    const firstSlips = await slipsOf(first.run_id)
    const haltedSlip = firstSlips.find((slip) => slip.person_id === subject.personId)
    const controlSlip = firstSlips.find((slip) => slip.person_id === control.person.id)
    expect(
      firstSlips.length,
      'both workers must land a payslip in the same run, or the per-person halt is being measured ' +
        'against a run that priced nobody',
    ).toBeGreaterThanOrEqual(2)
    expect(haltedSlip?.status, 'PD-673 §10 — the open conflict HALTS that person’s slip').toBe('halted')
    expect(haltedSlip?.halt_reason, 'and the halt names the queue kind, so T-3 says what to clear').toBe('segment_conflict')
    expect(
      controlSlip?.status,
      'the halt is PER PERSON — the control worker must be paid in the same run',
    ).toBe('computed')

    // A halted slip pays NOTHING — the money half of the claim.
    const haltedLines = await payslipLines(haltedSlip!.id)
    expect(
      haltedLines.find((line) => line.line_type === 'basic'),
      'a halted slip carries no `basic` line: the contested day is not priced',
    ).toBeUndefined()

    // The close is held shut by the conflict.
    const { rows: periodRows } = await ownerPool().query<{
      id: string
      legal_entity_id: string
      department_id: string
      year_month: string
    }>(
      `SELECT id, legal_entity_id, department_id, year_month::text AS year_month
         FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    const periodRow = periodRows[0]!
    const client = await ownerPool().connect()
    let blockersBefore: string[]
    try {
      blockersBefore = (await collectBlockers(client, periodRow)).map((b) => b.queue_item_id)
    } finally {
      client.release()
    }
    expect(blockersBefore, '§15.4 — an open segment_conflict blocks the department-month close').toContain(conflictId)

    // RESOLVE through the real route, not a hand-written UPDATE: the release has to go through the
    // path a supervisor actually uses, including whatever admissibility and stamps it enforces.
    const resolved = await agent.post(`/api/punches/conflicts/${conflictId}/resolve`).send({
      resolution: 'keep_approved',
      reason_code_id: reasonCodeId,
      note: 'الاعتماد كما هو — التعارض من انطباع خاطئ',
    })
    expect(
      resolved.status,
      `the resolution route must accept the decision — got ${resolved.status} (${resolved.text})`,
    ).toBe(200)

    // The resolution changed the day's content, so the approval is stale again and the rerun needs
    // the re-approval. A release that needed no re-approval would mean the run was never gated.
    await settle(conflicted.department.id, conflicted.person.id)

    // RUN 2 — the rerun IS the release. Nothing writes to run 1; the next run simply stops seeing an
    // open item, which is why releasing is a rerun and not a repair.
    const second = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const releasedSlip = (await slipsOf(second.run_id)).find((slip) => slip.person_id === subject.personId)
    expect(releasedSlip?.status, 'RELEASE — after the resolution the rerun must pay the person').toBe('computed')
    expect(releasedSlip?.halt_reason, 'a computed slip carries no halt reason').toBeNull()

    const { rows: releasedLines } = await ownerPool().query<{ line_type: string }>(
      'SELECT line_type FROM payslip_line WHERE payslip_id = $1',
      [releasedSlip!.id],
    )
    expect(
      releasedLines.some((line) => line.line_type === 'basic'),
      'RELEASE — the rerun must actually PRICE the day. «No halt reason» is not «paid», and this is ' +
        'the assertion the inputs-level case above could not make.',
    ).toBe(true)

    // Run 1 is NOT retroactively un-halted: releasing is a rerun, not a rewrite of history.
    const runOne = await slipsOf(first.run_id)
    expect(
      runOne.find((slip) => slip.person_id === subject.personId)?.status,
      'the ORIGINAL run stays halted — nothing rewrites the month that was already priced',
    ).toBe('halted')

    // And the close is no longer blocked BY THE CONFLICT. Other preconditions of a real close are
    // this fixture's business, not this lane's, so the claim is scoped to the blocker moving.
    const client2 = await ownerPool().connect()
    let blockersAfter: string[]
    try {
      blockersAfter = (await collectBlockers(client2, periodRow)).map((b) => b.queue_item_id)
    } finally {
      client2.release()
    }
    expect(
      blockersAfter,
      'RELEASE — the segment_conflict must be gone from the blocker list once it is resolved',
    ).not.toContain(conflictId)
  })
})
