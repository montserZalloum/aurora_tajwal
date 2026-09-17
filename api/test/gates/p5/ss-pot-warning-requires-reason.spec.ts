import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gates/p5/ss-pot-warning-requires-reason.spec.ts` — `gate.md:101` (§2.3):
 *
 *   > … · **`ss-pot-warning-requires-reason.spec.ts`** · `ss-ceiling-2026-3733.spec.ts` |
 *   > 8 real days = 8; reservation visible then posted; **warnings**; the ceiling row
 *
 * `docs/PRD.md:1784` (§5.5.6): «Divergence between the registered pot and actual pay raises a
 * **warning requiring a reason**». `spec.md:249-250`: «`pot_warning ∈ {none, pot_below_actual,
 * pot_above_actual, pot_above_ceiling}`, `warning_reason_code_id NULL` (**a warning REQUIRES a
 * reason — §5.5.6**)». The route is `POST /ss-assessments/{person}/{month}/acknowledge-warning`
 * (`spec.md:668`) and the wire contract makes the reason mandatory by TYPE:
 * `acknowledgeSsWarningSchema = strictObject({ reason_code_id: id, note })`
 * (`packages/contracts/src/payroll/ss.ts:36-39`), so an acknowledgement without a reason is a
 * Zod refusal (422), never a stored acknowledgement.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route is not registered yet; the control asserts
 *   `status !== 404` and today's real answer (404, unregistered) fails it — ORCHESTRATION
 *   §2.5 A's sanctioned red («a 404 on an unregistered route»).
 * - **Reaches the writer.** The person and month in the path are the SUBJECT; the
 *   acknowledgement and its reason are the ROUTE's, never a fixture's.
 * - **Golden not from the SUT.** «a warning needs a reason» is PRD.md:1784 / spec.md:249-250;
 *   the payload shape is ss.ts:36-39.
 * - **Negative control is reachable.** The SAME body WITH a `reason_code_id` is the admissible
 *   request; the case's body omits it, so the only difference is the reason.
 * - **Pins sourced.** gate.md:101; PRD.md:1784; spec.md:249-250,668; ss.ts:36-39; a Zod
 *   refusal is 422 (CONVENTIONS §4, PD-178); a foreign entity's id is 404 (CONVENTIONS §5,
 *   PD-191).
 * - **Tenancy probe.** The route addresses `{person}/{month}` by path id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's person asserts 404.
 */

const ACK_PATH = '/api/ss-assessments/P5-FIRST-ENTITY-PERSON/2026-05/acknowledge-warning'

describe('gate p5 · ss-pot-warning-requires-reason: acknowledging a pot warning without a reason is 422', () => {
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

  function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
    expect(response.status, `${where}: never 403 (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
    expect(response.status, `${where}: a foreign-entity row does not exist — got ${response.status} (${response.text})`).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
    expect(envelope.code).toBe('NotFoundException')
  }

  it('a missing reason_code_id is refused 422 — an acknowledgement is never silent', async () => {
    const staff = await app.asStaff()
    // No reason_code_id: the one field the contract requires for an acknowledgement.
    const response = await staff.agent.post(ACK_PATH).send({ note: 'بدون سبب' })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's
    // real answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T10 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('the admissible shape carries a reason_code_id (negative control for the 422)', async () => {
    const staff = await app.asStaff()
    const response = await staff.agent.post(ACK_PATH).send({ reason_code_id: 'P5-RC-P03', note: 'فارق الوعاء' })

    // RED HERE: unregistered route (403 would be the permission layer, which is not what this
    // file is about — the account is fully permitted on purpose, PD-164).
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T10 lands it',
    ).not.toBe(404)
    expect(response.status, `expected 200/201, never 403 — got ${response.status} (${response.text})`).not.toBe(403)
  })

  it('TENANCY — a first-entity person in the path is 404 to a caller in the second legal entity', async () => {
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(ACK_PATH).send({ reason_code_id: 'P5-RC-P03', note: 'control' })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T10 lands it',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(ACK_PATH).send({ reason_code_id: 'P5-RC-P03', note: 'foreign' })
    expectTenancy404(response, 'POST /api/ss-assessments/{person}/{month}/acknowledge-warning')
  })
})
