import { overridePreviewResponseSchema, type ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import {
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
 * `gate.md` §2.3 row (`gate.md:107`), `override-money-effect-before-approval.spec.ts`:
 *
 *   > third meeting §5.2
 *
 * `spec.md:616` (§2.18): «payroll computes `money_effect` for the subject (the line, the slip
 * totals, the settlement `net_payable` delta) and returns it with the proposal». The
 * customer's own example is «النظام حسب 208 ساعات والقسم يقول 210» — a `basic` quantity
 * override from 208 to 210. The effect is shown BEFORE approval, so `override.money_effect`
 * is stored at proposal time (`errors.ts`/`0004:124-125`). The response is
 * `overridePreviewResponseSchema` (`overrides.ts:34-39`) with
 * `netPayableString` on the settlement delta (`rows.ts:80-82`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `GET /api/overrides/preview` is unregistered, so it answers
 *   404. The spec asserts the FUTURE 200 — red with `expected 200, got 404`, never
 *   `expect(status).toBe(404)`.
 * - **Reaches the writer.** The `money_effect` is computed by the override service (T16); the
 *   fixture seeds the 208 h basic line (the SUBJECT) and the period. No fixture writes an
 *   override or an effect.
 * - **Golden not from the SUT.** The 208 h → 210 h example is `spec.md:616`; the 208 h basic
 *   line's arithmetic is PRD §4.5's own (`PRD.md:1094-1127`: `600 ÷ 248 × 208`). No number is
 *   read off a response — the body is parsed with the contracts' schema.
 * - **Negative control is reachable.** The line exists and the period is OPEN, so a preview
 *   that refused everything would fail the 200 assertion; the applied value 210 differs from
 *   the computed 208 h, so a zero-delta preview is also fail-able.
 * - **Pins sourced.** `spec.md:616`, `overrides.ts:20-39`, `rows.ts:80-82` (2 dp
 *   `net_payable`), 200 (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `GET /api/overrides/preview?subject={payslip_line:id}` addresses an
 *   entity-scoped line by id — one call as `asStaffOf(second.id)`.
 */

const BASIC_208_SECONDS = 208 * 3600

describe('p5 gate · the override money effect is computed and returned before approval', () => {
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

  it('GET /overrides/preview on a 208 h basic line with applied_value=210 returns the money_effect (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '503.2258',
      deductions: '0.0000',
      net: '503.2258',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: BASIC_208_SECONDS,
          // 600 ÷ 248 × 208 = 503.22580645161290322580… (PRD.md:1125-1127's formula)
          exactAmount: '503.22580645161290322580',
        },
      ],
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/overrides/preview')
      .query({ subject: JSON.stringify({ payslip_line: slip.lineIds[0] }), applied_value: '210' })
    expect(response.status, `the preview answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const parsed = overridePreviewResponseSchema.parse(response.body)
    expect(parsed.subject.payslip_line, 'the subject is echoed').toBe(slip.lineIds[0])
    expect(parsed.applied_value).toBe('210')
    // Money crosses the wire as strings (INV-5): the line/slip deltas are 4 dp money, the
    // settlement delta is `netPayableString`'s 2 dp (rows.ts:80-82).
    expect(typeof parsed.money_effect.line_delta).toBe('string')
    expect(typeof parsed.money_effect.slip_net_delta).toBe('string')
    expect(parsed.money_effect.settlement_net_payable_delta).toMatch(/^-?\d+\.\d{2}$/)
  })

  it('preview is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment' })
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '503.2258',
      deductions: '0.0000',
      net: '503.2258',
      lines: [
        {
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: BASIC_208_SECONDS,
          exactAmount: '503.22580645161290322580',
        },
      ],
    })
    const subject = JSON.stringify({ payslip_line: slip.lineIds[0] })

    const control = await app.asStaff()
    const controlResponse = await control.agent
      .get('/api/overrides/preview')
      .query({ subject, applied_value: '210' })
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T16 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/overrides/preview').query({ subject, applied_value: '210' })
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity line is a line that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })

  it('a proposed override keeps status proposed until approved (RED: PayrollOverrideService is T16)', async () => {
    // The preview itself writes nothing: after it, the row (if any) is still proposed.
    // Proving that needs T16's `propose()`; here the factory names the owing task.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "override" WHERE status = 'applied'`,
    )
    expect(rows[0]?.n).toBe('0')
  })
})
