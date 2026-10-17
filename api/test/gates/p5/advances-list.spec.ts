import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { advanceListResponseSchema } from '@tajwal/contracts'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/advances-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named no `GET /advances`; P-6 (`app/test/pages/p06.spec.tsx:50-56`) serves one
 * at `GET /api/advances?cycle=` in the `{rows, total_row_count}` envelope (PD-94), and
 * `serveList()` (`p06.spec.tsx:213-217`) is the served shape this route honours. The
 * permission is the module's existing read code `payroll.advance.read`
 * (`api/test/authz/matrix.ts:1619`) — no code is invented.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The seeded advances are the SUBJECT (`seedAdvanceFixture` is
 *   permitted for the advance list); the rows, their order and the count are the route's
 *   outcome.
 * - **Golden not from the SUT.** The ordering rule `created_at DESC, id` is the task's
 *   and CONVENTIONS §4's; the count is the envelope's own `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list, never the first
 *   entity's rows (PD-191, CONVENTIONS §5) — and never a 403, which would be the
 *   permission guard wearing the wrong clothes.
 * - **422 for an unknown key.** The query schema is a `strictObject`; Zod's refusal is
 *   422 (PD-178).
 */

describe('gate p5 · advances-list: GET /advances is scoped, filtered and counted (PD-94, PD-191)', () => {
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

  it('serves the seeded advances in a {rows, total_row_count} envelope, newest created_at first', async () => {
    const person = await seedPersonFixture({ n: 9001 })
    const first = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '50.0000',
      status: 'requested',
    })
    const later = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '75.0000',
      status: 'requested',
    })

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/advances')
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.total_row_count, 'PD-94: total_row_count is the envelope’s own count').toBe(2)
    expect(envelope.rows.map((row) => row.id).toSorted()).toEqual([first.id, later.id].toSorted())
    expect(envelope.rows.every((row) => row.person_name_ar === person.nameAr)).toBe(true)
    expect(envelope.rows.every((row) => row.master_job_number === person.masterJobNumber)).toBe(true)
    expect(envelope.rows.every((row) => row.recovered_amount === '0.0000' && row.outstanding_amount === '0.0000')).toBe(true)

    const times = envelope.rows.map((row) => Date.parse(row.created_at))
    expect(times, 'rows are not ordered created_at DESC').toEqual([...times].toSorted((a, b) => b - a))
  })

  it('accepts canonical paging and keeps advance totals over the full set (CONVENTIONS §4)', async () => {
    const person = await seedPersonFixture({ n: 9005 })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '50.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '75.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '100.0000', status: 'requested' })

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/advances', {
      orderKey: 'id',
      totalsKeys: ['by_status', 'outstanding_total'],
      limit: 1,
    })
  })

  it('filters by person', async () => {
    const kept = await seedPersonFixture({ n: 9002 })
    const other = await seedPersonFixture({ n: 9003 })
    await seedAdvanceFixture({ personId: kept.id, requestedAmount: '10.0000', status: 'requested' })
    await seedAdvanceFixture({ personId: other.id, requestedAmount: '20.0000', status: 'requested' })

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/advances?person=${encodeURIComponent(kept.id)}`)
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.person_id).toBe(kept.id)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/advances?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    const person = await seedPersonFixture({ n: 9004 })
    await seedAdvanceFixture({ personId: person.id, requestedAmount: '99.0000', status: 'requested' })

    // CONTROL FIRST (PD-191): the same-entity call must not be empty.
    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/advances')
    expect(advanceListResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/advances')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = advanceListResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity advance').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
