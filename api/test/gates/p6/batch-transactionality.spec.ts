import { type BatchResponse, batchResponseSchema, approvalQueueResponseSchema } from '@tajwal/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import {
  seedChainWorld,
  seedShutdownBatchFixture,
  seedSubjectAtStation,
  type ShutdownBatchFixture,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `batch-transactionality.spec.ts` — gate.md §2 "Platform checks", `api/test/gates/p6/`:
 *
 *   > A failure injected at subject 9,000 of 14,136 rolls back the batch, all actions
 *   > and all state moves; a retry with the same `Idempotency-Key` returns the stored
 *   > 409, a fresh key succeeds.
 *
 * PIN, CORRECTED AGAINST THE LANDED CODE (report, do not silently implement the
 * brief's guess — PD-190):
 *
 *   1. **The injected failure's status is 500, not 409.** `error-envelope.filter.ts`
 *      maps three shapes: a `ZodError` → 422, a `DomainError` → its own `.status`,
 *      a Nest `HttpException` → its own status. A trigger's `RAISE EXCEPTION` inside
 *      the batch's own transaction is none of those — it is a raw `Error` (a `pg`
 *      driver error wrapping the SQLSTATE), which falls to the filter's last branch:
 *      `res.status(500).json({code: 'InternalServerError', ...})`
 *      (`error-envelope.filter.ts:104-115`). The gate.md row's "409" is this file's
 *      own correction, cited here rather than implemented silently.
 *   2. **A retry with the SAME key does NOT return a stored 409.**
 *      `idempotency.interceptor.ts`'s `release()` (`:144-168`) is what a THROWN
 *      handler triggers: the claim row moves `in_flight → released`, never
 *      `complete` — nothing is stored for a failed attempt. `claim()`'s own
 *      `released` branch (`:102-115`) then lets the RETRY take the row over and run
 *      the handler again, exactly like a caller who had never sent the key before.
 *      So "the same key" and "a fresh key" behave IDENTICALLY once the injected
 *      failure is gone — both re-run the handler, and (with the trigger dropped)
 *      both succeed. This file demonstrates the same-key retry against the FULL
 *      14,136-row set (the injected-failure fixture) and a fresh-key success
 *      against an independent, small world — proving the general rule without a
 *      second 14,136-row build.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `WorkflowModule` is unregistered — the POST
 *   answers 404 today; every assertion states the FUTURE 500/200, never 404.
 * - **Reaches the writer.** The trigger fires on `approval_action` INSERTs the
 *   (nonexistent) `BatchService.batch` is supposed to make — nothing about the
 *   trigger or the rollback is fixture-written; the fixture only builds the 14,136
 *   subjects and the pending state, exactly as `m3-bulk-approve-except-flagged
 *   .spec.ts` does.
 * - **Golden not from the SUT.** The 9,000 threshold is this file's own injected
 *   failure point (spec asks for "a failure injected at subject 9,000"); the
 *   post-rollback counts (0 batches, 0 actions, 14,136 still at the supervisor with
 *   their original `current_station_since`) are asserted against the DATABASE, not
 *   against anything the route returned.
 * - **Negative control is reachable.** The trigger is DROPPED before the retry, so
 *   "the retry succeeds" is a real, falsifiable claim — a handler that always fails
 *   would fail this half too.
 * - **Pins sourced.** See the PIN block above; `error-envelope.filter.ts:104-115`;
 *   `idempotency.interceptor.ts:144-168`, `:102-115`.
 */

const TRIGGER_MESSAGE = 'p6t02c-injected-batch-failure-at-9000'

async function installFailureTrigger(): Promise<void> {
  await ownerPool().query(`
    CREATE OR REPLACE FUNCTION p6t02c_fail_batch_at_9000() RETURNS trigger
      LANGUAGE plpgsql AS $$
    DECLARE n INTEGER;
    BEGIN
      SELECT count(*) INTO n FROM approval_action WHERE batch_id = NEW.batch_id;
      IF n >= 9000 THEN
        RAISE EXCEPTION '${TRIGGER_MESSAGE}';
      END IF;
      RETURN NEW;
    END
    $$;
  `)
  await ownerPool().query(`
    CREATE TRIGGER p6t02c_fail_at_9000
      AFTER INSERT ON approval_action
      FOR EACH ROW EXECUTE FUNCTION p6t02c_fail_batch_at_9000();
  `)
}

