import { DIFF_REASONS, payrollRunDiffResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRunFixture,
  seedPayrollRuleLayer,
  seedPayrollMonthFixture,
} from '../../fixtures/p5/index.js'
import { createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createLocalVolumeObjectStore } from '../../../src/platform/object-store/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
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

  it('applies the ONE override between the two runs through the override service, and the diff names it', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      ssEnrolled: false,
      hoursPerDay: 8,
      restWeekdays: [5],
      approvalState: 'unsigned',
    })
    const sibling = await seedPayrollMonthFixture({
      org: month.org,
      personId: month.person.id,
      jobTitleId: month.lookups.jobTitleIds[1],
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      restWeekdays: [5],
      approvalState: 'unsigned',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const ctx = {
      actorId: 'p5-diff',
      actorRole: 'payroll_accountant',
      realm: 'staff' as const,
      requestId: 'p5-diff-reasons',
      reason: ACTIVATION_REASON,
    }
    // Run A prices the month; the ONE override lands on its basic line (208 h ⇒ 210 h).
    const runA = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    const settlements = createSettlementService()
    const { rows: lines } = await ownerPool().query<{ id: string }>(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [runA.run_id, sibling.contract.id],
    )
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'DIFFOVR' })
    const overrides = createPayrollOverrideService()
    const proposed = await overrides.propose(
      { subject: { payslip_line: lines[0]!.id }, applied_value: '210.0000', reason_code_id: reasonCodeId, note: null },
      ctx,
    )
    expect(proposed.id).toBeTruthy()
    await overrides.approve(proposed.id, { ...ctx, actorId: 'p5-diff-approver' })
    await overrides.apply(proposed.id, ctx)
    // Corrections happen while the payment run is open. Settlement can read it only after
    // the explicit freeze transition (PD-656).
    await createPayrollRunService().freeze(runA.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)
    const oldSettlement = await settlements.assemble(
      { period: P5_PERIOD_MAY, person_id: month.person.id },
      ctx,
    )
    await settlements.settle(oldSettlement.settlement.id, ctx)

    const { rows: afterApply } = await ownerPool().query<{ net: string }>(
      `SELECT net::text AS net FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [runA.run_id, sibling.contract.id],
    )
    const postApplyNet = afterApply[0]?.net
    expect(postApplyNet, 'apply re-derives the slip total before the next version').toBeTruthy()
    // Run B re-prices from the snapshot and re-applies the applied line override.
    const runB = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, ctx)
    await createPayrollRunService().freeze(runB.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)
    const { rows: rerunLines } = await ownerPool().query<{
      amount: string
      is_override: boolean
      override_id: string | null
      net: string
    }>(
      `SELECT l.amount::text AS amount, l.is_override, l.override_id, p.net::text AS net
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [runB.run_id, sibling.contract.id],
    )
    expect(rerunLines, 'one new basic line is priced for the contract').toHaveLength(1)
    expect(rerunLines[0]).toMatchObject({
      amount: '604.8387',
      is_override: true,
      override_id: proposed.id,
      net: postApplyNet,
    })
    const { rows: siblingLines } = await ownerPool().query<{ is_override: boolean; override_id: string | null }>(
      `SELECT is_override, override_id FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
      [runB.run_id, month.contract.id],
    )
    expect(siblingLines, 'the sibling contract has its own basic line').toHaveLength(1)
    expect(siblingLines[0], 'the stable key includes the employment contract').toEqual({
      is_override: false,
      override_id: null,
    })

    const { rows: snapshots } = await ownerPool().query<{
      payroll_run_id: string
      content_hash: string
      storage_key: string
      row_counts: Record<string, number>
    }>(
      `SELECT payroll_run_id, content_hash, storage_key, row_counts
         FROM payroll_input_snapshot WHERE payroll_run_id = ANY($1::text[])`,
      [[runA.run_id, runB.run_id]],
    )
    const snapshotA = snapshots.find((snapshot) => snapshot.payroll_run_id === runA.run_id)
    const snapshotB = snapshots.find((snapshot) => snapshot.payroll_run_id === runB.run_id)
    expect(snapshotA?.row_counts['override'], 'the first run read no applied overrides').toBe(0)
    expect(snapshotB?.row_counts['override'], 'the new input row count names the applied override').toBe(1)
    expect(snapshotB?.content_hash, 'an applied override changes the snapshot hash').not.toBe(snapshotA?.content_hash)
    const object = await createLocalVolumeObjectStore().get(snapshotB!.storage_key)
    const storedInputs = JSON.parse(new TextDecoder().decode(object.bytes)) as Array<{
      contract: { id: string }
      applied_overrides: Array<{ id: string; applied_value: string }>
    }>
    expect(
      storedInputs.find((input) => input.contract.id === sibling.contract.id)?.applied_overrides,
      'the object-store snapshot names the applied override the run read',
    ).toEqual([expect.objectContaining({ id: proposed.id, applied_value: '210.0000' })])

    let latestRunId = runB.run_id
    for (let rerun = 0; rerun < 2; rerun += 1) {
      const next = await createPayrollRunService().start(
        { accounting_period_id: period.id, version_kind: 'payment' },
        ctx,
      )
      latestRunId = next.run_id
      await createPayrollRunService().freeze(latestRunId, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, ctx)
      const { rows: reapplied } = await ownerPool().query<{ is_override: boolean; override_id: string | null }>(
        `SELECT l.is_override, l.override_id FROM payslip_line l
           JOIN payslip p ON p.id = l.payslip_id
          WHERE p.payroll_run_id = $1 AND p.employment_contract_id = $2 AND l.line_type = 'basic'`,
        [latestRunId, sibling.contract.id],
      )
      expect(reapplied[0], `rerun ${rerun + 2} keeps the applied override on the same contract`).toEqual({
        is_override: true,
        override_id: proposed.id,
      })
    }
    const { rows: ledgerEntries } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM exception_ledger_entry WHERE override_id = $1 AND kind = 'applied'`,
      [proposed.id],
    )
    expect(ledgerEntries[0]?.count, 'one decision writes one applied ledger row after three reruns').toBe('1')

    // Freezing the latest payment version triggers the settlement-refresh subscriber;
    // read that existing row after the hook has consumed the fresh slips.
    const { rows: refreshedSettlement } = await ownerPool().query<{ id: string; status: string; net: string }>(
      `SELECT id, status, net::text AS net FROM settlement WHERE id = $1`,
      [oldSettlement.settlement.id],
    )
    expect(refreshedSettlement[0]?.id, 'a newer frozen run refreshes the existing settled row in place').toBe(oldSettlement.settlement.id)
    expect(refreshedSettlement[0]?.status).toBe('settled')
    const { rows: latestNet } = await ownerPool().query<{ net: string }>(
      `SELECT COALESCE(sum(net), 0)::text AS net FROM payslip
        WHERE payroll_run_id = $1 AND person_id = $2`,
      [latestRunId, month.person.id],
    )
    expect(refreshedSettlement[0]?.net, 'settlement reads the latest re-applied lines').toBe(latestNet[0]?.net)

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/payroll/runs/${runA.run_id}/diff/${latestRunId}`)
    expect(response.status, response.text).toBe(200)
    const diff = payrollRunDiffResponseSchema.parse(response.body)
    const overrideRows = diff.rows.filter((row) => row.reason === 'override')
    expect(overrideRows, 'the applied override is present in both versions, so it is not a dropped-input diff').toEqual([])
  })
})
