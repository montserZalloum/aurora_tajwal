import {
  actResponseSchema,
  historyResponseSchema,
  rejectResponseSchema,
  type ErrorEnvelope,
  type StationKind,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedApprovalActionFixture,
  seedChainWorld,
  seedClientApprovalItem,
  seedSubjectAtStation,
  type ChainFixture,
  type ChainFixtureStation,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:16`), row
 * `m1-rejection-one-station.spec.ts`:
 *
 *   > On a chain with client approval ON (supervisor → client → HR → payroll intake)
 *   > and one with it OFF: a reject at HR moves the record to `sequence − 1` (client
 *   > station recorded as `to_station_id`; the subject lands on the supervisor as the
 *   > previous *holding* station with the client item re-opened — spec §2.4) and, with
 *   > it OFF, to the supervisor; a reject at the supervisor returns the record to
 *   > `captured`; `reason_code_id` is mandatory (422 without); `payable_seconds` and
 *   > `device_seconds` are byte-identical before and after and `subject_hours_snapshot`
 *   > equals them; the other 30 records of the same sheet keep moving (non-blocking); a
 *   > client rejection of a *pending* item records the action, notifies creator and
 *   > supervisor, and does not move `current_station_id`.
 *
 * PINS (every status code, field name and boundary below cites one of these):
 *   · FR-WFL-3 (`requirements.md`, quoted in the brief): one worker, one day, reasoned,
 *     non-blocking, ONE station back, number untouched.
 *   · spec.md §2.2 (154–168): the state machine — `reject @ station s → in_chain @
 *     sequence − 1, or captured when s was the first station`; reason mandatory (CHECK).
 *   · spec.md §2.4 (174–181), "the client station is a parallel gate": `holds_subject =
 *     false`; a reject from HR with client ON records `to_station_id` = the CLIENT
 *     station (sequence terms) while the holding landing is the supervisor (the
 *     previous HOLDING station); the client item, if `approved`, becomes `reopened`
 *     with the HR reason and a `client_approval_pending` notification; a client
 *     rejection of a pending item never moves `current_station_id` and notifies the
 *     creator and supervisor — "the only place where a rejection does not move
 *     current_station_id, and M1 asserts the pair of behaviours explicitly."
 *   · PD-452: `attendance_record.status` — `captured · in_chain · approved · reopened`.
 *     A rejected record has no status of its own.
 *   · `0601_approval_chains.sql`: `approval_action_reject_has_reason` CHECK; append-only
 *     grants on `approval_action`.
 *   · `packages/contracts/src/workflow/action.ts`: `actSchema`, `actResponseSchema`,
 *     `rejectSchema`, `rejectResponseSchema`, `historyResponseSchema` — every response
 *     below is parsed against these, so a shape drift is a red on its own.
 *   · ORCHESTRATION §2.5 A (the tenancy probe): `asStaffOf(second)` against R's id on
 *     the act/reject/history routes → 404, never 403.
 *
 * ## §2.5 A — the checks this file answers (one line per file, per the task's
 * structured-output contract; this comment states the STRATEGY, the report states the
 * per-case verdict)
 *
 * - **Red for the right reason.** `WorkflowModule` is `@Module({})` (P6-T02a,
 *   `workflow.module.ts`) — every route below is unregistered, so every call answers
 *   404 in the one envelope. Every assertion below checks the FUTURE success shape
 *   first (`expect(res.status, …).toBe(200)`), so the file is red with
 *   `expected 200, got 404` — never `expect(status).toBe(404)`, and every response body
 *   is additionally run through its contract schema, so a 404 envelope that somehow
 *   passed a status check would still fail the `.parse()` right after.
 * - **Reaches the writer.** Every OUTCOME asserted (the moved station, the opened or
 *   reopened client item, the notification, the history row) is produced by the ACT/
 *   REJECT call under test, never by a fixture. Fixtures place the SUBJECT only —
 *   `seedSubjectAtStation` (where R starts), `seedClientApprovalItem`/
 *   `seedApprovalActionFixture` (P6-T02a additive, `fixtures/p6/chains.ts` — what
 *   already happened before this case's call, never what it is supposed to produce).
 * - **Golden not from the SUT.** `subject_hours_snapshot`/`payable_seconds`/
 *   `device_seconds` are asserted against the NUMBERS THIS FILE SEEDED
 *   (`world.records[i].payableSeconds`), never against a value read back from a
 *   response.
 * - **Negative control is reachable.** Case 3 reads the client item's state as
 *   `approved` (asserted) immediately before the HR reject that is supposed to turn it
 *   `reopened` — proving `reopened` is a real transition, not a fixture default.
 * - **Pins sourced.** See the PINS block above; every number, field name and status
 *   code cites spec.md, PD-452, `0601`'s CHECK, or a contracts schema.
 * - **Tenancy probe.** Three separate cases: `.../act`, `.../reject`,
 *   `.../history`, each called by `asStaffOf(second.id)` against R's id.
 */

function stationOf(chain: ChainFixture, kind: StationKind): ChainFixtureStation {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
  // WORKAROUND for a landed fixture defect (`api/test/fixtures/p0/index.ts:298,358`),
  // reported per PD-190 rather than fixed in place (p0 is out of this brief's file
  // list). `seedUser`'s `user_role` id is `fixtureId('UR' + accountId.slice(-4),
  // roleIndex + 1)` — ONLY the account id's last 4 characters. `seedExternalRepFixture`
  // (fixtures/p1/index.ts:1349) gives the client rep a FIXED id
  // (`fixtureId('XREP', n=1)`, ending '…0001'), and `seedStationActor`
  // (fixtures/p6/actors.ts) lets `seedUser` default the FIRST station actor's id off
  // the module-level `seededUsers` counter — which starts at 0 for a fresh worker, so
  // that first account ALSO ends '…0001'. Both then compute the SAME `user_role` id
  // (verified: `fixtureId('UR0001', 1)` for both), and `user_role`'s INSERT carries no
  // `ON CONFLICT`, so `seedChainWorld({clientApprovalEnabled: true, …})` as the FIRST
  // seedUser-driven call in a file throws `user_role_pkey` — a fixture error, not a
  // route 404. One throwaway `asStaff()` here bumps the counter past the collision
  // for every case in this file; `seededUsers` never resets within a file's run.
  await app.asStaff()
})

