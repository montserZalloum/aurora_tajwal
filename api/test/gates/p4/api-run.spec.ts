import { PeriodProposed, type ErrorEnvelope, type RunClassificationResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Subscription } from 'rxjs'
import { EventsController } from '../../../src/platform/sse.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { setPeriodLock } from '../../../src/operations/classification/index.js'

/**
 * `gate.md` §2, `gates/p4/api-run.spec.ts`:
 *
 *   > run: `Idempotency-Key` replay returns the same `run_id`; SSE progress events arrive; the
 *   > summary lists halts, opened and closed items.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/classification/run` is P4-T10's controller and is
 *   not registered yet, so the request answers Nest's router-miss 404 and the FUTURE 200 pin
 *   fails. The sanity guard excludes a 403/500 before the pin, exactly as
 *   `overtime-routes.spec.ts` does; the assertion is `toBe(200)`, never a 404.
 * - **Reaches the writer.** The route is the writer of `classification_run`; the fixture seeds
 *   only the department scope.
 * - **Golden not from the SUT.** spec §4's `{run_id}` response and the `Idempotency-Key` rule
 *   (CONVENTIONS §4); the run summary's `halts` / `queue_items_opened` / `queue_items_closed`
 *   fields are spec §4's own.
 * - **Negative control is reachable.** The replayed request must return the SAME `run_id`, so a
 *   service that started a second run fails.
 * - **Pins sourced.** spec §4, CONVENTIONS §4 (idempotency; `/api` prefix).
 * - **Tenancy probe.** `POST /classification/run` takes `scope`/`ref`, not a row id; the ref is
 *   scoped by the mandatory scope predicate. No by-id probe applies to the create path.
 * - **SSE (automated, bounded).** `GET /api/events` is phase-0's landed transport; P4-T10 owns
 *   the classification producer. This file subscribes to the real `EventsController.stream()`
 *   and waits, with a BOUNDED timer (2 s), for a message whose payload names the classification
 *   run. No producer exists today, so the bounded wait fails with a NAMED assertion — the red is
 *   the missing P4-T10 transport behaviour, not a hung test.
 */

function assertRouteSanity(response: { status: number; text: string }): void {
  expect([200, 404, 422], response.text).toContain(response.status)
  expect(response.status, 'not a permission failure wearing the route gap\'s clothes').not.toBe(403)
  expect(response.status, 'a registered controller that throws is not a missing route').not.toBe(500)
}

/**
 * Subscribes to the SSE stream and resolves with the first message whose payload names the
 * classification run, or rejects after `boundMs` with a named error. Bounded on purpose: a
 * stream that only heartbeats must not hang the suite.
 *
 * The subscription is established SYNCHRONOUSLY by this call, so a producer that emits a HOT
 * event the moment a run starts cannot be missed — callers subscribe BEFORE POSTing the run.
 * `let subscription` (never a `const` referenced from `next`) keeps a synchronous emission
 * from hitting the temporal dead zone; both the resolve and the timeout paths unsubscribe.
 */
function firstClassificationEvent(
  stream: { subscribe: (observer: { next: (message: { data: unknown }) => void }) => Subscription },
  boundMs: number,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let subscription: Subscription | undefined
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      subscription?.unsubscribe()
      fn()
    }
    const timer = setTimeout(() => {
      finish(() =>
        reject(
          new Error(
            `no classification progress event on /api/events within ${boundMs} ms — ` +
              'P4-T10 must publish classification run progress on the phase-0 SSE channel',
          ),
        ),
      )
    }, boundMs)
    subscription = stream.subscribe({
      next: (message) => {
        const text = JSON.stringify(message.data ?? message)
        if (text.includes('classification')) finish(() => resolve(text))
      },
    })
  })
}

