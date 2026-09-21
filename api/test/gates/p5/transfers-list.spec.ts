import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { internalTransfersResponseSchema } from '@tajwal/contracts'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedInternalTransferFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/transfers-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named no transfer LIST read; P-13 serves one at `GET /api/internal-transfers?`
 * (`app/test/pages/p13.spec.tsx:208-211`, PIN-NEEDED) in the `{rows, total_row_count}`
 * envelope (PD-94). The route here serves
 * `GET /api/internal-transfers?person=&period=`. Permission `payroll.transfer.write`
 * (`matrix.ts:1607`): the matrix has NO `payroll.transfer.read` code and the task forbids
 * inventing one, so the module's existing read door is the write code.
 *
 * `period` matches the ref's own `period` key or the source/target payslip's
 * `period_ref`; a draft (the only status a fixture may write, 0511) carries the period in
 * its refs.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The draft transfer is the SUBJECT; the list rows and the count
 *   are the route's outcome.
 * - **Golden not from the SUT.** `P5_PERIOD_MAY` is the ref's own key; the count is the
 *   envelope's `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list (PD-191).
 * - **422 for an unknown key** (PD-178).
 */

describe('gate p5 · transfers-list: GET /internal-transfers is scoped and counted (PD-94, PD-191)', () => {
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

  async function seedTransfer(n: number, period = P5_PERIOD_MAY): Promise<{ id: string; personId: string; personNameAr: string }> {
    const person = await seedPersonFixture({ n })
    const { id } = await seedInternalTransferFixture({
      personId: person.id,
      kind: 'نقل_department_hours',
      fromRef: { department_id: 'GATE-DEPT-A', period },
      toRef: { department_id: 'GATE-DEPT-B', period },
      hoursSeconds: 86_400,
      reason: 'نقل اختبار — 24 ساعة بين قسمين',
    })
    return { id, personId: person.id, personNameAr: person.nameAr }
  }

  it('serves the drafted transfer in a {rows, total_row_count} envelope', async () => {
    const seeded = await seedTransfer(9201)

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/internal-transfers')
    expect(response.status, response.text).toBe(200)
    const envelope = internalTransfersResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.id).toBe(seeded.id)
    expect(envelope.rows[0]?.status).toBe('draft')
    expect(envelope.rows[0]?.hours_seconds).toBe(86_400)
    expect(envelope.rows[0]?.person_name_ar).toBe(seeded.personNameAr)
  })

  it('accepts canonical paging and keeps status/kind totals over the full set (CONVENTIONS §4)', async () => {
    await seedTransfer(9205)
    await seedTransfer(9206)
    await seedTransfer(9207)

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/internal-transfers', {
      orderKey: 'id',
      totalsKeys: ['by_status', 'by_kind'],
      limit: 1,
    })
  })

  it('filters by person and by period', async () => {
    const kept = await seedTransfer(9202)
    await seedTransfer(9203, '2026-06')

    const { agent } = await app.asStaff()
    const byPerson = await agent.get(`/api/internal-transfers?person=${encodeURIComponent(kept.personId)}`)
    expect(byPerson.status, byPerson.text).toBe(200)
    expect(internalTransfersResponseSchema.parse(byPerson.body).total_row_count).toBe(1)

    const byPeriod = await agent.get(`/api/internal-transfers?period=${P5_PERIOD_MAY}`)
    expect(byPeriod.status, byPeriod.text).toBe(200)
    const envelope = internalTransfersResponseSchema.parse(byPeriod.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.id).toBe(kept.id)

    const byOtherPeriod = await agent.get('/api/internal-transfers?period=2026-12')
    expect(internalTransfersResponseSchema.parse(byOtherPeriod.body).total_row_count).toBe(0)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/internal-transfers?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    await seedTransfer(9204)

    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/internal-transfers')
    expect(internalTransfersResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/internal-transfers')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = internalTransfersResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity transfer').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
