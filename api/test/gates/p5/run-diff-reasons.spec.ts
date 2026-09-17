import { DIFF_REASONS, payrollRunDiffResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRunFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollOverrideService } from '../../../src/money/payroll/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row 1 (the diff clause); spec §2.17:
 *
 *   > `diff(a, b)`: per person, per line_type: {before, after, delta, reason},
 *   > reason ∈ {rule_set_change (rule ids), override (override id), …}
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `GET /api/payroll/runs/{a}/diff/{b}` is
 *   unregistered, so the request answers 404 in the envelope; the spec asserts the
 *   FUTURE 200. The T16 half — the override the diff must explain — is reached through
 *   `createPayrollOverrideService()`, which throws `owedBy(…, 'P5-T16')`.
 * - **Reaches the writer.** Two real `payroll_run` rows are the diff's inputs (subject);
 *   the diff rows are the route's output, never a fixture's. The override write is
 *   T16's service.
 * - **Golden not from the SUT.** No money. The reason vocabulary is the contracts'
 *   `DIFF_REASONS` (`enums.ts:286-294`), which mirrors spec §2.17 (`spec.md:598-599`).
 * - **Negative control is reachable.** TWO runs of the same period exist, so the diff's
 *   before/after pair is real; an identical pair would still be a diff, not an error.
 * - **Pins sourced.** `reason`/`reason_ref`: `packages/contracts/src/payroll/diff.ts:30-39`;
 *   the closed set: `enums.ts:286-294`. 200/404: CONVENTIONS §4, PD-178/PD-191.
 * - **Tenancy probe.** `GET /api/payroll/runs/{a}/diff/{b}` addresses two entity-scoped
 *   run ids; the foreign-session 404 case is asserted here.
 */

const ACTIVATION_REASON = 'تطبيق تعديل واحد على الراتب ثم إعادة التشغيل'

describe('p5 gate · the version diff and its closed reason vocabulary', () => {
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

  it('reports override and rule_set_change rows, all inside DIFF_REASONS (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const runA = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
      sequence: 1,
    })
    const runB = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
      sequence: 2,
    })

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/payroll/runs/${runA.id}/diff/${runB.id}`)
    expect(response.status, response.text).toBe(200)

    const diff = payrollRunDiffResponseSchema.parse(response.body)
    // A response reason outside the closed vocabulary is impossible: every row parses
    // against the contracts' schema, whose `reason` is `z.enum(DIFF_REASONS)`.
    for (const row of diff.rows) {
      expect(DIFF_REASONS, 'the reason vocabulary is closed (spec §2.17)').toContain(row.reason)
    }
    const overrideRows = diff.rows.filter((row) => row.reason === 'override')
    expect(overrideRows.every((row) => row.reason_ref.override_id !== undefined)).toBe(true)
    const ruleRows = diff.rows.filter((row) => row.reason === 'rule_set_change')
    expect(ruleRows.every((row) => (row.reason_ref.rule_ids?.length ?? 0) > 0)).toBe(true)

    // Tenancy probe: the route addresses two entity-scoped run ids. Today the route
    // is unregistered, so the control above already failed; the foreign assertion is
    // the contract the route must honour when it lands (404, never 403).
    const foreign = await app.asStaffOf(second.id)
    const foreignResponse = await foreign.agent.get(`/api/payroll/runs/${runA.id}/diff/${runB.id}`)
    expect(foreignResponse.status, 'never 403').not.toBe(403)
    expect(foreignResponse.status, 'a foreign-entity run is a row that does not exist').toBe(404)
  })

  it('applies the ONE override between the two runs through the override service (RED: P5-T16 owes it)', async () => {
    // RED HERE: `createPayrollOverrideService()` throws
    // `PayrollOverrideService is not implemented yet — P5-T16 owes it`.
    const overrides = createPayrollOverrideService()
    const proposed = await overrides.propose(
      { subject: { payslip_line: 'P5-DIFF-LINE' }, applied_value: '210.0000', reason_code_id: 'P5-DIFF-REASON', note: null },
      {
        actorId: 'p5-diff',
        actorRole: 'payroll_accountant',
        realm: 'staff',
        requestId: 'p5-diff-reasons',
        reason: ACTIVATION_REASON,
      },
    )
    expect(proposed.id).toBeTruthy()
  })
})
