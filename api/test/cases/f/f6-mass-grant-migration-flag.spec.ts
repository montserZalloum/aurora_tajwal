import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { leaveBalanceOpeningResponseSchema } from '@tajwal/contracts'
import type { CreateLeaveBalanceOpeningInput, ErrorEnvelope } from '@tajwal/contracts'
import { seedLeaveTypesFixture, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * Case **F6** — `cases/f/f6-mass-grant-migration-flag.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:50` (§2.2, Group F):
 *
 *   > `f6-mass-grant-migration-flag.spec.ts` | 20+ workers granted exactly 48/24 h at once ⇒
 *   > flagged on opening-balance import, not a rule
 *
 * `docs/requirements.md:544` (case F6): «May anomaly: 20+ workers granted exactly 48 or 24
 * sick hours at once | unexplained mass grant (migration flag)». `spec.md:498` rules it out
 * of the engine: «F6's mass grant is a migration flag (phase 8), not a rule», and
 * `spec.md:672` (§4) gives the route: `POST /leave-balances/opening`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route is not registered yet; the positive control
 *   asserts `status !== 404` and today's real answer (404, unregistered) fails it — the
 *   sanctioned red of ORCHESTRATION §2.5 A ("a 404 on an unregistered route").
 * - **Reaches the writer.** The flag is the ROUTE's response; the fixture seeds only the
 *   persons and the leave type (the SUBJECT), never the response row.
 * - **Golden not from the SUT.** 48 h / 24 h and the 20-row count are requirements.md:544;
 *   the request wire is `createLeaveBalanceOpeningSchema` and the LANDED response is
 *   `leaveBalanceOpeningResponseSchema = { row, mass_grant, mass_grant_batch }`
 *   (`packages/contracts/src/payroll/leave.ts:114-126`).
 * - **Negative control is reachable.** The 20 rows are the reachable mass-grant shape; the
 *   assertion is that a `mass_grant` flag comes BACK, not that a rule fired.
 * - **Pins sourced.** POST that creates ⇒ 201 (CONVENTIONS §4, PD-178); a foreign entity's
 *   id ⇒ 404 in the envelope (CONVENTIONS §5, PD-191); PD-372 (the flag's wire home).
 * - **Tenancy probe.** `POST /leave-balances/opening` addresses a person by id in the body:
 *   one call as `asStaffOf(second.legalEntityId)` against the first entity's person asserts
 *   404, never 403.
 *
 * ## LANDED (PD-372, 0513)
 * The flag now has a wire home: `leaveBalanceOpeningResponseSchema` carries `mass_grant` and
 * `mass_grant_batch` (the batch's `count`, `opening_days`, `leave_type_id`, `as_of`). The
 * 20th IDENTICAL row (same `as_of`, same leave type, same `opening_days`) is the one that
 * makes the batch reach the flag's count; the first row of the batch answers `false`.
 */

const ROWS = 20
// 48 ledger h = 6 days at the 8 h day unit (requirements.md:544). A batch is IDENTICAL rows
// (same as_of, same leave type, same opening_days), so every row below is 6.00.
const MASS_GRANT_DAYS = '6.00' as const

describe('F6 · a 20-row opening-balance grant of exactly 48/24 h is flagged `mass_grant`', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    // `legal_entity` survives truncateAll() (setup.ts:57) — the probe must clean up.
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

  it('one batch of 20 rows (each exactly 48 or 24 h) returns the migration flag', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')

    const staff = await app.asStaff()
    let first: { status: number; body: unknown; text: string } | undefined
    let last: { status: number; body: unknown; text: string } | undefined
    for (let index = 0; index < ROWS; index += 1) {
      const person = await seedPersonFixture({ n: 900 + index, nameAr: `F6 ${index + 1}` })
      const body: CreateLeaveBalanceOpeningInput = {
        person_id: person.id,
        leave_type_id: sick,
        as_of: `${P5_PERIOD_MAY}-31`,
        opening_days: MASS_GRANT_DAYS,
        contract_year_anchor: '2026-01-01',
        reason_code_id: null,
      }
      const response = await staff.agent.post('/api/leave-balances/opening').send(body)
      if (index === 0) first = response
      last = response
    }

    // RED HERE: the route is not registered, so this answers 404 today. The assertion
    // documents tomorrow: a POST that creates answers 201 (CONVENTIONS §4, PD-178).
    expect(
      last?.status,
      'route not registered yet — red for the right reason until P5-T08 lands it',
    ).not.toBe(404)
    expect(last?.status, `expected 201 — got ${last?.status} (${last?.text})`).toBe(201)

    // The LANDED response shape (PD-372): the single-row response carries the flag.
    const firstBody = leaveBalanceOpeningResponseSchema.parse(first?.body)
    expect(firstBody.mass_grant, 'the batch is one row deep at the first row').toBe(false)

    // The 20th identical row makes the batch reach the flag's count — never a rule.
    const lastBody = leaveBalanceOpeningResponseSchema.parse(last?.body)
    expect(lastBody.mass_grant, 'an unexplained simultaneous grant is a migration event').toBe(true)
    expect(lastBody.mass_grant_batch?.count, 'the batch names its own count').toBeGreaterThanOrEqual(ROWS)
    expect(lastBody.mass_grant_batch?.opening_days).toBe(MASS_GRANT_DAYS)
    expect(lastBody.mass_grant_batch?.leave_type_id).toBe(sick)
  })

  it('TENANCY — a first-entity person_id is 404 to a caller in the second legal entity', async () => {
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')
    const person = await seedPersonFixture({ n: 999, nameAr: 'F6 كيان أول' })
    const body: CreateLeaveBalanceOpeningInput = {
      person_id: person.id,
      leave_type_id: sick,
      as_of: `${P5_PERIOD_MAY}-31`,
      opening_days: '6.00',
      contract_year_anchor: '2026-01-01',
      reason_code_id: null,
    }

    // CONTROL FIRST (PD-191): the same body as an entity-1 session must not 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent.post('/api/leave-balances/opening').send(body)
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T08 lands it',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post('/api/leave-balances/opening').send(body)
    expectTenancy404(response, 'POST /api/leave-balances/opening')
  })
})
