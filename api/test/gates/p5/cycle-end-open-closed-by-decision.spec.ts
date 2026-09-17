import { createPayCycleSchema, type ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { seedPayCycleFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:108`), `cycle-end-open-closed-by-decision.spec.ts`:
 *
 *   > `FR-PAY-16`
 *
 * `requirements.md:235` (FR-PAY-16): a cycle's end «may be either planned-and-editable or
 * open, closed by decision (both modes are real)». `0501:34-36` makes `period_end` NULL legal
 * only for `open_closed_by_decision`, and `0501:65-66` is the CHECK
 * `pay_cycle_open_ended_is_decided`; `0501:57-59` gives `closed_at` and `close_decided_by`
 * for exactly that mode. The Zod twin is `createPayCycleSchema.superRefine` (`cycle.ts:28-39`),
 * and the close body is `closePayCycleByDecisionSchema` (`cycle.ts:91-94`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/pay-cycles/{id}/close-by-decision` is
 *   unregistered, so it answers 404. The spec asserts the FUTURE 200 — red with
 *   `expected 200, got 404`, never `expect(status).toBe(404)`.
 * - **Reaches the writer.** `period_end`, `closed_at` and `close_decided_by` are the cycle
 *   service's outputs; the fixture only seeds the open-ended cycle (SUBJECT). The 23514/422
 *   schema halves are attempted directly and are green today.
 * - **Golden not from the SUT.** The NULL legality is `0501:65-66`; the 422 path is
 *   `cycle.ts:29-35`; `closed_at`/`close_decided_by` are `0501:57-59`.
 * - **Negative control is reachable.** A `planned_editable` cycle with NULL `period_end` is
 *   the forbidden shape and the schema/CHECK is shown to refuse it, so «NULL allowed» cannot
 *   be the schema accepting everything.
 * - **Pins sourced.** 200 for the POST that updates (CONVENTIONS §4, PD-178); 23514
 *   `pay_cycle_open_ended_is_decided` (`0501:65-66`); 422 Zod (`cycle.ts:29-35`); 404 tenancy
 *   (ORCHESTRATION §2.5 A).
 * - **Tenancy probe.** `POST /api/pay-cycles/{id}/close-by-decision` addresses an
 *   entity-scoped row by id — one call as `asStaffOf(second.id)`.
 */

describe('p5 gate · an open cycle is closed by decision, and a planned cycle may not be open-ended', () => {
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

  it('schema half — open_closed_by_decision with NULL period_end is allowed, planned_editable without an end raises 23514 (green today)', async () => {
    const openEnded = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: null,
      endMode: 'open_closed_by_decision',
      status: 'open',
      participants: [],
    })
    expect(openEnded.id, 'NULL period_end is legal for this mode (0501:65-66)').toBeTruthy()

    await expect(
      ownerPool().query(
        `INSERT INTO pay_cycle (id, kind, period_start, period_end, end_mode, status)
         VALUES ('PAYC-P5-OPEN-BAD', 'free_date', '2026-05-01', NULL, 'planned_editable', 'open')`,
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'pay_cycle_open_ended_is_decided' })

    // The same refusal at the wire schema (422, cycle.ts:29-35).
    const parsed = createPayCycleSchema.safeParse({
      kind: 'free_date',
      period_start: '2026-05-01',
      period_end: null,
      end_mode: 'planned_editable',
      pay_model_rule_id: null,
      advance_batch_id: null,
      declared_standard_day_hours: 12,
      work_package_ids: [],
    })
    expect(parsed.success, 'a planned cycle names its end (cycle.ts:29-35)').toBe(false)
  })

  it('POST /pay-cycles/{id}/close-by-decision sets period_end, closed_at and close_decided_by (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: null,
      endMode: 'open_closed_by_decision',
      status: 'open',
      participants: [],
    })
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/pay-cycles/${cycle.id}/close-by-decision`)
      .set('Idempotency-Key', 'p5-cycle-close-1')
      .send({ closed_at: '2026-06-02T00:00:00Z', note: 'أُقفل بقرار' })
    expect(response.status, `close-by-decision answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const { rows } = await ownerPool().query<{
      period_end: string | null
      closed_at: string | null
      close_decided_by: string | null
    }>(
      `SELECT period_end::text AS period_end, closed_at::text AS closed_at, close_decided_by
         FROM pay_cycle WHERE id = $1`,
      [cycle.id],
    )
    expect(rows[0]?.period_end, 'the decision sets the end (FR-PAY-16)').toBeTruthy()
    expect(rows[0]?.closed_at, 'and the moment').toBeTruthy()
    expect(rows[0]?.close_decided_by, 'and who decided (0501:57-59)').toBeTruthy()
    expect(org.siteId).toBeTruthy()
  })

  it('close-by-decision is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: null,
      endMode: 'open_closed_by_decision',
      status: 'open',
      participants: [],
    })

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .post(`/api/pay-cycles/${cycle.id}/close-by-decision`)
      .send({ closed_at: '2026-06-02T00:00:00Z' })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T17 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent
      .post(`/api/pay-cycles/${cycle.id}/close-by-decision`)
      .send({ closed_at: '2026-06-02T00:00:00Z' })
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity cycle is a cycle that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })
})
