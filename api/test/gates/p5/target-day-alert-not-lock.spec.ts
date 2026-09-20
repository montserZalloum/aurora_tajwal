import { payrollPeriodsResponseSchema } from '@tajwal/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import {
  resetPayrollSettingsFixture,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollSettingsFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `target-day-alert-not-lock.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * `spec.md:605` (§2.17): «the target day raises an ALERT, never a lock (§5.5.9)». `FR-WFL-5`
 * (`requirements.md:247`): «a target day-of-month that raises an **alert, not a lock**, since
 * client approval is routinely late». `payroll_setting.close_target_day` defaults to 5
 * (`0500:33-36`) and `accounting_period.target_day_of_month` is 1–28 (`0502:38-40`); the P-1
 * matrix row carries `target_day`, `days_late` and `alert` (`periods.ts:32-42`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `GET /api/payroll/periods` is unregistered, so the request
 *   answers 404. The spec asserts the FUTURE 200 — red with `expected 200, got 404`, never
 *   `expect(status).toBe(404)`.
 * - **Reaches the writer.** The matrix row (alert, days_late) is the period service's output;
 *   the fixture seeds the target day on the period and the setting (SUBJECT). The run that
 *   «still starts» is the run service's.
 * - **Golden not from the SUT.** 5 is the shipped default (`0500:35`); «alert, not a lock» is
 *   `spec.md:605` / `requirements.md:247`. The row is parsed with
 *   `payrollPeriodsResponseSchema` (`periods.ts:44-48`), never hand-typed.
 * - **Negative control is reachable.** A late department still starts a run — the second
 *   `it()` proves the alert is not a lock by reaching the run writer (red on T05, its own
 *   reason).
 * - **Pins sourced.** default 5 (`0500:35`), 1–28 (`0502:38-40`), alert-not-lock
 *   (`spec.md:605`), 200 (CONVENTIONS §4, PD-178).
 * - **Tenancy probe: N/A.** `GET /payroll/periods` is a filtered list, not an entity-scoped
 *   row addressed by id.
 */

const CTX: WriteContext = {
  actorId: 'p5-target-day',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-target-day',
}

describe('p5 gate · the close target day alerts; it never locks the run', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  afterEach(async () => {
    await resetPayrollSettingsFixture()
  })

  it('a period past its target day shows alert true and days_late > 0 on the P-1 matrix (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    await seedPayrollSettingsFixture({ closeTargetDay: 5 })
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 9511 })
    const contract = await seedContractFixture({
      n: 9511,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    // Today (the session clock) is well past the 5th, so the row is late. The exact
    // `days_late` moves with the calendar; alert-not-lock (`spec.md:605`) is the pin.
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: '2026-05',
      targetDay: 5,
    })
    await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: contract.id, entry_date: '2026-05-14' },
      status: 'open',
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      personId: person.id,
      period: '2026-05',
      blocksClose: true,
      escalatesToRole: 'payroll_accountant',
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/payroll/periods')
      .query({ site: org.siteId, from: '2026-05', to: '2026-05' })
    expect(response.status, `the P-1 matrix answers 200 — got ${response.status} (${response.text})`).toBe(200)

    const parsed = payrollPeriodsResponseSchema.parse(response.body)
    const row = parsed.rows.find((entry) => entry.department_id === org.openDepartmentId)
    expect(row, 'the department appears in the matrix').toBeTruthy()
    expect(row?.target_day, 'the target day is stated (0500:35)').toBe(5)
    expect(row?.alert, 'a late period raises an ALERT (spec.md:605)').toBe(true)
    expect(Number(row?.days_late ?? 0), 'days_late is a non-negative count').toBeGreaterThan(0)
    expect(row?.blocking[0]?.subject).toContain(person.nameAr)
  })

  it('a run still starts on a late department — the alert is not a lock (RED: PayrollRunService is T05)', async () => {
    await seedPayrollRuleLayer()
    await seedPayrollSettingsFixture({ closeTargetDay: 5 })
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: '2026-05',
      targetDay: 5,
    })

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')`.
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'audit' },
      CTX,
    )
    expect(started.run_id, 'the alert never locks the run (spec.md:605)').toBeTruthy()
  })
})
