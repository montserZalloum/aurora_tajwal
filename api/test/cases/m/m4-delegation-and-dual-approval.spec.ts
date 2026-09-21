import {
  DOMAIN_ERROR_CODES,
  actResponseSchema,
  historyResponseSchema,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  seedApprovalActionFixture,
  seedChainWorld,
  seedClientApprovalItem,
  seedDelegationFixture,
  seedExternalRepOf,
  seedStationActor,
  seedSubjectAtStation,
  type ChainFixture,
  type ChainFixtureStation,
  type StationActorFixture,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gate.md` §2 row `m4-delegation-and-dual-approval.spec.ts` (docs/phases/
 * phase-6-workflow-portals/gate.md:19):
 *
 *   > A dated, scoped delegation lets the delegate act at the station inside the
 *   > scope only (outside scope → 403; outside dates → 403; other realm → 422 at
 *   > creation); the action carries `actor_id`, `acting_for_user_id`, `delegation_id`
 *   > and the history renders «نيابةً عن»; at a dual station the delegator's own
 *   > approval plus the delegate's approval for the same delegator → 409
 *   > `SameApproverTwice`; two distinct persons complete it; a rotating station
 *   > completes on the first approval.
 *
 * PINS:
 *   · spec.md §2.8 (215–221): creation by `iam.delegation.create_own` (delegator) or
 *     `iam.delegation.create` (admin); `PermissionGuard` resolves own grants then
 *     active delegations TO the actor; `acting_for_user_id`/`delegation_id` on the
 *     action; dual completion counts `coalesce(acting_for_user_id, actor_id)`;
 *     start/end raise `delegation_started`/`delegation_ended`.
 *   · PD-450: phase 1 shipped delegation CRUD in full
 *     (`api/src/kernel/iam/delegation.controller.ts`,
 *     `delegation.service.ts`) — `POST /delegations` requires ONLY
 *     `iam.delegation.create` today (no `iam.delegation.create_own` OR, checked
 *     against the live controller); T06 owes delegation resolution inside the
 *     guard, `acting_for` on the action and distinctness across delegation.
 *   · PD-454: `iam.delegation.create_own` is granted to every station-holding role
 *     (`api/test/authz/matrix.ts:2187`), denied to `super_admin` — the delegator
 *     covers for their own absence.
 *   · `errors.ts`: `DelegationOutOfScope` (403), `DelegationCrossesRealm` (422),
 *     `SameApproverTwice` (409) — none is a typed subclass (this file's header on
 *     `surfaces/workflow/index.ts` explains why); asserted on `res.body.code`.
 *   · `0603_delegation_behaviour.sql`: `delegation_no_overlap` EXCLUDE (inclusive
 *     `[from_date, to_date]`) and `delegation_check_same_realm` trigger (`RAISE
 *     EXCEPTION … USING ERRCODE = 'check_violation'`, SQLSTATE `23514`) — checked
 *     against the live migration, not assumed.
 *   · `api/src/kernel/iam/delegation.service.ts`: `create()`/`revoke()` do a plain
 *     `INSERT`/`UPDATE` with no SQLSTATE translation — a cross-realm INSERT bubbles
 *     to the generic filter branch (500 `InternalServerError`), never a mapped 422
 *     (`error-envelope.filter.ts`'s own `exception instanceof Error` branch;
 *     CONVENTIONS §4, PD-461's reasoning: "the envelope filter maps no SQLSTATEs by
 *     design").
 *   · ORCHESTRATION §2.5 A tenancy probe: `asStaffOf(second)` against R's id on
 *     `.../act` → 404, never 403.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `WorkflowModule` is `@Module({})` — every
 *   `/api/approvals/*` call 404s. `POST /delegations`/`.../revoke` are phase 1's own,
 *   already-registered routes; their red comes from a real PERMISSION gap (case 1: the
 *   route ORs only `iam.delegation.create`, checked against the live controller) or a
 *   real DB observation (case 4: 500 instead of a mapped 422; case 6: zero
 *   `notification` rows). Never a fixture error.
 * - **Reaches the writer.** Case 2/5's `actor_id`/`acting_for_user_id`/`delegation_id`
 *   and `client_approval.state` are read from the `.act` RESPONSE and the database
 *   AFTER the call, never fabricated; the fixtures place the delegation and the prior
 *   approval (case 5's precondition) directly, the way `seedSubjectAtStation` places a
 *   station position — never the outcome under test.
 * - **Golden not from the SUT.** Every `expect(...).toBe(...)` compares against an id
 *   or a literal this file itself seeded (`S1.userAccountId`, `delegation.id`), never a
 *   value read back from the same response.
 * - **Pins sourced.** See the PINS block.
 * - **Tenancy probe.** Case 7, `.../act`.
 */

/**
 * A delegation is DATED cover for the DELEGATOR's absence, so it is evaluated on the day
 * the delegate ACTS (the business date of the act), never on the subject's entry_date —
 * a May delegation must not authorise acting in September on May's records (spec §2.8;
 * PD-466, orchestrator ruling on review). The window therefore brackets the real clock;
 * case 3's «outside dates» delegation stays pinned to January 2026.
 */
function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)
}
const COVER_FROM = isoDay(-1)
const COVER_TO = isoDay(30)

