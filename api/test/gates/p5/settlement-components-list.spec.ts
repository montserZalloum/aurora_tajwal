import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  settlementComponentsListResponseSchema,
  type CreateSettlementComponentInput,
} from '@tajwal/contracts'
import { createSettlementComponentService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/settlement-components-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named only `POST`/`PUT /settlement-components`; P-7's row list read is owed by
 * a later task (`app/test/pages/p07.spec.tsx:34-38`, PIN-NEEDED). This route serves
 * `GET /api/settlement-components?person=&period=` in the `{rows, total_row_count}`
 * envelope (PD-94). Permission `payroll.settlement_component.write`
 * (`api/test/authz/matrix.ts:1600`): the matrix has NO `.read` code and the task forbids
 * inventing one, so the module's existing component door guards the read too.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The component lines are written by the REAL
 *   `createSettlementComponentService().create` (T09); the list is the route under test,
 *   so the rows are never fixture-authored.
 * - **Golden not from the SUT.** The amount `21.7500` is the type's own signed value;
 *   the count is the envelope's `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list (PD-191).
 * - **422 for an unknown key** (PD-178).
 */

const CTX: WriteContext = {
  actorId: 'p5-fix-01-components',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-fix-01-components',
}

/** One payslip on the default entity, plus the two components the list must serve. */
async function seedComponentSubject(): Promise<{ personId: string; componentIds: string[] }> {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '290.0000',
    hoursPerDay: 8,
    classify: false,
  })
  const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
  const positive = lookups.settlementCategoryIds[0]
  if (positive === undefined) throw new Error('seedLookupsFixture returned no settlement category id')
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
  const slip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: month.person.id,
    contractId: month.contract.id,
    periodRef: P5_PERIOD_MAY,
    gross: '290.0000',
    deductions: '0.0000',
    net: '290.0000',
    lines: [
      { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '290.0000' },
    ],
  })

  const components: readonly CreateSettlementComponentInput[] = [
    {
      payslip_id: slip.id,
      settlement_category_id: positive,
      amount: '21.7500',
      target_period: P5_PERIOD_MAY,
      reason: 'رد ضمان شهر سابق',
    },
    {
      payslip_id: slip.id,
      settlement_category_id: positive,
      amount: '12.0833',
      target_period: P5_PERIOD_MAY,
      reason: 'فرق سعر يوم M',
    },
  ]
  const componentIds: string[] = []
  for (const component of components) {
    componentIds.push((await createSettlementComponentService().create(component, CTX)).id)
  }
  return { personId: month.person.id, componentIds }
}

describe('gate p5 · settlement-components-list: the فروقات list is scoped and counted (PD-94, PD-191)', () => {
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

  it('serves the created component lines in a {rows, total_row_count} envelope', async () => {
    const { personId, componentIds } = await seedComponentSubject()

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/settlement-components')
    expect(response.status, response.text).toBe(200)
    const envelope = settlementComponentsListResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(2)
    expect(envelope.rows.map((row) => row.id).toSorted()).toEqual(componentIds.toSorted())
    for (const row of envelope.rows) {
      expect(row.line_type).toBe('settlement_component')
      expect(row.person_id).toBe(personId)
      expect(row.period_ref).toBe(P5_PERIOD_MAY)
    }
    const amounts = envelope.rows.map((row) => row.amount).toSorted()
    expect(amounts).toEqual(['12.0833', '21.7500'])
  })

  it('accepts canonical paging and keeps signed component counts over the full set (CONVENTIONS §4)', async () => {
    await seedComponentSubject()

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/settlement-components', {
      orderKey: 'id',
      totalsKeys: ['positive_count', 'negative_count'],
      limit: 1,
    })
  })

  it('filters by person and by period', async () => {
    const { personId } = await seedComponentSubject()

    const { agent } = await app.asStaff()
    const byPerson = await agent.get(
      `/api/settlement-components?person=${encodeURIComponent(personId)}`,
    )
    expect(byPerson.status, byPerson.text).toBe(200)
    expect(settlementComponentsListResponseSchema.parse(byPerson.body).total_row_count).toBe(2)

    const byPeriod = await agent.get(`/api/settlement-components?period=${P5_PERIOD_MAY}`)
    expect(byPeriod.status, byPeriod.text).toBe(200)
    expect(settlementComponentsListResponseSchema.parse(byPeriod.body).total_row_count).toBe(2)

    const byOtherPerson = await agent.get('/api/settlement-components?person=NO-SUCH-PERSON')
    expect(settlementComponentsListResponseSchema.parse(byOtherPerson.body).total_row_count).toBe(0)
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/settlement-components?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    await seedComponentSubject()

    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/settlement-components')
    expect(settlementComponentsListResponseSchema.parse(controlResponse.body).total_row_count).toBe(2)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/settlement-components')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = settlementComponentsListResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity component').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})
