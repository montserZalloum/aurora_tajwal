import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CreateSettlementComponentInput, ErrorEnvelope } from '@tajwal/contracts'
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

/**
 * `gates/p5/settlement-components-typed.spec.ts` — `gate.md:100` (§2.3):
 *
 *   > `allowance-proration.spec.ts` … · **`settlement-components-typed.spec.ts`** ·
 *   > `rate-change-effective-day-old-rate.spec.ts` | DD-14 shipped pair; DD-9
 *
 * `docs/PRD.md:1816` (§5.5.7): «فروقات become typed categories, ± signed (`FR-PAY-8`): a
 * −40 clawback; recurring patterns like `+21.75` (one month's SS refund) and `+12.083`
 * (one M-day of a 290 salary — an April retro). **Free-text amounts are not accepted.**»
 * `requirements.md:230` (FR-PAY-8) carries the same three figures; the categories are A-6's
 * lookup («فئات المخالصة»: فرق ساعات · فرق سعر · خصم إداري · مكافأة · تصحيح شهر سابق · نقل
 * داخلي), whose corpus codes live at `api/db/seed/p1/lookups.ts:104-111`. The wire contract is
 * `createSettlementComponentInputSchema`
 * (`packages/contracts/src/payroll/settlement.ts:56-62`): `settlement_category_id` is an id,
 * so a free-text category is a Zod refusal (422) — never a stored row.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The service case calls `createSettlementComponentService()`,
 *   which throws `owedBy('SettlementComponentService', 'P5-T09')`. The route cases' controls
 *   assert `status !== 404` on today's unregistered routes (ORCHESTRATION §2.5 A's
 *   sanctioned red) before pinning 422/404.
 * - **Reaches the writer.** The slip is the SUBJECT (`seedPayslipFixture` is permitted for
 *   settlement-family specs); the component lines and their categories are the SERVICE's
 *   output, never the fixture's.
 * - **Golden not from the SUT.** +21.75 (290 × 7.5 %), +12.083 (290 ÷ 24) and −40 are
 *   PRD.md:1816 / requirements.md:230.
 * - **Negative control is reachable.** The route case sends a free-text category — a real
 *   request that must be refused 422, not 201.
 * - **Pins sourced.** gate.md:100; PRD.md:1816; requirements.md:230; spec.md:570;
 *   settlement.ts:56-62; 422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `PUT /settlement-components/{id}` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's id asserts 404.
 *
 * THE CATEGORY IDS ARE LOOKUP ROWS, seeded by `seedLookupsFixture`
 * (`api/test/fixtures/p1/index.ts:555-558`). `api/db/seed/p1/lookups.ts`'s loader cannot be
 * combined with that fixture — both insert a job title with code `JT-01`, and the second
 * insert's `ON CONFLICT DO NOTHING` leaves the fixture's grade referencing an absent title
 * (`grade_job_title_id_fkey`). Reported as a fixture interaction, not worked around with SQL.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-components',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-components',
}

describe('gate p5 · settlement-components-typed: typed A-6 categories, signed amounts, no free text', () => {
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

  it('+21.75, +12.083 and −40 are settlement_component lines carrying lookup category ids', async () => {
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
    // A positive-sign category and a negative-sign one (0102: `sign` +1 adds, −1 deducts).
    const positive = lookups.settlementCategoryIds[0]
    const negative = lookups.settlementCategoryIds[1]
    if (positive === undefined || negative === undefined) {
      throw new Error('seedLookupsFixture returned no settlement category ids')
    }
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
    })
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
      // One month's SS refund: 290.00 × 7.5 % = 21.75 (corpus category تصحيح شهر سابق).
      { payslip_id: slip.id, settlement_category_id: positive, amount: '21.7500', target_period: P5_PERIOD_MAY, reason: 'رد ضمان شهر سابق' },
      // One M-day of a 290 salary: 290 ÷ 24 = 12.0833… (corpus category فرق سعر).
      { payslip_id: slip.id, settlement_category_id: positive, amount: '12.0833', target_period: P5_PERIOD_MAY, reason: 'فرق سعر يوم M' },
      // The observed clawback (corpus category خصم إداري).
      { payslip_id: slip.id, settlement_category_id: negative, amount: '-40.0000', target_period: P5_PERIOD_MAY, reason: 'خصم إداري' },
    ]

    // RED HERE: `SettlementComponentService is not implemented yet — P5-T09 owes it`.
    for (const component of components) {
      const created = await createSettlementComponentService().create(component, CTX)
      expect(created.id).toBeTruthy()
    }
  })

  it('a free-text category is refused 422 (never stored) — the route today is unregistered', async () => {
    const staff = await app.asStaff()
    const response = await staff.agent.post('/api/settlement-components').send({
      payslip_id: 'P5-NO-SLIP',
      // A category NAME, not a lookup id — the exact thing the contract forbids.
      settlement_category_id: 'فرق ساعات',
      amount: '21.7500',
      target_period: P5_PERIOD_MAY,
      reason: 'فئة نصية',
    })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's
    // real answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T09 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('TENANCY — PUT /settlement-components/{id} for a first-entity payslip line is 404 to the second entity', async () => {
    // The route addresses a payslip_line by id; a `basic` line is a legal SUBJECT here (a
    // `settlement_component` line cannot be seeded without the category the CHECK demands).
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      hoursPerDay: 8,
      classify: false,
    })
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
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '290.0000' }],
    })
    const lineId = slip.lineIds[0]
    if (lineId === undefined) throw new Error('fixture bug: seedPayslipFixture returned no line id')
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const body = {
      settlement_category_id: lookups.settlementCategoryIds[0] ?? 'P5-CATEGORY',
      amount: '21.7500',
      target_period: P5_PERIOD_MAY,
      reason: 'تعديل',
    }

    // CONTROL FIRST (PD-191): the same-entity call must not 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent.put(`/api/settlement-components/${lineId}`).send(body)
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T09 lands it',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.put(`/api/settlement-components/${lineId}`).send(body)
    expectTenancy404(response, 'PUT /api/settlement-components/{id}')
  })
})