function stationOf(chain: ChainFixture, kind: 'supervisor' | 'client_rep' | 'hr' | 'payroll_intake'): ChainFixtureStation {
  const station = chain.stations.find((s) => s.stationKind === kind)
  if (!station) throw new Error(`stationOf: chain ${chain.chainId} has no ${kind} station`)
  return station
}

let app: TestApp
let second: SecondLegalEntity

beforeAll(async () => {
  app = await createTestApp()
  second = await seedSecondLegalEntity()
})

afterAll(async () => {
  await second?.cleanup()
  await app?.close()
})

/** A second staff colleague with NO data_scope of their own — every case below that
 *  needs the delegation to be the ONLY source of authority (never an independent
 *  grant confounding the assertion) uses this. */
async function seedColleague(): Promise<StationActorFixture> {
  return seedStationActor(app, { roleCode: 'site_supervisor', scopes: [] })
}

describe('M4 (authored) — delegation and dual approval (spec §2.8; PD-450, PD-454)', () => {
  it('case 1 — self-service creation (iam.delegation.create_own) is a phase-6 addition; the route accepts only the admin code today (RED: checked against delegation.controller.ts)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const S1 = world.actors.supervisor
    const S2 = await seedColleague()

    const body = {
      from_user_id: S1.userAccountId,
      to_user_id: S2.userAccountId,
      scope_ref: world.org.openDepartmentId,
      station_id: supervisorStation.id,
      from_date: COVER_FROM,
      to_date: COVER_TO,
      reason: 'تغطية إجازة سنوية',
    }

    const asDelegator = await S1.agent
      .post('/api/delegations')
      .set('Idempotency-Key', 'm4-1-self')
      .send(body)
    expect(
      asDelegator.status,
      'S1 holds iam.delegation.create_own (matrix.ts) but the live route ORs only iam.delegation.create — ' +
        asDelegator.text,
    ).toBe(201)

    // Green anchor: the ADMIN path already works today (asStaff() holds iam.delegation.create).
    const { agent: admin } = await app.asStaff()
    const asAdmin = await admin
      .post('/api/delegations')
      .set('Idempotency-Key', 'm4-1-admin')
      .send({ ...body, station_id: null })
    expect(asAdmin.status, 'the admin-created path is landed phase 1 — ' + asAdmin.text).toBe(201)

    // A caller holding NEITHER code is refused — already true today.
    const { agent: bare } = await app.asStaffWith([])
    const asBare = await bare.post('/api/delegations').set('Idempotency-Key', 'm4-1-bare').send(body)
    expect(asBare.status).toBe(403)
  })

  it('case 2 — S2 acts under a delegation from S1: actor_id/acting_for_user_id/delegation_id on the action, «نيابةً عن» on history (RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const S1 = world.actors.supervisor
    const S2 = await seedColleague()
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })
    const delegation = await seedDelegationFixture({
      from: S1.userAccountId,
      to: S2.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: supervisorStation.id,
      fromDate: COVER_FROM,
      toDate: COVER_TO,
    })

    const res = await S2.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-2-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(res.status, res.text).toBe(200)
    actResponseSchema.parse(res.body)

    const { rows } = await ownerPool().query<{
      actor_id: string
      acting_for_user_id: string | null
      delegation_id: string | null
    }>(
      `SELECT actor_id, acting_for_user_id, delegation_id FROM approval_action
        WHERE subject_kind = 'attendance_record' AND subject_ref = $1
        ORDER BY at DESC LIMIT 1`,
      [R.id],
    )
    expect(rows[0]?.actor_id, 'who clicked').toBe(S2.userAccountId)
    expect(rows[0]?.acting_for_user_id, 'who it was FOR (spec §2.8)').toBe(S1.userAccountId)
    expect(rows[0]?.delegation_id).toBe(delegation.id)

    const hist = await S2.agent.get(`/api/approvals/attendance_record/${R.id}/history`)
    expect(hist.status, hist.text).toBe(200)
    const histBody = historyResponseSchema.parse(hist.body)
    await expectPagedList(S2.agent, `/api/approvals/attendance_record/${R.id}/history`, {
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    const historyRow = histBody.rows[0]
    expect(historyRow?.acting_for_user_id).toBe(S1.userAccountId)

    const { rows: s1rows } = await ownerPool().query<{ display_name: string }>(
      'SELECT display_name FROM user_account WHERE id = $1',
      [S1.userAccountId],
    )
    // The API carries the NAMES; «نيابةً عن» is the app's own rendering of them (spec §2.8), not asserted here.
    expect(historyRow?.acting_for_display_name).toBe(s1rows[0]?.display_name)
  })

  it('case 3 — the delegation reaches its scope, dates and station only: another department, an expired delegation, and the wrong station each 403 (RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const hrStation = stationOf(world.chain, 'hr')
    const S1 = world.actors.supervisor
    const S2 = await seedColleague()
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })

    const covering = await seedDelegationFixture({
      n: 1,
      from: S1.userAccountId,
      to: S2.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: supervisorStation.id,
      fromDate: COVER_FROM,
      toDate: COVER_TO,
    })

    // Another department: same station id physically, but the RECORD belongs to the
    // org's closed department — outside inScope's scope_ref.
    // Orchestrator correction (review): the p3 fixture's INSERT is `ON CONFLICT (person,
    // contract, entry_date) DO NOTHING` and the world already holds this contract's
    // 2026-05-02 row IN THE OPEN DEPARTMENT — the «other department» record was that row,
    // and the negative control was unreachable. A day the world never seeded.
    const outOfDeptRecord = await seedAttendanceRecordFixture({
      employmentContractId: world.employmentContractId,
      departmentId: world.org.closedDepartmentId,
      entryDate: '2026-06-15',
      payableSeconds: 28_800,
      deviceSeconds: 28_800,
      status: 'captured',
    })
    await seedSubjectAtStation({ recordId: outOfDeptRecord.id, stationId: supervisorStation.id })

    const outOfDept = await S2.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-3-dept-${outOfDeptRecord.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: outOfDeptRecord.id, decision: 'approve' })
    expect(outOfDept.status, 'a record outside scope_ref (spec §2.8) — ' + outOfDept.text).toBe(403)
    expect((outOfDept.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DelegationOutOfScope)

    // Orchestrator correction (review): the covering delegation above would keep
    // authorising S2 on R for the two probes below — it is ended first, so each probe's
    // ONLY delegation is the one under test (a real end, `revoked_at`, PD-451).
    await ownerPool().query(
      `UPDATE delegation SET revoked_at = now(), revoked_by = $2, revoked_reason = 'm4 case 3' WHERE id = $1`,
      [covering.id, S1.userAccountId],
    )

    // Outside dates: the delegation's own to_date is well before the real clock.
    await seedDelegationFixture({
      n: 2,
      from: S1.userAccountId,
      to: S2.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: supervisorStation.id,
      fromDate: '2026-01-01',
      toDate: '2026-01-31',
    })
    const outOfDates = await S2.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-3-dates-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(outOfDates.status, 'to_date has passed — ' + outOfDates.text).toBe(403)

    // Wrong station: a delegation scoped to the HR station only; S2 still tries the supervisor station.
    await seedDelegationFixture({
      n: 3,
      from: S1.userAccountId,
      to: S2.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: hrStation.id,
      fromDate: COVER_FROM,
      toDate: COVER_TO,
    })
    const wrongStation = await S2.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-3-station-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(wrongStation.status, 'the delegation names the HR station only — ' + wrongStation.text).toBe(403)
  })

  it('case 4 — creating a delegation across realms is 422 DelegationCrossesRealm; the 0603 trigger already refuses the raw INSERT (RED: the service has no SQLSTATE mapping)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true })
    const S1 = world.actors.supervisor
    const rep = world.actors.clientRep!
    const { agent: admin } = await app.asStaff()

    const res = await admin
      .post('/api/delegations')
      .set('Idempotency-Key', 'm4-4-cross-realm')
      .send({
        from_user_id: S1.userAccountId,
        to_user_id: rep.userAccountId,
        scope_ref: world.org.openDepartmentId,
        station_id: null,
        from_date: COVER_FROM,
        to_date: COVER_TO,
        reason: 'محاولة تفويض عبر النطاقين',
      })
    expect(
      res.status,
      'delegation.service.ts create() does a bare INSERT with no SQLSTATE translation — ' + res.text,
    ).toBe(422)
    expect((res.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.DelegationCrossesRealm)

    // Green anchor: the 0603 trigger itself already refuses the write, on the owner pool.
    await expect(
      ownerPool().query(
        `INSERT INTO delegation (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date, reason, created_by)
         VALUES ('M4-4-RAW', $1, $2, $3, NULL, '2026-06-01', '2026-06-30', 'خرق', 'seed')`,
        [S1.userAccountId, rep.userAccountId, world.org.openDepartmentId],
      ),
      'delegation_check_same_realm (0603)',
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('case 5 — a dual client station cannot be satisfied by one person through a delegation: A approves, a delegation A→B collides B with A (409 SameApproverTwice); C completes it in their own right (RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true })
    const clientStation = stationOf(world.chain, 'client_rep')
    await ownerPool().query('UPDATE approval_station SET allows_dual = true WHERE id = $1', [
      clientStation.id,
    ])
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: clientStation.id })

    const repA = world.actors.clientRep!
    const repB = await seedExternalRepOf(app, {
      clientId: world.org.clientId,
      n: 4022,
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    // Orchestrator correction (review, PD-466): an actor's OWN right is tried before any
    // delegation, so a rep whose own scopes cover the department approves as HIMSELF — a
    // second distinct person, which legitimately completes a dual station. For B's
    // approval to be «for A» (the collision under test), B must hold NO covering scope of
    // his own: his scope rows are ended and the delegation is his only authority.
    await ownerPool().query(
      `UPDATE data_scope SET valid_to = CURRENT_DATE, withdrawn_at = now() WHERE user_account_id = $1`,
      [repB.userAccountId],
    )
    const repC = await seedExternalRepOf(app, {
      clientId: world.org.clientId,
      n: 4023,
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })

    // A's own prior approval — the PRECONDITION (ORCHESTRATION §2.5 A), seeded directly.
    await seedApprovalActionFixture({
      subjectRef: R.id,
      stationId: clientStation.id,
      actorId: repA.userAccountId,
      decision: 'approve',
    })
    await seedClientApprovalItem({
      attendanceRecordId: R.id,
      stationId: clientStation.id,
      state: 'pending',
      requiredApprovals: 2,
      firstActionAt: new Date().toISOString(),
    })
    await seedDelegationFixture({
      from: repA.userAccountId,
      to: repB.userAccountId,
      scopeRef: world.org.openDepartmentId,
      stationId: clientStation.id,
      fromDate: COVER_FROM,
      toDate: COVER_TO,
    })

    const bRes = await repB.agent
      .post(`/api/approvals/${clientStation.id}/act`)
      .set('Idempotency-Key', `m4-5-b-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(
      bRes.status,
      "B acting under A's delegation collides with A's own prior approval — " + bRes.text,
    ).toBe(409)
    expect((bRes.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.SameApproverTwice)

    const cRes = await repC.agent
      .post(`/api/approvals/${clientStation.id}/act`)
      .set('Idempotency-Key', `m4-5-c-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(cRes.status, 'a distinct third person completes the dual station — ' + cRes.text).toBe(200)
    const cBody = actResponseSchema.parse(cRes.body)
    expect(cBody.client_approval?.state).toBe('approved')
    expect(cBody.client_approval?.completed_at).not.toBeNull()
  })

  it('case 5b — a rotating client station completes on the first approval, no second approver needed (RED: route unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true })
    const clientStation = stationOf(world.chain, 'client_rep')
    await ownerPool().query('UPDATE approval_station SET rotating = true WHERE id = $1', [
      clientStation.id,
    ])
    const R = world.records[0]!
    // Orchestrator correction (review): a client station never HOLDS the subject (spec
    // §2.4) — the act at it targets the parallel client_approval item. The record sits at
    // HR with a pending item, exactly as the engine leaves it after the supervisor's approve.
    await seedSubjectAtStation({ recordId: R.id, stationId: stationOf(world.chain, 'hr').id })
    await seedClientApprovalItem({
      attendanceRecordId: R.id,
      stationId: clientStation.id,
      state: 'pending',
      requiredApprovals: 1,
    })

    const res = await world.actors.clientRep!.agent
      .post(`/api/approvals/${clientStation.id}/act`)
      .set('Idempotency-Key', `m4-5b-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(res.status, res.text).toBe(200)
    const body = actResponseSchema.parse(res.body)
    expect(body.client_approval?.state, 'rotating: any one of the pool completes it').toBe('approved')
    expect(body.client_approval?.completed_at).not.toBeNull()
  })

  it('case 6 — delegation_started / delegation_ended notify both users (spec §2.8 last line; RED: NotificationRouter unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const S1 = world.actors.supervisor
    const S2 = await seedColleague()
    const { agent: admin } = await app.asStaff()

    const createRes = await admin
      .post('/api/delegations')
      .set('Idempotency-Key', 'm4-6-create')
      .send({
        from_user_id: S1.userAccountId,
        to_user_id: S2.userAccountId,
        scope_ref: world.org.openDepartmentId,
        station_id: supervisorStation.id,
        from_date: COVER_FROM,
        to_date: COVER_TO,
        reason: 'تغطية إجازة سنوية',
      })
    expect(createRes.status, createRes.text).toBe(201)
    const delegationId = (createRes.body as { id: string }).id
    expect(createRes.body).toMatchObject({ scope_label: 'التعبئة' })
    const { rows: stationRoles } = await ownerPool().query<{ name_ar: string }>(
      `SELECT r.name_ar
         FROM approval_station s
         JOIN role r ON r.id = s.role_id
        WHERE s.id = $1`,
      [supervisorStation.id],
    )
    expect(createRes.body.station_name_ar).toBe(stationRoles[0]?.name_ar)

    const { rows: accounts } = await ownerPool().query<{
      id: string
      display_name: string
    }>(
      'SELECT id, display_name FROM user_account WHERE id = ANY($1::text[])',
      [[S1.userAccountId, S2.userAccountId]],
    )
    const displayNames = new Map(accounts.map((account) => [account.id, account.display_name]))
    const fromDisplayName = displayNames.get(S1.userAccountId)
    const toDisplayName = displayNames.get(S2.userAccountId)
    if (!fromDisplayName || !toDisplayName) {
      throw new Error('case 6 fixture users must have display names')
    }

    const { rows: started } = await ownerPool().query<{
      recipient_user_id: string
      body_ar: string
    }>(
      `SELECT recipient_user_id, body_ar
         FROM notification
        WHERE kind = 'delegation_started' AND entity_id = $1`,
      [delegationId],
    )
    expect(
      started.map((r) => r.recipient_user_id).toSorted(),
      'both users notified on create — 0 rows today, NotificationRouter is owedBy',
    ).toEqual([S1.userAccountId, S2.userAccountId].toSorted())
    expect(new Set(started.map((row) => row.body_ar))).toEqual(
      new Set([`تفويض من ${fromDisplayName} إلى ${toDisplayName}: تغطية إجازة سنوية`]),
    )

    const revokeRes = await admin
      .post(`/api/delegations/${delegationId}/revoke`)
      .set('Idempotency-Key', 'm4-6-revoke')
      .send({ reason: 'انتهت الحاجة للتغطية' })
    expect(revokeRes.status, revokeRes.text).toBe(201)

    const { rows: ended } = await ownerPool().query<{
      recipient_user_id: string
      body_ar: string
    }>(
      `SELECT recipient_user_id, body_ar
         FROM notification
        WHERE kind = 'delegation_ended' AND entity_id = $1`,
      [delegationId],
    )
    expect(ended.map((r) => r.recipient_user_id).toSorted(), 'both users notified on revoke').toEqual(
      [S1.userAccountId, S2.userAccountId].toSorted(),
    )
    expect(new Set(ended.map((row) => row.body_ar))).toEqual(
      new Set([`انتهى التفويض بين ${fromDisplayName} و ${toDisplayName}: انتهت الحاجة للتغطية`]),
    )
  })

  it('case 7 — .../act is tenancy-scoped: asStaffOf(second) against R gets 404, never 403 (PD-191, ORCHESTRATION §2.5 A; RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const supervisorStation = stationOf(world.chain, 'supervisor')
    const R = world.records[0]!
    await seedSubjectAtStation({ recordId: R.id, stationId: supervisorStation.id })

    const control = await world.actors.supervisor.agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-7-control-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(control.status, 'route not registered yet — red for the right reason until P6-T03 lands').not.toBe(
      404,
    )

    const { agent } = await app.asStaffOf(second.id)
    const probe = await agent
      .post(`/api/approvals/${supervisorStation.id}/act`)
      .set('Idempotency-Key', `m4-7-probe-${R.id}`)
      .send({ subject_kind: 'attendance_record', subject_ref: R.id, decision: 'approve' })
    expect(probe.status, 'never 403 — a foreign-entity subject is a subject that does not exist').not.toBe(
      403,
    )
    expect(probe.status).toBe(404)
  })
})
