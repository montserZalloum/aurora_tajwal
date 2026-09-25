import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedPayrollMonthWithClassificationTie } from './payroll-classification-tie.fixture.js'

/**
 * PD-542 / PD-436: an unresolved classification tie blocks start before any payroll row
 * commits. The refusal is still recorded after the transaction rolls back.
 */
describe('payroll run incomplete-classification gate', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('returns the halted gap evidence, writes one refusal audit, and rolls back the run', async () => {
    const { month, period } = await seedPayrollMonthWithClassificationTie()
    const { agent, userAccountId } = await app.asStaff()
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-classification-blocked-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })

    expect(response.status, response.text).toBe(409)
    expect((response.body as { code: string }).code).toBe('ClassificationIncomplete')
    const details = (response.body as { details: Record<string, unknown> }).details
    expect(details['missing']).toBe(month.dayCount)
    expect(details['stale']).toBe(0)
    expect(details['total_gaps']).toBe(month.dayCount)
    const gaps = details['gaps'] as Array<Record<string, unknown>>
    expect(gaps).toHaveLength(month.dayCount)
    expect(gaps[0]).toMatchObject({
      contract: month.contract.id,
      person_name_ar: month.person.nameAr,
      job_no: month.person.masterJobNumber,
      gap: 'missing',
    })
    expect(gaps[0]?.['date']).toMatch(/^2026-05-/)
    expect(gaps[0]?.['halt']).toMatchObject({ code: 'AmbiguousRuleResolution' })
    expect((gaps[0]?.['halt'] as { rules: string[] } | undefined)?.rules).toHaveLength(2)

    const { rows: payrollRuns } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payroll_run WHERE accounting_period_id = $1`,
      [period.id],
    )
    expect(payrollRuns[0]?.n).toBe(0)

    const { rows: audits } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event
        WHERE entity_type = 'payroll_run' AND actor_id = $1
          AND action = 'reject' AND after ->> 'code' = 'ClassificationIncomplete'`,
      [userAccountId],
    )
    expect(audits[0]?.n).toBe(1)
  })
})
