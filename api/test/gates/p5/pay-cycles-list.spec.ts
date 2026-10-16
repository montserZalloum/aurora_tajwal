import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { payCycleAdvanceWindowsResponseSchema, payCyclesResponseSchema } from '@tajwal/contracts'
import { seedAdvanceRequestWindowFixture, seedPayCycleFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/pay-cycles-list.spec.ts` — PD-421 (the free-date cycle is unreachable from
 * the screens: spec §4 named every `/pay-cycles` write but never the list).
 *
 * spec §4 (spec.md:675) registers `POST /pay-cycles`, `PUT /pay-cycles/{id}`,
 * `POST /pay-cycles/{id}/participants`, `POST /pay-cycles/{id}/close-by-decision` and
 * `GET /pay-cycles/{id}/halves` — no read returns a cycle the caller did not just
 * create. P-2's picker, P-9's list and P-12's selector all need that read, so the route
 * answers `{rows, total_row_count}` (PD-94) scoped by legal entity (PD-191) and filtered
 * by `status` and by the date window a cycle overlaps (`payCyclesQuerySchema`,
 * `cycle.ts`). It is the same class as P5-FIX-01's six unnamed list routes (PD-400).
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The seeded cycles are the SUBJECT (`seedPayCycleFixture`);
 *   the rows, their order and the counts are the route's outcome.
 * - **Golden not from the SUT.** The envelope is `payCyclesResponseSchema` (PD-94); the
 *   ordering rule `period_start DESC` is the ruling's; the overlap predicate is the
 *   ruling's.
 * - **Negative control is reachable.** A window that overlaps nothing answers zero rows,
 *   and an unknown query key is a 422 (`strictObject`, PD-178).
 * - **Tenancy probe.** A second-entity session sees an EMPTY list, never the first
 *   entity's cycles (PD-191, CONVENTIONS §5) — 200 with zero rows, never a 403.
 * - **Pins sourced.** PD-421; PD-94; PD-191; `cycle.ts` `payCyclesQuerySchema`.
 */

describe('gate p5 · pay-cycles-list: GET /pay-cycles is scoped, filtered and counted (PD-421, PD-94, PD-191)', () => {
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

  it('serves the scoped cycles in a {rows, total_row_count} envelope, period_start DESC', async () => {
    const { agent, userAccountId } = await app.asStaff({ login: 'p5-pay-cycles-list-opened' })
    const earlier = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-16',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
      openedBy: userAccountId,
    })
    const later = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
      openedBy: userAccountId,
    })

    const response = await agent.get('/api/pay-cycles')
    expect(response.status, response.text).toBe(200)
    const envelope = payCyclesResponseSchema.parse(response.body)
    expect(envelope.total_row_count, 'PD-94: total_row_count is the envelope’s own count').toBe(2)
    expect(
      envelope.rows.map((row) => row.id),
      'rows are not ordered period_start DESC',
    ).toEqual([later.id, earlier.id])
    expect(envelope.rows[0]?.participant_count).toBe(0)
    expect(envelope.rows[0]?.payslip_count).toBe(0)
    expect(envelope.rows[0]?.opened_by_display_name).toBe('p5-pay-cycles-list-opened')
  })

  it('accepts canonical paging and keeps the full-set count across pages (CONVENTIONS §4)', async () => {
    await seedPayCycleFixture({ kind: 'free_date', periodStart: '2026-04-15', periodEnd: '2026-04-30', endMode: 'planned_editable', status: 'open', participants: [] })
    await seedPayCycleFixture({ kind: 'free_date', periodStart: '2026-05-15', periodEnd: '2026-05-30', endMode: 'planned_editable', status: 'open', participants: [] })
    await seedPayCycleFixture({ kind: 'free_date', periodStart: '2026-06-15', periodEnd: '2026-06-30', endMode: 'planned_editable', status: 'open', participants: [] })

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/pay-cycles', { orderKey: 'id', totalsKeys: [], limit: 1 })
  })

  it('filters by status', async () => {
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
    })
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
      endMode: 'planned_editable',
      status: 'closed',
      participants: [],
    })

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/pay-cycles?status=closed')
    expect(response.status, response.text).toBe(200)
    const envelope = payCyclesResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.status, 'the status filter returned another status').toBe('closed')
  })

  it('keeps only the cycles whose window overlaps from..to', async () => {
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
    })
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
    })

    const { agent } = await app.asStaff()
    const overlapping = await agent.get('/api/pay-cycles?from=2026-04-15&to=2026-05-15')
    expect(overlapping.status, overlapping.text).toBe(200)
    const hit = payCyclesResponseSchema.parse(overlapping.body)
    expect(hit.total_row_count, 'only the April cycle overlaps 2026-04-15..2026-05-15').toBe(1)
    expect(hit.rows[0]?.period_start).toBe('2026-04-01')

    const disjoint = await agent.get('/api/pay-cycles?from=2026-05-01&to=2026-05-31')
    expect(disjoint.status, disjoint.text).toBe(200)
    expect(
      payCyclesResponseSchema.parse(disjoint.body).total_row_count,
      'no cycle overlaps 2026-05-01..2026-05-31',
    ).toBe(0)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/pay-cycles?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('lists same-entity P-6 windows overlapping P-9 dates and refuses a disjoint batch link', async () => {
    const overlapping = await seedAdvanceRequestWindowFixture({
      scopeRef: 'كل العاملين',
      opensAt: '2026-04-01T00:00:00.000Z',
      closesAt: '2026-05-31T23:59:59.000Z',
    })
    const disjoint = await seedAdvanceRequestWindowFixture({
      scopeRef: 'كل العاملين',
      opensAt: '2026-06-01T00:00:00.000Z',
      closesAt: '2026-06-30T23:59:59.000Z',
    })
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/pay-cycles/advance-windows?period_start=2026-04-15&period_end=2026-05-15')
    expect(response.status, response.text).toBe(200)
    expect(payCycleAdvanceWindowsResponseSchema.parse(response.body).rows.map((row) => row.id)).toEqual([overlapping.id])

    const rejected = await agent.post('/api/pay-cycles').send({
      kind: 'free_date',
      period_start: '2026-04-15',
      period_end: '2026-05-15',
      end_mode: 'planned_editable',
      advance_batch_id: disjoint.id,
    })
    expect(rejected.status, rejected.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s cycles', async () => {
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
    })

    // CONTROL FIRST (PD-191): the same-entity call must not be empty.
    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/pay-cycles')
    expect(payCyclesResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/pay-cycles')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = payCyclesResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity cycle').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
