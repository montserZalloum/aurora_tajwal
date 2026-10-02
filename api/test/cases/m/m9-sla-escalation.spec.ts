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

/** Re-pinned by PD-659: sheet SLA escalation uses approval_instance clocks.
 * This case retains the phase-3 queue-item escalation and phase-5 close-blocker
 * assertions, and verifies their notifications through the scheduled workflow sweep.
 * Daily-sheet station SLA behavior has its own coverage in escalation-idempotent.spec.ts.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('M9 · queue and instance SLA behavior re-pinned by PD-659', () => {
  it('escalates a due queue item and notifies its in-scope holder; closeBlockers lists the blocking kind', async () => {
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

    // PD-659: the scheduled sweep runs the phase-3 queue escalator and notifies every
    // holder of the resolved role within the item scope.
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