describe('P4 · POST /api/classification/run and its run summary', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('starts a run, replays the Idempotency-Key to the same run_id, and reports the run summary', async () => {
    const org = await seedOrgFixture()
    // The T09 runner resolves the entity's ACTIVE system rule set before it opens the
    // running/complete row (spec §2.9); 1112 permits NULL only on a failed audit row. The
    // fixture seeds the org; this seeds the same valid active rule layer the T09 runner
    // gate specs use, effective from before the May 2026 period.
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const { agent } = await app.asStaff()
    const url = `/api/classification/run?scope=department&ref=${org.openDepartmentId}&period=2026-05`
    const key = 'p4-t03-api-run-1'

    const first = await agent.post(url).set('Idempotency-Key', key).send({})
    assertRouteSanity(first)
    expect(
      first.status,
      `the run route answers 200 — got ${first.status} (${first.text})`,
    ).toBe(200)
    if (first.status !== 200) return
    const firstBody = first.body as RunClassificationResponse
    expect(firstBody.run_id).toBeTruthy()

    const replay = await agent.post(url).set('Idempotency-Key', key).send({})
    expect(replay.status).toBe(200)
    expect((replay.body as RunClassificationResponse).run_id).toBe(firstBody.run_id)

    const summary = await agent.get(`/api/classification/runs/${firstBody.run_id}`)
    expect(summary.status).toBe(200)
    const envelope = summary.body as { halts?: unknown; queue_items_opened?: number; queue_items_closed?: number }
    expect(envelope.halts).toBeDefined()
    expect(envelope.queue_items_opened).toBeDefined()
    expect(envelope.queue_items_closed).toBeDefined()
  })

  it('keeps a failed run row when the public run is refused by a proposed period', async () => {
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4],
      restWeekdays: [],
      classify: false,
    })
    const accountingPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: month.period,
      status: 'proposed',
    })
    expect(month.dayCount).toBeGreaterThan(0)

    const { agent } = await app.asStaff()
    // Inject the race refusal after the runner has committed its setup row. The production
    // period lock normally short-circuits an already-proposed month as locked_skipped.
    const previousPeriodLock = setPeriodLock({
      isLocked: async () => {
        throw new PeriodProposed({ periodId: accountingPeriod.id, yearMonth: month.period })
      },
    })
    const response = await (async () => {
      try {
        return await agent
          .post(`/api/classification/run?scope=department&ref=${month.department.id}&period=${month.period}`)
          .set('Idempotency-Key', 'p4-t03-api-run-proposed-period')
          .send({})
      } finally {
        setPeriodLock(previousPeriodLock)
      }
    })()

    const { rows } = await ownerPool().query<{
      id: string
      status: string
      error: string | null
      finished_at: string | null
    }>(
      `SELECT id, status, error, finished_at::text AS finished_at
         FROM classification_run
        WHERE scope_kind = 'department' AND scope_ref = $1 AND period = $2
          AND trigger_kind = 'manual'
        ORDER BY started_at DESC, id DESC`,
      [month.department.id, month.period],
    )
    expect({ responseStatus: response.status, rows }).toMatchObject({
      responseStatus: 409,
      rows: [expect.objectContaining({
        status: 'failed',
        error: expect.stringContaining('proposed for close'),
        finished_at: expect.any(String),
      })],
    })
  })

  it('rejects a missing scope with the error envelope rather than starting a run', async () => {
    const { agent } = await app.asStaff()
    const response = await agent
      .post('/api/classification/run?period=2026-05')
      .set('Idempotency-Key', 'p4-t03-api-run-invalid')
      .send({})
    assertRouteSanity(response)
    expect(response.status).toBe(422)
    if (response.status !== 422) return
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBeTruthy()
  })

  it('emits classification run progress on the bounded SSE channel', async () => {
    const org = await seedOrgFixture()
    const { agent } = await app.asStaff()

    // Subscribe BEFORE starting the run: the promise establishes the subscription
    // synchronously, so a HOT classification event emitted when the run starts cannot be
    // missed. BOUNDED (2 s): a heartbeat-only stream rejects with the named transport error.
    const stream = app.nest.get(EventsController).stream()
    const firstEvent = firstClassificationEvent(stream, 2000)

    await agent
      .post(`/api/classification/run?scope=department&ref=${org.openDepartmentId}&period=2026-05`)
      .set('Idempotency-Key', 'p4-t03-api-run-sse')
      .send({})

    const event = await firstEvent
    expect(event).toContain('classification')
  })
})
