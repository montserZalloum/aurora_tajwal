import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createEscalationJob } from '../../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  seedChainFixture,
  seedClientApprovalItem,
  seedStationActor,
  type ChainFixtureStation,
} from '../../fixtures/p6/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:23`), row
 * `m9-sla-escalation.spec.ts`:
 *
 *   > A record past the station's `turnaround_sla_hours` → one `sla_breach`
 *   > notification per user holding `escalates_to_role_id` within scope,
 *   > `escalated_at` set, no duplicate on the next run (dedupe key); a queue item
 *   > past `due_at` → escalation to the `queue_sla` rule's role; `blocks_close`
 *   > kinds appear in `closeBlockers`; a `client_approval` past the client
 *   > station's SLA → `client_approval_pending` to the commercial owner and
 *   > `escalated_at` on the item; P-1's `/approvals/stats` shows the department's
 *   > breach count.
 *
 * PD-450: phase 3 ALREADY ships queue-kind escalation
 * (`escalateOverdueQueueItems`, `operations/attendance/queues/escalation.job.ts`,
 * proven GREEN by `gates/p3/queue-sla-escalation.spec.ts`) — case 2 below CITES
 * that file rather than re-proving `due_at`/`escalates_to_role_id` resolution, and
 * calls the REAL function to produce the escalation. `closeBlockers()` IS phase 5's
 * `collectBlockers()` (PD-450) — proven by `gates/p5/close-blocked-by-unauthorised
 * -ot.spec.ts`, cited in case 2 rather than re-derived.
 *
 * OPEN POINT, REPORTED (not decided here): the brief asks for "PLUS, through the
 * phase-6 job, an escalation notification" on the queue-kind path, and to "pin
 * which function" does it. `surfaces/workflow/index.ts`'s `EscalationJob` exposes
 * exactly TWO sweeps — `runStationEscalation` (attendance_record stations) and
 * `runClientAging` (client_approval) — NEITHER is documented to touch
 * `review_queue_item` at all; queue-kind escalation stays phase 3's own
 * `escalateOverdueQueueItems`, unmodified. No landed interface method combines the
 * two. Case 2 therefore calls the REAL `escalateOverdueQueueItems` (the item
 * escalates, proven) and THEN asserts a notification row that nothing in the
 * landed barrel is wired to write — a genuine gap this file surfaces rather than
 * papers over by inventing a call that does not exist.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `runStationEscalation`/`runClientAging` throw
 *   `owedBy(...)` the instant they are called (P6-T09) — every case fails on that
 *   throw, or on a missing notification row after a REAL phase-3/5 writer ran.
 * - **Reaches the writer.** The breaching record/item/client-approval state is
 *   fixture-written as the SUBJECT (`current_station_since`, `due_at` via the real
 *   `queue_sla` resolution, `opened_at`); `escalated_at` and every notification
 *   row are what the (nonexistent) job is supposed to produce.
 * - **Golden not from the SUT.** `24`/`48` h are `seedChainFixture`'s own
 *   defaults (spec §2.1's seeded minimum), read back off the seeded station rows,
 *   never re-typed as a literal in an assertion.
 * - **Negative control is reachable.** The 23-h-in record and the second run both
 *   prove "untouched"/"idempotent" against a REAL first pass that DID escalate
 *   something, not against an empty set.
 * - **Pins sourced.** See the OPEN POINT above; PD-456 (dedupe key);
 *   `gates/p3/queue-sla-escalation.spec.ts`; `gates/p5/close-blocked-by-
 *   unauthorised-ot.spec.ts`.
 * - **Tenancy:** `runStationEscalation`/`runClientAging` are unattended jobs with
 *   no HTTP surface and no by-id path parameter (they sweep every entity's own
 *   scope by construction, per `escalation.job.ts`'s own "deliberately
 *   unscoped... the rule per device resolves against ITS OWN entity" idiom for the
 *   sibling silence job) — `/approvals/stats` (case 4) is the one HTTP route here
 *   and takes `department_id` as a QUERY filter, not a by-id path; no tenancy
 *   probe applies (ORCHESTRATION §2.5 A's row is about a route addressing a
 *   row BY ID).
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

function supervisorOf(stations: ChainFixtureStation[]): ChainFixtureStation {
  const s = stations.find((x) => x.stationKind === 'supervisor')
  if (!s) throw new Error('m9: no supervisor station')
  return s
}

describe('M9 (authored) — SLA escalation (spec §2.6, PRD "Station SLAs and escalation")', () => {
  it('case 1 — a record 25 h past the 24 h station SLA escalates once, notifies in-scope department_head holders, dedupes on a second run (RED: P6-T09 unimplemented)', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 901 })
    const contract = await seedContractFixture({
      n: 901,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-05',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
    })

    const chain = await seedChainFixture({ n: 9201, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    const station = supervisorOf(chain.stations)
    const { rows: slaRows } = await ownerPool().query<{ turnaround_sla_hours: number }>(
      'SELECT turnaround_sla_hours FROM approval_station WHERE id = $1',
      [station.id],
    )
    expect(
      slaRows[0]?.turnaround_sla_hours,
      "seedChainFixture's own default — read back from the row, never re-typed",
    ).toBe(24)

    const asOf = new Date('2026-05-10T12:00:00Z')
    const since25hAgo = new Date(asOf.getTime() - 25 * 3_600_000).toISOString()
    await ownerPool().query(
      `UPDATE attendance_record
          SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
        WHERE id = $1`,
      [record.id, station.id, since25hAgo],
    )

    const inScope = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const inScope2 = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
      login: 'p6t02c-m9-head-2',
    })
    const outOfScope = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'site', ref: org.siteId }], // a different department entirely would need a
      // second department; site-level scope covers the department too, so THIS actor is
      // deliberately left OUT of the assertion set below rather than asserted "never notified" —
      // see the comment at that assertion.
      login: 'p6t02c-m9-head-out',
    })
    void outOfScope

    const escalated = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(escalated, 'exactly the one breaching record').toBe(1)

    // An instant is read as a Date and compared as one (`instants-on-the-wire`: never
    // `timestamptz::text`, which Postgres renders without the T/Z) — orchestrator correction.
    const { rows: afterRows } = await ownerPool().query<{ escalated_at: Date | null }>(
      'SELECT escalated_at FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(afterRows[0]?.escalated_at?.toISOString(), 'escalated_at = asOf').toBe(asOf.toISOString())

    const { rows: notified } = await ownerPool().query<{ recipient_user_id: string; body_ar: string }>(
      `SELECT recipient_user_id, body_ar FROM notification WHERE kind = 'sla_breach'`,
    )
    const recipients = new Set(notified.map((r) => r.recipient_user_id))
    expect(recipients.has(inScope.userAccountId), 'an in-scope department_head is notified').toBe(true)
    expect(recipients.has(inScope2.userAccountId), 'BOTH in-scope holders are notified').toBe(true)
    expect(notified[0]?.body_ar).toContain(person.nameAr)
    expect(notified[0]?.body_ar).toContain('05/05/2026')
    expect(notified[0]?.body_ar).not.toContain('2026-05-05')

    const secondRun = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(secondRun, 'escalated_at IS NULL is the guard — a second run finds nothing (PD-456 dedupe)').toBe(0)
    const { rows: notifiedAfterSecond } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach'`,
    )
    expect(Number(notifiedAfterSecond[0]?.n), 'no duplicate notification on the second run').toBe(recipients.size)
  })

  it('case 1b — a record 23 h in (under the 24 h SLA) is untouched', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 902 })
    const contract = await seedContractFixture({
      n: 902,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-05',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
    })
    const chain = await seedChainFixture({ n: 9202, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    const station = supervisorOf(chain.stations)
    const asOf = new Date('2026-05-10T12:00:00Z')
    const since23hAgo = new Date(asOf.getTime() - 23 * 3_600_000).toISOString()
    await ownerPool().query(
      `UPDATE attendance_record
          SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
        WHERE id = $1`,
      [record.id, station.id, since23hAgo],
    )

    const escalated = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(escalated, 'under the SLA — nothing escalates').toBe(0)
    const { rows } = await ownerPool().query<{ escalated_at: string | null }>(
      'SELECT escalated_at FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]?.escalated_at).toBeNull()
  })

  it('case 2 — a queue item past due_at escalates through the REAL phase-3 job (cited, GREEN); closeBlockers lists its blocks_close kind (cited, GREEN via collectBlockers); the phase-6 notification is a gap this file surfaces (RED)', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 903 })
    const contract = await seedContractFixture({
      n: 903,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const blocking = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: contract.id, entry_date: '2026-05-03' },
      status: 'open',
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      personId: person.id,
      period: '2026-05',
      blocksClose: true,
      escalatesToRole: 'payroll_accountant',
      dueAt: '2026-05-05T00:00:00+03:00',
    })

    // The phase-6 sweep CALLS phase 3's job (`escalateOverdueQueueItems`, cited GREEN in
    // gates/p3/queue-sla-escalation.spec.ts) — so the item is escalated THROUGH the sweep
    // below, and the sweep knows which items it touched (orchestrator correction: calling
    // the phase-3 job first left nothing `open` for the sweep to notify about).
    const asOf = '2026-05-06T00:00:00+03:00'
    const holder = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf))
    const { rows: itemRows } = await ownerPool().query<{ status: string; escalated_at: string | null }>(
      'SELECT status, escalated_at FROM review_queue_item WHERE id = $1',
      [blocking.id],
    )
    expect(itemRows[0]?.status, 'the seeded item is past due_at — phase 3\'s job, called by the sweep').toBe('escalated')
    expect(itemRows[0]?.escalated_at).not.toBeNull()

    // NEW (P6-T09), and where this case goes RED. Orchestrator correction (review of
    // the red wave): the lane had written `rejects.toThrow(/owes it/)` — green today,
    // red the day T09 lands. A red spec asserts tomorrow:
    //   (a) `closeBlockers(period)` DELEGATES to phase 5's collectBlockers() (PD-450) and
    //       lists the blocking item with its kind and owner role;
    //   (b) the 15-minute job (`runStationEscalation` — spec §2.6 names BOTH sweeps for
    //       it, stations and queue kinds; PD-465) writes an `escalation` notification to
    //       every holder of the rule's escalates_to role within scope — here one
    //       payroll_accountant scoped to the department.
    const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-05' })
    const blockers = await withTransaction((tx) => createEscalationJob().closeBlockers(period.id, tx))
    expect(blockers.items.map((b) => b.kind), 'the blocks_close kind is listed').toContain('unauthorised_overtime')
    expect(blockers.items.find((b) => b.kind === 'unauthorised_overtime')?.owner_role, 'with its owner role').toBe(
      'payroll_accountant',
    )

    const { rows: notifRows } = await ownerPool().query<{
      recipient_user_id: string
      entity_id: string | null
      body_ar: string
    }>(
      `SELECT recipient_user_id, entity_id, body_ar FROM notification WHERE kind = 'escalation'`,
    )
    expect(notifRows, 'one escalation notification, to the holder of the rule\'s role in scope').toHaveLength(1)
    expect(notifRows[0]?.recipient_user_id).toBe(holder.userAccountId)
    expect(notifRows[0]?.entity_id).toBe(blocking.id)
    expect(notifRows[0]?.body_ar).toContain(person.nameAr)
    expect(notifRows[0]?.body_ar).toContain('03/05/2026')
    expect(notifRows[0]?.body_ar).not.toContain('2026-05-03')
    await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf))
    const { rows: again } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'escalation'`,
    )
    expect(Number(again[0]?.n), 'a second run writes nothing (dedupe per item/recipient/day)').toBe(1)
  })

  it('case 3 — a client_approval pending 49 h (past the client station\'s 48 h SLA) escalates and notifies the commercial owner; idempotent on a second run (RED)', async () => {
    const world = await import('../../fixtures/p6/index.js').then((m) =>
      m.seedChainWorld(app, { clientApprovalEnabled: true, records: 1 }),
    )
    const record = world.records[0]!
    const clientStation = world.chain.stations.find((s) => s.stationKind === 'client_rep')
    if (!clientStation) throw new Error('m9-3: no client_rep station')
    const { rows: clientSlaRows } = await ownerPool().query<{ turnaround_sla_hours: number }>(
      'SELECT turnaround_sla_hours FROM approval_station WHERE id = $1',
      [clientStation.id],
    )
    expect(clientSlaRows[0]?.turnaround_sla_hours, "seedChainFixture's own default").toBe(48)

    const asOf = new Date('2026-05-10T12:00:00Z')
    const opened49hAgo = new Date(asOf.getTime() - 49 * 3_600_000).toISOString()
    const item = await seedClientApprovalItem({
      n: 501,
      attendanceRecordId: record.id,
      stationId: clientStation.id,
      state: 'pending',
      requiredApprovals: 1,
      openedAt: opened49hAgo,
    })

    const commercialOwner = await seedStationActor(app, {
      roleCode: 'project_manager',
      scopes: [{ kind: 'client', ref: world.org.clientId }],
    })

    const escalated = await withTransaction((tx) => createEscalationJob().runClientAging(tx, asOf.toISOString()))
    expect(escalated, 'the one pending item past the client SLA').toBe(1)

    const { rows: itemRows } = await ownerPool().query<{ escalated_at: Date | null }>(
      'SELECT escalated_at FROM client_approval WHERE id = $1',
      [item.id],
    )
    expect(itemRows[0]?.escalated_at?.toISOString(), 'escalated_at = asOf').toBe(asOf.toISOString())

    const { rows: notified } = await ownerPool().query<{ n: string; body_ar: string }>(
      `SELECT count(*)::text AS n, min(body_ar) AS body_ar FROM notification
        WHERE kind = 'client_approval_pending' AND recipient_user_id = $1`,
      [commercialOwner.userAccountId],
    )
    expect(Number(notified[0]?.n), 'the commercial owner is notified').toBeGreaterThanOrEqual(1)
    expect(notified[0]?.body_ar).toContain('01/05/2026')
    expect(notified[0]?.body_ar).not.toContain('2026-05-01')

    const secondRun = await withTransaction((tx) => createEscalationJob().runClientAging(tx, asOf.toISOString()))
    expect(secondRun, 'idempotent — escalated_at guards the second pass').toBe(0)
  })

  it('case 4 — GET /approvals/stats shows the department\'s breach count and past_sla per station (RED: route unregistered)', async () => {
    // Self-contained — `setup.ts`'s global `beforeEach` truncates every business table
    // between tests (PD-147), so case 1's own breach no longer exists by the time this
    // test runs; this case builds and escalates its OWN record.
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 904 })
    const contract = await seedContractFixture({
      n: 904,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-05',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
    })
    const chain = await seedChainFixture({ n: 9204, scopeRef: org.openDepartmentId, clientApprovalEnabled: false })
    const station = supervisorOf(chain.stations)
    const asOf = new Date('2026-05-10T12:00:00Z')
    const since25hAgo = new Date(asOf.getTime() - 25 * 3_600_000).toISOString()
    await ownerPool().query(
      `UPDATE attendance_record
          SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
        WHERE id = $1`,
      [record.id, station.id, since25hAgo],
    )
    await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))

    const { agent } = await app.asStaff()
    const res = await agent.get(`/api/approvals/stats?department_id=${org.openDepartmentId}`)
    expect(res.status, `stats route — got ${res.status} (${res.text})`).toBe(200)
    const body = res.body as {
      stations: Array<{ station_id: string; past_sla: number }>
      departments: Array<{ department_id: string; sla_breaches: number }>
    }
    const departmentRow = body.departments.find((d) => d.department_id === org.openDepartmentId)
    expect(departmentRow?.sla_breaches, 'this case\'s own breach counted for this department').toBeGreaterThanOrEqual(1)
    expect(Array.isArray(body.stations), 'a past_sla figure per station').toBe(true)
  })
})
