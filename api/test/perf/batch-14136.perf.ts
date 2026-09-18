import { batchResponseSchema, type BatchResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { approvalQueueResponseSchema } from '@tajwal/contracts'
import { seedUser } from '../fixtures/p0/index.js'
import { seedShutdownBatchFixture, type ShutdownBatchFixture } from '../fixtures/p6/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md` §4 / spec §7 — approve-all-except-flagged, MEASURED:
 *
 *   | Approve-all-except-flagged | 14,136 subjects, one transaction | < 10 s end to
 *   | end, one `approval_action` per subject | PLAN (spec §2.5, §7) |
 *
 * The dataset is `fixtures/p6/shutdown-batch.ts`'s `seedShutdownBatchFixture()` — the
 * same 456 × 31 = 14,136-row shutdown population `m3-bulk-approve-except-flagged
 * .spec.ts` builds, 25 flagged (five each of the five §2.5 kinds) so the batch
 * approves 14,111. CORRECTNESS BEFORE THE CLOCK (PD-149): the action/batch counts
 * are asserted first; a fast run over fewer rows is caught by the count, never the
 * clock.
 *
 * RED TODAY, for the right reason: `WorkflowModule` is `@Module({})` (P6-T05 owns
 * the batch route) — the POST answers 404 and `expect(status).toBe(200)` fails
 * before the clock is ever read. This file states the FUTURE budget; it is not a
 * measurement of anything that runs yet.
 */

const BUDGET_MS = 10_000

describe(`phase-6 gate §4 · approve-all-except-flagged, 14,136 subjects (< ${BUDGET_MS / 1000} s)`, () => {
  let app: TestApp
  let world: ShutdownBatchFixture

  beforeAll(async () => {
    app = await createTestApp()
    // WORKAROUND (found in review; belongs in shared fixture code outside this
    // file's list): `seedExternalRepFixture`'s user_account id defaults independently
    // of `fixtures/p0`'s module-level `seededUsers` counter, so the FIRST staff
    // account this file ever seeds and `seedShutdownBatchFixture`'s external client
    // rep can derive the SAME `seedSession` id from two DIFFERENT user_account ids —
    // a `session_pkey` fixture error. One throwaway `seedUser()` bumps the counter.
    await seedUser()
    const fixtureStartedAt = Date.now()
    world = await seedShutdownBatchFixture(app)
    // eslint-disable-next-line no-console
    console.log(`batch-14136 fixture build: ${Date.now() - fixtureStartedAt} ms for 14,136 records`)
  }, 900_000)

  afterAll(async () => {
    await app?.close()
  })

  it(
    'approves 14,111 of 14,136 in one transaction, under the budget, one approval_action each',
    async () => {
      const queueRes = await world.actors.supervisor.agent.get(
        `/api/approvals/${world.station.id}/queue?department_id=${world.departmentId}` +
          '&date_from=2026-05-01&date_to=2026-05-31&with_receipt=true',
      )
      expect(queueRes.status, `the queue read must precede the batch — got ${queueRes.status} (${queueRes.text})`).toBe(
        200,
      )
      const receiptId = approvalQueueResponseSchema.parse(queueRes.body).view_receipt_id as string

      const started = performance.now()
      const batch = await world.actors.supervisor.agent
        .post(`/api/approvals/${world.station.id}/batch`)
        .set('Idempotency-Key', 'p6t02c-perf-batch-14136')
        .send({
          scope: { department_id: world.departmentId, date_from: '2026-05-01', date_to: '2026-05-31' },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: receiptId,
          reason: 'اعتماد جماعي — قياس الأداء (batch-14136)',
        })
      const elapsed = performance.now() - started

      expect(batch.status, `the batch must succeed — got ${batch.status} (${batch.text})`).toBe(200)
      const body: BatchResponse = batchResponseSchema.parse(batch.body)
      // eslint-disable-next-line no-console
      console.log(`batch-14136: ${elapsed.toFixed(0)} ms — approved ${body.approved_count}, excluded ${body.excluded.length}`)

      // CORRECTNESS FIRST.
      expect(body.approved_count, 'spec §6\'s own number').toBe(14111)
      expect(body.excluded).toHaveLength(25)

      const { rows: actionRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM approval_action WHERE batch_id = $1`,
        [body.batch_id],
      )
      expect(actionRows[0]?.n, 'one approval_action per subject (AD-3), never a compressed row').toBe('14111')

      const { rows: batchRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM approval_batch`,
      )
      expect(batchRows[0]?.n, 'ONE approval_batch — the whole set in one transaction').toBe('1')

      // THE CLOCK, SECOND.
      expect(elapsed, `spec §7: < ${BUDGET_MS} ms end to end`).toBeLessThan(BUDGET_MS)
    },
    600_000,
  )
})
