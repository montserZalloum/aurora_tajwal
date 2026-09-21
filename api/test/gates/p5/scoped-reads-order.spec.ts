import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { payCycleParticipantsResponseSchema } from '@tajwal/contracts'
import {
  P5_PERIOD_MAY,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P5-T28's finding, pinned at the routes: `scoped()` APPENDS its tenancy predicate to the
 * statement text, so a text that ends in `ORDER BY …` becomes `… ORDER BY x AND
 * legal_entity_id IN (…)` — SQLSTATE 42804 — and the route is a 500 in the running app
 * while every fetch-stubbed screen spec stays green. Five reads carried it (payslip lines,
 * the run list, a run's payslips, the tax brackets and the SS bounds as-of reads, a cycle's
 * participants); each now orders in memory. This spec calls the routes, not the services.
 */
describe('p5 gate · scoped reads order in memory, never inside the scoped text', () => {
  let app: TestApp
  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app?.close()
  })

  it('GET /tax-brackets?as_of= and GET /ss-wage-bounds?as_of= answer 200 with envelopes', async () => {
    await seedPayrollRuleLayer()
    const { agent } = await app.asStaff()
    const brackets = await agent.get('/api/tax-brackets?as_of=2026-05-31')
    expect(brackets.status, brackets.text).toBe(200)
    expect(brackets.body.total_row_count, 'the seeded ladder').toBeGreaterThan(0)
    const sequences = (brackets.body.rows as Array<{ sequence: number }>).map((row) => row.sequence)
    expect(sequences, 'ordered by sequence').toEqual([...sequences].toSorted((a, b) => a - b))
    await expectPagedList(agent, '/api/tax-brackets', {
      query: { as_of: '2026-05-31' },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    const bounds = await agent.get('/api/ss-wage-bounds?as_of=2026-05-01')
    expect(bounds.status, bounds.text).toBe(200)
    expect(bounds.body.total_row_count).toBeGreaterThan(0)
    await expectPagedList(agent, '/api/ss-wage-bounds', {
      query: { as_of: '2026-05-01' },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
  })

  it('POST /pay-cycles/{id}/participants answers with the participants envelope', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      classify: false,
      workedDays: [],
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      participants: [],
    })
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/pay-cycles/${cycle.id}/participants`)
      .set('Idempotency-Key', 'p5-scoped-reads-participant-1')
      .send({
        employment_contract_id: month.contract.id,
        person_id: month.person.id,
        work_package_id: null,
        routing: 'direct',
        personal_daily_rate: '40.0000',
        rate_source_document_key: null,
      })
    expect([200, 201], response.text).toContain(response.status)
    const envelope = payCycleParticipantsResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.person_name_ar).toBe(month.person.nameAr)
    expect(envelope.rows[0]?.master_job_number).toBe(month.person.masterJobNumber)
    expect(envelope.rows[0]?.job_title_ar).toBeTruthy()
    expect(envelope.rows[0]?.site_name_ar).toBeTruthy()
    expect(envelope.rows[0]?.department_name_ar).toBeTruthy()
    expect(envelope.rows[0]?.start_date).toBe('2026-01-01')
  })
})
