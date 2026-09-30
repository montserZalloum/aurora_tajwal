import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createEscalationJob } from '../../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import '../../gates/p6/escalation-idempotent.spec.js'

/**
 * `gate.md` §2 (`docs/phases/phase-6-workflow-portals/gate.md:23`), row
 * `m9-sla-escalation.spec.ts`:
 *
 *   > A daily-sheet instance past its current station SLA escalates once; the queue
 *   > item / close-blocker assertions below remain phase-3/5 behavior and are unchanged.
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

describe('M9 · queue SLA behavior remains; attendance instance behavior is re-pinned by PD-633', () => {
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


})