async function dropFailureTrigger(): Promise<void> {
  await ownerPool().query('DROP TRIGGER IF EXISTS p6t02c_fail_at_9000 ON approval_action')
  await ownerPool().query('DROP FUNCTION IF EXISTS p6t02c_fail_batch_at_9000()')
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
  // WORKAROUND (found in review; the fix belongs in shared fixture code outside this
  // file's list): `seedExternalRepFixture` (fixtures/p1) derives its user_account id
  // from a LOCAL `n` defaulting to 1, independent of `fixtures/p0`'s module-level
  // `seededUsers` counter every staff `seedUser()` shares; `seedSession`'s own id is
  // `fixtureId('SESS' + userAccountId.slice(-4), 1)`, so the FIRST staff account this
  // file ever seeds and the external client rep `seedShutdownBatchFixture` seeds
  // right after it can derive the SAME session id from two DIFFERENT user_account
  // ids — a `session_pkey` fixture error, not a red-for-the-right-reason failure.
  // One throwaway `seedUser()` bumps the counter for the rest of this file's run
  // (module state survives `truncateAll()` — only the row itself is truncated).
  await seedUser()
})

afterAll(async () => {
  await app?.close()
})

afterEach(async () => {
  // Belt and braces: every `it()` below drops the trigger itself once it no longer
  // needs it, but a mid-test failure must never leave it installed for the NEXT file
  // (triggers are not business data — `truncateAll()`'s TRUNCATE does not touch DDL).
  await dropFailureTrigger()
})