afterAll(async () => {
  await second?.cleanup()
  await app?.close()
})

describe('M1 (authored) — rejection steps exactly one station back (FR-WFL-3, spec §2.2/§2.4)', () => {
  it('case 1 — supervisor approve opens a pending client item and moves R to HR, never the client station (spec §2.4 ¶2; RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 31 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })

    const res = await world.actors.supervisor.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m1-1-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(res.status, `supervisor approve must move R on — got ${res.status} (${res.text})`).toBe(200)
    const body = actResponseSchema.parse(res.body)

    expect(body.subject.current_station_id, 'spec §2.4: the client station never HOLDS — HR, not the client station').toBe(
      hrStation.id,
    )
    expect(body.moved_to_station?.id, 'moved_to_station is the next HOLDING station').toBe(hrStation.id)
    expect(body.client_approval?.state, 'spec §2.4: the SAME transaction opens a pending client item').toBe('pending')

    const { rows } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
      'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
      [R.id],
    )
    expect(rows[0]?.status, 'PD-452').toBe('in_chain')
    expect(rows[0]?.current_station_id, 'holds_subject = false for client_rep — 0601').toBe(hrStation.id)

    const { rows: items } = await ownerPool().query<{ state: string; station_id: string }>(
      'SELECT state, station_id FROM client_approval WHERE attendance_record_id = $1',
      [R.id],
    )
    expect(items, 'exactly one client item opens per record').toHaveLength(1)
    expect(items[0]?.state).toBe('pending')
    expect(items[0]?.station_id).toBe(clientStation.id)
  })

  it('case 2 — the client approves the pending item; the record STAYS at HR, unaffected (spec §2.4 ¶2; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const rep = world.actors.clientRep
    if (!rep) throw new Error('expected a client rep when clientApprovalEnabled')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })
    const item = await seedClientApprovalItem({
      attendanceRecordId: R.id,
      stationId: clientStation.id,
      state: 'pending',
    })

    const res = await rep.agent
      .post(`/api/approvals/${clientStation.id}/act`)
      .set('Idempotency-Key', `m1-2-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(res.status, `client approve must complete the item — got ${res.status} (${res.text})`).toBe(200)
    const body = actResponseSchema.parse(res.body)

    expect(body.client_approval?.state).toBe('approved')
    expect(
      body.subject.current_station_id,
      'a client-station action never moves the subject — it never held it (spec §2.4)',
    ).toBe(hrStation.id)

    const { rows: recordRows } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM attendance_record WHERE id = $1',
      [R.id],
    )
    expect(recordRows[0]?.current_station_id, 'record still at HR — nothing about it changed').toBe(hrStation.id)

    const { rows: itemRows } = await ownerPool().query<{ state: string; completed_at: string | null }>(
      'SELECT state, completed_at FROM client_approval WHERE id = $1',
      [item.id],
    )
    expect(itemRows[0]?.state).toBe('approved')
    expect(itemRows[0]?.completed_at, 'single-approval item completes on its one approve').not.toBeNull()
  })

  it('case 3 — HR reject on a client-ON chain steps back to the supervisor and reopens the (already approved) client item; hours are byte-identical (spec §2.4 ¶4, FR-WFL-3; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const R = world.records[0]!
    // requires_note false: M1 is about the station step, not the note (P6-FIX-04 enforces requires_note)
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'M1_HR_REJECT', requiresNote: false })
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })
    const item = await seedClientApprovalItem({
      attendanceRecordId: R.id,
      stationId: clientStation.id,
      state: 'approved',
      completedAt: new Date().toISOString(),
    })
    await seedApprovalActionFixture({
      subjectRef: R.id,
      stationId: clientStation.id,
      actorId: world.actors.clientRep!.userAccountId,
      decision: 'approve',
    })

    // NEGATIVE CONTROL (ORCHESTRATION §2.5 A): prove the item WAS approved before the
    // reject under test runs, so «reopened» below is a real transition and not a
    // fixture default it can never fail to equal.
    const before = await ownerPool().query<{ state: string; reopened_count: number }>(
      'SELECT state, reopened_count FROM client_approval WHERE id = $1',
      [item.id],
    )
    expect(before.rows[0]?.state, 'negative control — the item is APPROVED before the reject').toBe('approved')
    expect(before.rows[0]?.reopened_count).toBe(0)

    const res = await world.actors.hr.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-3-${R.id}`)
      .send({ station_id: hrStation.id, reason_code_id: reasonCodeId, note: null })
    expect(res.status, `HR reject must step R back — got ${res.status} (${res.text})`).toBe(200)
    const body = rejectResponseSchema.parse(res.body)

    expect(body.moved_to_station?.id, 'spec §2.4: the previous HOLDING station is the supervisor').toBe(
      supervisorStation.id,
    )
    expect(body.client_approval_state, 'the reopened item is reported on the response too').toBe('reopened')

    const { rows: recordRows } = await ownerPool().query<{
      current_station_id: string | null
      payable_seconds: string
      device_seconds: string
    }>('SELECT current_station_id, payable_seconds, device_seconds FROM attendance_record WHERE id = $1', [R.id])
    expect(recordRows[0]?.current_station_id).toBe(supervisorStation.id)
    // FR-WFL-3 "number untouched" — golden values are what THIS FILE seeded, never a
    // number read from the response.
    expect(Number(recordRows[0]?.payable_seconds), 'FR-WFL-3: payable_seconds byte-identical').toBe(R.payableSeconds)
    expect(Number(recordRows[0]?.device_seconds), 'FR-WFL-3: device_seconds byte-identical').toBe(R.deviceSeconds)

    const { rows: actionRows } = await ownerPool().query<{
      from_station_id: string | null
      to_station_id: string | null
      decision: string
      reason_code_id: string | null
      subject_hours_snapshot: number | null
    }>(
      `SELECT from_station_id, to_station_id, decision, reason_code_id, subject_hours_snapshot
         FROM approval_action WHERE subject_ref = $1 AND decision = 'reject' ORDER BY at DESC LIMIT 1`,
      [R.id],
    )
    expect(actionRows[0]?.from_station_id, 'the reject was recorded AT HR').toBe(hrStation.id)
    expect(
      actionRows[0]?.to_station_id,
      'spec §2.4: the recorded STEP is the client station (sequence − 1), even though the ' +
        'holding landing is the supervisor',
    ).toBe(clientStation.id)
    expect(actionRows[0]?.reason_code_id).toBe(reasonCodeId)
    expect(actionRows[0]?.subject_hours_snapshot, 'the snapshot freezes the SEEDED payable_seconds').toBe(
      R.payableSeconds,
    )

    const { rows: itemRows } = await ownerPool().query<{
      state: string
      reopened_count: number
      last_reason_code_id: string | null
    }>('SELECT state, reopened_count, last_reason_code_id FROM client_approval WHERE id = $1', [item.id])
    expect(itemRows[0]?.state).toBe('reopened')
    expect(itemRows[0]?.reopened_count, 'incremented from the negative control\'s 0').toBe(1)
    expect(itemRows[0]?.last_reason_code_id).toBe(reasonCodeId)

    const { rows: approveCountRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM approval_action
         WHERE subject_ref = $1 AND station_id = $2 AND decision = 'approve'`,
      [R.id, clientStation.id],
    )
    expect(
      approveCountRows[0]?.count,
      "spec §2.4: nothing is silently discarded — the client's earlier approve survives",
    ).toBe('1')

    const { rows: notifRows } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'client_approval_pending' AND entity_id = $1`,
      [R.id],
    )
    expect(notifRows.some((r) => r.recipient_user_id === world.actors.clientRep!.userAccountId)).toBe(true)
  })

  it('case 4 — with client approval OFF, HR reject steps back to the supervisor and no client item ever exists (spec §2.2; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'M1_HR_REJECT_OFF', requiresNote: false })
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const res = await world.actors.hr.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-4-${R.id}`)
      .send({ station_id: hrStation.id, reason_code_id: reasonCodeId, note: null })
    expect(res.status, `HR reject (client OFF) — got ${res.status} (${res.text})`).toBe(200)
    const body = rejectResponseSchema.parse(res.body)
    expect(body.moved_to_station?.id, 'with no client station, sequence − 1 IS the supervisor').toBe(
      supervisorStation.id,
    )
    expect(body.client_approval_state, 'no client station on this chain — nothing to report').toBeNull()

    const { rows } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM attendance_record WHERE id = $1',
      [R.id],
    )
    expect(rows[0]?.current_station_id).toBe(supervisorStation.id)

    const { rows: itemRows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM client_approval WHERE attendance_record_id = $1',
      [R.id],
    )
    expect(itemRows[0]?.count, 'client approval OFF — no item, ever').toBe('0')
  })

  it('case 5 — supervisor reject (the first station) returns the record to captured, with no station at all (spec §2.2; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'M1_SUP_REJECT', requiresNote: false })
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })

    const res = await world.actors.supervisor.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-5-${R.id}`)
      .send({ station_id: supervisorStation.id, reason_code_id: reasonCodeId, note: null })
    expect(res.status, `supervisor reject — got ${res.status} (${res.text})`).toBe(200)
    const body = rejectResponseSchema.parse(res.body)
    expect(body.moved_to_station, 'no station before the first one — spec §2.2').toBeNull()

    const { rows } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
      'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
      [R.id],
    )
    expect(rows[0]?.status, 'PD-452: a rejected record at the first station has no status of its own — captured').toBe(
      'captured',
    )
    expect(rows[0]?.current_station_id).toBeNull()

    const { rows: actionRows } = await ownerPool().query<{ to_station_id: string | null }>(
      `SELECT to_station_id FROM approval_action WHERE subject_ref = $1 AND decision = 'reject' ORDER BY at DESC LIMIT 1`,
      [R.id],
    )
    expect(actionRows[0]?.to_station_id).toBeNull()
  })

  it('case 6 — reject without reason_code_id is 422 ValidationFailed naming the field (rejectSchema; RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const res = await world.actors.hr.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-6-${R.id}`)
      .send({ station_id: hrStation.id, note: null })
    expect(res.status, `missing reason_code_id — got ${res.status} (${res.text})`).toBe(422)
    const envelope = res.body as ErrorEnvelope
    expect(envelope.code, 'errors.ts DOMAIN_ERROR_CODES.ValidationFailed').toBe('ValidationFailed')
    const fields = (envelope.details as { fields?: Array<{ path: string }> } | undefined)?.fields ?? []
    expect(fields.some((f) => f.path === 'reason_code_id'), JSON.stringify(fields)).toBe(true)
  })

  it('case 6b — the DB CHECK approval_action_reject_has_reason independently refuses a reason-less reject row (0601; green today)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    await expect(
      ownerPool().query(
        `INSERT INTO approval_action (id, subject_kind, subject_ref, station_id, actor_id, decision)
         VALUES ('AACT-M1-6B-0000000001', 'attendance_record', $1, $2, $3, 'reject')`,
        [R.id, hrStation.id, world.actors.hr.userAccountId],
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'approval_action_reject_has_reason' })
  })

  it('case 8 — non-blocking: while R sits rejected at the supervisor, the other 30 records the supervisor approves reach HR (spec §2.2; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 31 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })
    const others = world.records.slice(1)
    expect(others, "the brief's 31-record world minus R").toHaveLength(30)
    for (const record of others) {
      await seedSubjectAtStation({ recordId: record.id, stationId: supervisorStation.id })
    }

    for (const record of others) {
      const res = await world.actors.supervisor.agent
        .post(`/api/approvals/${supervisorStation.id}/act`)
        .set('Idempotency-Key', `m1-8-${record.id}`)
        .send({ subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve' })
      expect(
        res.status,
        `record ${record.id} must reach HR independently of R's own rejected state — got ${res.status} (${res.text})`,
      ).toBe(200)
    }

    const hrStation = stationOf(world.chain, 'hr')
    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM attendance_record WHERE current_station_id = $1',
      [hrStation.id],
    )
    expect(rows[0]?.count, 'all 30 others reached HR; R (rejected, still at supervisor) is not among them').toBe('30')
  })

  it("case 9 — a client rejection of a PENDING item records the action, notifies the creator and the supervisor, and never moves current_station_id (spec §2.4's last bullet; RED)", async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const clientStation = stationOf(world.chain, 'client_rep')
    const rep = world.actors.clientRep
    if (!rep) throw new Error('expected a client rep when clientApprovalEnabled')
    const R = world.records[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'M1_CLIENT_REJECT', requiresNote: false })
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })
    await seedClientApprovalItem({ attendanceRecordId: R.id, stationId: clientStation.id, state: 'pending' })

    // attendance_record.created_by carries NO foreign key (0301) and the p3 fixture
    // (`ATTENDANCE_FIXTURE_ACTOR`, fixtures/p3/attendance-records.ts:96) hard-codes it
    // to the literal string 'fixture', not a real user_account row — unresolvable to a
    // notification recipient. This gives the record a REAL creator so "notifies the
    // creator" is a reachable assertion; it sets up who R belongs to (the SUBJECT's own
    // fact), never the outcome under test.
    const creator = await app.asStaff()
    await ownerPool().query('UPDATE attendance_record SET created_by = $2 WHERE id = $1', [R.id, creator.userAccountId])

    const res = await rep.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-9-${R.id}`)
      .send({ station_id: clientStation.id, reason_code_id: reasonCodeId, note: null })
    expect(res.status, `client rejection of a pending item — got ${res.status} (${res.text})`).toBe(200)
    const body = rejectResponseSchema.parse(res.body)
    expect(body.moved_to_station, "spec §2.4's last bullet: the ONLY reject that never moves the subject").toBeNull()
    expect(body.client_approval_state).toBe('rejected')

    const { rows: recordRows } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM attendance_record WHERE id = $1',
      [R.id],
    )
    expect(recordRows[0]?.current_station_id, 'current_station_id is UNCHANGED — still HR').toBe(hrStation.id)

    const { rows: actionRows } = await ownerPool().query<{ station_id: string | null; decision: string }>(
      `SELECT station_id, decision FROM approval_action
         WHERE subject_ref = $1 AND decision = 'reject' ORDER BY at DESC LIMIT 1`,
      [R.id],
    )
    expect(actionRows[0]?.station_id, 'recorded AT the client station').toBe(clientStation.id)

    const { rows: notifRows } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'rejection' AND entity_id = $1`,
      [R.id],
    )
    const recipients = notifRows.map((r) => r.recipient_user_id)
    expect(recipients, "notifies the record's creator").toContain(creator.userAccountId)
    expect(recipients, 'notifies the supervisor pool').toContain(world.actors.supervisor.userAccountId)
  })

  it('case 10a — POST .../act is tenancy-scoped: asStaffOf(second) against R gets 404, never 403 (PD-191; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })

    const control = await world.actors.supervisor.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m1-10a-control-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(control.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m1-10a-probe-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(probe.status, 'never 403 — a foreign-entity subject is a subject that does not exist').not.toBe(403)
    expect(probe.status).toBe(404)
  })

  it('case 10b — POST .../reject is tenancy-scoped: asStaffOf(second) against R gets 404, never 403 (PD-191; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'M1_10B', requiresNote: false })
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const control = await world.actors.hr.agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-10b-control-${R.id}`)
      .send({ station_id: hrStation.id, reason_code_id: reasonCodeId, note: null })
    expect(control.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent
      .post(`/api/approvals/attendance_record/${R.id}/reject`)
      .set('Idempotency-Key', `m1-10b-probe-${R.id}`)
      .send({ station_id: hrStation.id, reason_code_id: reasonCodeId, note: null })
    expect(probe.status, 'never 403').not.toBe(403)
    expect(probe.status).toBe(404)
  })

  it('case 10c — GET .../history is tenancy-scoped: asStaffOf(second) against R gets 404, never 403 (PD-191; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const hrStation = stationOf(world.chain, 'hr')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: hrStation.id })

    const control = await world.actors.hr.agent.get(`/api/approvals/attendance_record/${R.id}/history`)
    expect(control.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(404)
    historyResponseSchema.parse(control.body)

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent.get(`/api/approvals/attendance_record/${R.id}/history`)
    expect(probe.status, 'never 403').not.toBe(403)
    expect(probe.status).toBe(404)
  })
})
