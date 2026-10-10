import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { leaveTypeResponseSchema, type ErrorEnvelope } from '@tajwal/contracts'
import { seedLeaveTypesFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/leave-type-read.spec.ts` — P5-FIX-01.
 *
 * spec §4 named `GET /leave-types`, `POST` and `PUT /leave-types/{id}` — no single read;
 * A-7's tier editor needs one (`app/test/pages/a07.spec.tsx:46-50`, PIN-NEEDED). This
 * route serves `GET /api/leave-types/{id}` → `LeaveTypeResponse` (the PUT sibling's own
 * schema, `packages/contracts/src/payroll/leave.ts:68`). Permission `payroll.leave.read`
 * (`matrix.ts:1672`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The leave types + tiers are the SUBJECT (loaded by
 *   `seedLeaveTypesFixture` from `db/seed/p5/leave-types.ts`); the response is the
 *   route's outcome.
 * - **Golden not from the SUT.** SICK's three tiers are the seed's own statutory ladder
 *   (`leave-types.ts:83-108`); the window is the shipped `per_contract_year`.
 * - **Tenancy probe.** A second-entity caller gets 404 in the error envelope, never 403
 *   and never the first entity's type (PD-191, CONVENTIONS §5).
 */

describe('gate p5 · leave-type-read: GET /leave-types/{id} returns the type with its tiers (PD-94, PD-191)', () => {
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

  it('serves the type, its live tiers and its accrual window', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types['SICK']
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK type')

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/leave-types', {
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    const response = await agent.get(`/api/leave-types/${sick}`)
    expect(response.status, response.text).toBe(200)
    const parsed = leaveTypeResponseSchema.parse(response.body)
    expect(parsed.leave_type.id).toBe(sick)
    expect(parsed.leave_type.kind).toBe('sick')
    expect(parsed.tiers).toHaveLength(3)
    expect(parsed.tiers.some((tier) => tier.condition_kind === 'hospitalised')).toBe(true)
    expect(parsed.tiers.some((tier) => tier.condition_kind === 'medical_committee')).toBe(true)
    expect(parsed.window_kind).toBe('per_contract_year')
    expect(parsed.contiguity_errors).toEqual([])
  })

  it('rejects kind on PUT and leaves the stored type kind unchanged', async () => {
    const types = await seedLeaveTypesFixture()
    const sick = types['SICK']
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK type')

    const { agent } = await app.asStaff()
    const before = await agent.get(`/api/leave-types/${sick}`)
    expect(before.status, before.text).toBe(200)
    const type = leaveTypeResponseSchema.parse(before.body)
    expect(type.leave_type.kind).toBe('sick')

    const refused = await agent.put(`/api/leave-types/${sick}`).send({
      kind: 'other',
      name_ar: type.leave_type.name_ar,
      annual_entitlement_days: type.leave_type.annual_entitlement_days,
      accrual_rule: type.leave_type.accrual_rule,
      carries_over: type.leave_type.carries_over,
      expires_with_contract_year: type.leave_type.expires_with_contract_year,
      balance_cap_days: type.leave_type.balance_cap_days,
      requires_document: type.leave_type.requires_document,
      direct_grant: type.leave_type.direct_grant,
      counts_toward_rest_week: type.leave_type.counts_toward_rest_week,
      window_kind: type.window_kind,
      tiers: type.tiers.map((tier) => ({
        sequence: tier.sequence,
        from_day: tier.from_day,
        to_day: tier.to_day,
        pay_percentage: tier.pay_percentage,
        condition_kind: tier.condition_kind,
        condition_evidence_required: tier.condition_evidence_required,
      })),
    })
    expect(refused.status, refused.text).toBe(422)

    const after = await agent.get(`/api/leave-types/${sick}`)
    expect(after.status, after.text).toBe(200)
    expect(leaveTypeResponseSchema.parse(after.body).leave_type.kind).toBe('sick')
  })

  it('TENANCY — a first-entity type is 404 to a second-entity caller, never 403', async () => {
    const types = await seedLeaveTypesFixture()
    const annual = types['ANNUAL']
    if (annual === undefined) throw new Error('seedLeaveTypesFixture returned no ANNUAL type')

    // CONTROL FIRST (PD-191): the same-entity call must not 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent.get(`/api/leave-types/${annual}`)
    expect(controlResponse.status, controlResponse.text).toBe(200)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get(`/api/leave-types/${annual}`)
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
    expect(Object.keys(envelope).toSorted()).toEqual([
      'code',
      'details',
      'message_ar',
      'message_en',
      'trace_id',
    ])
  })
})