describe('gates/p6 · batch-transactionality — an injected failure rolls back the whole batch', () => {
  it(
    'a failure at approval_action #9,000 of 14,111 rolls back everything; the same key retried after the ' +
      'trigger is dropped now succeeds (RED: route unregistered)',
    async () => {
      const world: ShutdownBatchFixture = await seedShutdownBatchFixture(app)
      const stationId = world.station.id
      const idempotencyKey = 'p6t02c-batch-tx-1'

      const { rows: beforeRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM attendance_record WHERE current_station_id = $1',
        [stationId],
      )
      expect(beforeRows[0]?.n, 'every record starts at the supervisor').toBe('14136')
      const { rows: sinceRows } = await ownerPool().query<{ id: string; current_station_since: string }>(
        'SELECT id, current_station_since::text FROM attendance_record WHERE current_station_id = $1',
        [stationId],
      )
      const sinceBefore = new Map(sinceRows.map((r) => [r.id, r.current_station_since]))

      const queueRes = await world.actors.supervisor.agent.get(
        `/api/approvals/${stationId}/queue?department_id=${world.departmentId}` +
          '&date_from=2026-05-01&date_to=2026-05-31&with_receipt=true',
      )
      expect(queueRes.status).toBe(200)
      const receiptId = approvalQueueResponseSchema.parse(queueRes.body).view_receipt_id as string

      await installFailureTrigger()
      const failed = await world.actors.supervisor.agent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', idempotencyKey)
        .send({
          scope: { department_id: world.departmentId, date_from: '2026-05-01', date_to: '2026-05-31' },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: receiptId,
          reason: 'دفعة اختبار — فشل محقون عند العنصر 9000',
        })
      // PIN (this file's own correction, see the header): an unmapped pg error is 500,
      // never 409 — the envelope filter maps no SQLSTATE, and a raw `Error` from a
      // trigger falls to its last branch (`InternalServerError`).
      expect(
        failed.status,
        `an injected trigger failure surfaces as the envelope's unmapped-error 500 — got ` +
          `${failed.status} (${failed.text})`,
      ).toBe(500)

      // ZERO approval_batch, ZERO approval_action for this scope — the WHOLE batch rolled back,
      // not just the row that tripped the trigger.
      const { rows: batchRows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM approval_batch WHERE station_id = $1',
        [stationId],
      )
      expect(batchRows[0]?.n, 'no approval_batch survives the rollback').toBe('0')
      const { rows: actionRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n FROM approval_action
          WHERE subject_ref = ANY($1::text[])`,
        [world.unflaggedIds],
      )
      expect(actionRows[0]?.n, 'no approval_action survives the rollback').toBe('0')

      // Every record — flagged and unflagged alike — is STILL at the supervisor, with its
      // ORIGINAL current_station_since (the move never committed).
      const { rows: afterRows } = await ownerPool().query<{
        id: string
        current_station_id: string
        current_station_since: string
      }>(
        `SELECT id, current_station_id, current_station_since::text FROM attendance_record
          WHERE id = ANY($1::text[])`,
        [world.allRecordIds],
      )
      expect(afterRows).toHaveLength(14136)
      for (const row of afterRows) {
        expect(row.current_station_id, `${row.id} never moved`).toBe(stationId)
        expect(row.current_station_since, `${row.id} keeps its original current_station_since`).toBe(
          sinceBefore.get(row.id),
        )
      }

      // Drop the trigger, then retry with the SAME Idempotency-Key. PD-190 CORRECTION:
      // `idempotency.interceptor.ts`'s `release()` means a failed attempt is NEVER
      // stored as `complete` — the claim goes `in_flight → released`, and a retry with
      // the same key takes the released row over and runs the handler AGAIN, exactly
      // as a caller who had never used the key. It does not return a stored 409.
      await dropFailureTrigger()
      const retried = await world.actors.supervisor.agent
        .post(`/api/approvals/${stationId}/batch`)
        .set('Idempotency-Key', idempotencyKey)
        .send({
          scope: { department_id: world.departmentId, date_from: '2026-05-01', date_to: '2026-05-31' },
          filter: { exclude_flagged: true },
          expected_count: 14111,
          view_receipt_id: receiptId,
          reason: 'دفعة اختبار — فشل محقون عند العنصر 9000',
        })
      expect(
        retried.status,
        `the SAME key, trigger dropped, RE-RUNS the handler (idempotency.interceptor.ts:144-168) — ` +
          `got ${retried.status} (${retried.text})`,
      ).toBe(200)
      const body: BatchResponse = batchResponseSchema.parse(retried.body)
      expect(body.approved_count).toBe(14111)

      const { rows: batchRowsAfterRetry } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM approval_batch WHERE station_id = $1',
        [stationId],
      )
      expect(batchRowsAfterRetry[0]?.n, 'the retry writes exactly one approval_batch').toBe('1')
    },
    900_000,
  )

  it('a fresh Idempotency-Key succeeds on an independent, small world (the general "not stored" rule, without a second 14,136-row build)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 3 })
    const station = world.chain.stations[0]!
    for (const record of world.records) {
      await seedSubjectAtStation({ recordId: record.id, stationId: station.id })
    }
    const queueRes = await world.actors.supervisor.agent.get(
      `/api/approvals/${station.id}/queue?department_id=${world.org.openDepartmentId}` +
        '&date_from=2026-05-01&date_to=2026-05-03&with_receipt=true',
    )
    expect(queueRes.status).toBe(200)
    const receiptId = approvalQueueResponseSchema.parse(queueRes.body).view_receipt_id as string

    const res = await world.actors.supervisor.agent
      .post(`/api/approvals/${station.id}/batch`)
      .set('Idempotency-Key', 'p6t02c-batch-tx-fresh-key')
      .send({
        scope: { department_id: world.org.openDepartmentId, date_from: '2026-05-01', date_to: '2026-05-03' },
        filter: { exclude_flagged: true },
        expected_count: 3,
        view_receipt_id: receiptId,
        reason: 'دفعة اختبار — مفتاح جديد',
      })
    expect(res.status, `a fresh key on an untouched scope — got ${res.status} (${res.text})`).toBe(200)
    expect((res.body as BatchResponse).approved_count).toBe(3)
  })
})
