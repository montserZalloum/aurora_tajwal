import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CompletenessReport } from '../../../src/kernel/rules/index.js'
import { fixtureId, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P4-FIX-10 — the bodyless completeness POST A-12 actually sends (P4-T14 repair scope 5).
 *
 * The T14 gate found the A-12 button failing on a real server:
 *
 *   > Clicking A-12's normal completeness button produces a server error: its bodyless
 *   > request reaches `body.period` on undefined.
 *
 * THE CONTRACT THIS PINS. A-12's «تشغيل فحص الاكتمال» button calls
 * `runCheck.mutate(undefined, …)` (`app/src/pages/admin/A12Completeness.tsx:178`), and the
 * hook deliberately sends no payload when no period is supplied
 * (`app/src/api/rules.ts:378-382`). The controller is written to DEFAULT the period when the
 * caller does not name one: `rule-set.controller.ts:139` intends
 * `today().slice(0, 7)`. But it evaluates `body.period` on a body Nest supplies as
 * `undefined` for a request with no `content-type` and no payload, so the default branch is
 * unreachable and a run the UI is designed to make answers 500
 * (`InternalServerError`, message_en `Cannot read properties of undefined (reading 'period')`).
 *
 * WHAT THIS FILE IS. The smallest focused control for that boundary, over the real HTTP
 * stack (`createTestApp` — the same interceptor chain, guard and filter `main.ts` installs) and
 * the real handler. It seeds one draft rule set and NO contracts, so the checker enumerates an
 * empty population and returns a well-formed zero-row report: no auth, seed, date or corpus
 * fixture is under test, and the only way the request can fail is the boundary itself. The
 * second case sends an explicit `{ period }` with the same fixture; it is green on the current
 * code and isolates the bodyless failure to the missing body rather than to the setup.
 *
 * The explicit-period contract also has existing coverage at the fixture-heavy end
 * (`gates/p1/contract-cohort-source.spec.ts:768` posts `{ period: PERIOD }` and asserts the
 * report over a real contract population); it is not duplicated here.
 *
 * Red on the current code, green once the handler tolerates the absent body
 * (`body?.period ?? today().slice(0, 7)`, or an equivalent default).
 */

/** One draft set is all `loadSet()` needs; the version hash comes from the seed. */
const SET_ID = fixtureId('SETBODYLESS', 1)

/** A valid "YYYY-MM", so the control never depends on the wall clock. */
const EXPLICIT_PERIOD = '2026-05'

describe('POST /api/rule-sets/{id}/completeness-check — the bodyless request A-12 sends', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('accepts a bodyless POST and reaches the checker on the default period', async () => {
    await seedDraftRuleSet({ id: SET_ID })
    const { agent } = await app.asStaff()

    // Exactly `useCompleteness().mutate()`: no `.send()`, no `content-type`, no body.
    // A-12 can only make this request this way, so the handler has to accept it.
    const response = await agent.post(`/api/rule-sets/${SET_ID}/completeness-check`)

    // The falsifier: on the current code this is 500 with `message_en` naming the
    // dereference of `body.period`; the assertion's message prints that envelope.
    expect(
      response.status,
      `a bodyless completeness POST must reach the checker, not throw on body.period; ` +
        `got ${response.status} ${response.text}`,
    ).toBeLessThan(300)

    // Reaching the checker — not merely answering 2xx — means a real report came back
    // for the set that was checked. `cohortCount` is the denominator the checker
    // enumerated: zero here because this focused fixture seeds no contracts, which is
    // the number a short-circuited or stubbed handler could not produce.
    const report = response.body as CompletenessReport
    expect(report.ruleSetId, response.text).toBe(SET_ID)
    expect(report.cohortCount, response.text).toBe(0)
    expect(report.rows, response.text).toEqual([])
  })

  it('still honours an explicit { period } body — the control that isolates the dereference', async () => {
    await seedDraftRuleSet({ id: SET_ID })
    const { agent } = await app.asStaff()

    // Green on the current code. It proves the fixture, the session, the permission and
    // the route are all sound, so the bodyless failure above can only be the absent body.
    const response = await agent
      .post(`/api/rule-sets/${SET_ID}/completeness-check`)
      .send({ period: EXPLICIT_PERIOD })

    expect(response.status, response.text).toBeLessThan(300)
    const report = response.body as CompletenessReport
    expect(report.ruleSetId, response.text).toBe(SET_ID)
    expect(report.cohortCount, response.text).toBe(0)
  })
})
