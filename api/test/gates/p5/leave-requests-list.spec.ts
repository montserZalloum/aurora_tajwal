import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { leaveRequestsResponseSchema } from '@tajwal/contracts'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/leave-requests-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named only the leave-request WRITES; P-5 serves a request list at
 * `GET /api/leave-requests?person=&as_of=` (`app/test/pages/p05.spec.tsx:47-51`,
 * PIN-NEEDED) in the `{rows, total_row_count}` envelope (PD-94). Permission
 * `payroll.leave.read` (`matrix.ts:1672`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The request row is the SUBJECT (`seedLeaveRequestFixture` is
 *   permitted for a read of requests); the list rows and the count are the route's
 *   outcome.
 * - **Golden not from the SUT.** The `as_of` bound (`from_date <= as_of`) is the route's
 *   documented filter; the count is the envelope's `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list (PD-191).
 * - **422 for an unknown key** (PD-178).
 */

describe('gate p5 · leave-requests-list: GET /leave-requests is scoped and counted (PD-94, PD-191)', () => {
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

  async function seedRequest(n: number): Promise<{ id: string; personId: string; personNameAr: string }> {
    const types = await seedLeaveTypesFixture()
    const sick = types['SICK']
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const person = await seedPersonFixture({ n })
    const contract = await seedContractFixture({ n, personId: person.id })
    const { id } = await seedLeaveRequestFixture({
      personId: person.id,
      contractId: contract.id,
      leaveTypeId: sick,
      from: '2026-08-01',
      to: '2026-08-20',
      days: '20.00',
      status: 'requested',
    })
    return { id, personId: person.id, personNameAr: person.nameAr }
  }

  it('serves the seeded request in a {rows, total_row_count} envelope', async () => {
    const seeded = await seedRequest(9301)

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/leave-requests')
    expect(response.status, response.text).toBe(200)
    const envelope = leaveRequestsResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.id).toBe(seeded.id)
    expect(envelope.rows[0]?.status).toBe('requested')
    expect(envelope.rows[0]?.person_id).toBe(seeded.personId)
    expect(envelope.rows[0]?.person_name_ar).toBe(seeded.personNameAr)
  })

  it('accepts canonical paging and keeps request-status totals over the full set (CONVENTIONS §4)', async () => {
    await seedRequest(9304)
    await seedRequest(9305)
    await seedRequest(9306)

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/leave-requests', {
      orderKey: 'id',
      totalsKeys: ['requested_count', 'approved_count', 'rejected_count', 'capped_count'],
      limit: 1,
    })
  })

  it('filters by person and by as_of', async () => {
    const seeded = await seedRequest(9302)

    const { agent } = await app.asStaff()
    const byPerson = await agent.get(`/api/leave-requests?person=${encodeURIComponent(seeded.personId)}`)
    expect(byPerson.status, byPerson.text).toBe(200)
    const personEnvelope = leaveRequestsResponseSchema.parse(byPerson.body)
    expect(personEnvelope.total_row_count).toBe(1)
    expect(personEnvelope.rows[0]?.id).toBe(seeded.id)

    // `as_of` keeps requests whose from_date had begun by that date.
    const byAsOf = await agent.get('/api/leave-requests?as_of=2026-08-01')
    expect(byAsOf.status, byAsOf.text).toBe(200)
    expect(leaveRequestsResponseSchema.parse(byAsOf.body).total_row_count).toBe(1)

    const beforeStart = await agent.get('/api/leave-requests?as_of=2026-07-01')
    expect(leaveRequestsResponseSchema.parse(beforeStart.body).total_row_count).toBe(0)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/leave-requests?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    await seedRequest(9303)

    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/leave-requests')
    expect(leaveRequestsResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/leave-requests')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = leaveRequestsResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity request').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
