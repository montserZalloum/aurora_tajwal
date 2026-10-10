/**
 * Gate: docs/phases/phase-8-reporting-migration/gate.md:11 (A-15 changes this row).
 * Spec §2.5 and ruling R-9/A-15; golden 1000.0000 = 3 × 1000/3 installments,
 * and 568.33 / 6,470.00 are sourced to verification-analysis.md:327,333 via R-15.
 * The 60-row subject set and exact R-9 key list are in migration-world.ts. Owed by P8-T05.
 */
import { describe, expect, it } from 'vitest'
import type { OpeningBalancePlanCreate } from '@tajwal/contracts'
import { leaveTypeId } from '../../../db/seed/p5/keys.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceExplanationService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
  createOpeningBalanceVerificationService,
} from '../../../src/surfaces/migration/index.js'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { ownerPool } from '../../setup.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import {
  expectServiceError,
  migrationWriteContext,
  migrationReadContext,
  openAndEnterMigrationBatch,
  seedMigrationActors,
  type EnteredMigrationBatch,
  verifyPlans,
} from '../../fixtures/p8/migration-fixtures.js'

const EXPECTED_R9_KEYS = [
  'advances_total',
  'advances_outstanding_total',
  'advances_withheld_total',
  'withheld_unvouchered_total',
  'suspense_held_total',
  `leave_liability_days:${leaveTypeId('ANNUAL')}`,
  'ss_registered_wage_total',
  'hire_date_verified_count',
  'persons_in_batch_count',
  'in_flight_transfer_count',
  'open_review_item_count',
].toSorted()
const EXPECTED_R9_VALUES: Record<string, string> = {
  advances_total: '3200.0000',
  advances_outstanding_total: '2666.6667',
  advances_withheld_total: '533.3333',
  withheld_unvouchered_total: '6970.0000',
  suspense_held_total: '818.3300',
  [`leave_liability_days:${leaveTypeId('ANNUAL')}`]: '21.0000',
  ss_registered_wage_total: '650.0000',
  hire_date_verified_count: '24.0000',
  persons_in_batch_count: '24.0000',
  in_flight_transfer_count: '2.0000',
  open_review_item_count: '2.0000',
}

describe('gate p8 · reconciliation-control-totals (A-15 / R-9)', () => {
  it('matches all 60 synthetic plans, explains both +10/−10 keys, then matches live values after post', async () => {
    const world = await seedMigrationWorld()
    const actors = await seedMigrationActors()
    expect(world.planInputs).toHaveLength(60)
    expect(world.batchPlanSubjects).toHaveLength(24)
    const hireDatePlans = world.planInputs.filter((row) => row.kind === 'hire_date')
    expect(hireDatePlans).toHaveLength(24)
    expect(hireDatePlans.map((row) => row.person_id).toSorted()).toEqual(
      world.batchPlanSubjects.map((subject) => subject.person.id).toSorted(),
    )
    expect(Object.keys(world.expectedControlValues).toSorted()).toEqual(EXPECTED_R9_KEYS)
    expect(world.expectedControlValues).toEqual(EXPECTED_R9_VALUES)

    const batch: EnteredMigrationBatch = await openAndEnterMigrationBatch(world, actors)
    const verified = await Promise.all(batch.plans.map((plan) =>
      createOpeningBalanceVerificationService().verify(
        plan.id,
        { note: 'Synthetic source checked by the second actor.' },
        migrationWriteContext(actors.verifierId, 'Verify synthetic opening balance'),
      ),
    ))
    expect(verified).toHaveLength(60)
    expect(verified.every((plan) => plan.status === 'verified')).toBe(true)

    const totalsService = createMigrationControlTotalService()
    await totalsService.supply(
      batch.batchId,
      world.controlTotals,
      migrationWriteContext(actors.entererId, 'Supply synthetic control totals'),
    )
    const firstReconcile = await createOpeningBalanceReconciliationService().reconcile(
      batch.batchId,
      await migrationReadContext(actors.entererId),
    )
    expect(firstReconcile).toHaveLength(EXPECTED_R9_KEYS.length)
    expect(firstReconcile.every((row) => row.status === 'match' && row.difference === '0.0000')).toBe(true)
    expect(Object.fromEntries(firstReconcile.map((row) => [row.key, row.system_value]))).toEqual(EXPECTED_R9_VALUES)

    // W3-13 — the reconciliation READ carries the counts the UI states and the required
    // keys (with the server's unit + Arabic label), so E-9 sums nothing and invents no key.
    const afterSupplyRead = await createMigrationControlTotalService().reconciliation(
      batch.batchId,
      await migrationReadContext(actors.entererId),
    )
    expect(afterSupplyRead.plan_count).toBe(60)
    expect(afterSupplyRead.kind_counts).toEqual({
      advance_plan: 12,
      withheld_unvouchered: 6,
      suspense: 6,
      leave_balance: 6,
      ss_registered_wage: 2,
      hire_date: 24,
      in_flight_transfer: 2,
      open_review_item: 2,
    })
    expect(afterSupplyRead.mismatch_count).toBe(0)
    expect(afterSupplyRead.pending_verification_count).toBe(0)
    expect(afterSupplyRead.required_keys).toHaveLength(EXPECTED_R9_KEYS.length)
    for (const key of EXPECTED_R9_KEYS) {
      expect(afterSupplyRead.required_keys.some((entry) => entry.key === key)).toBe(true)
    }
    const annualLeaveKey = afterSupplyRead.required_keys.find((entry) => entry.key === `leave_liability_days:${leaveTypeId('ANNUAL')}`)
    expect(annualLeaveKey).toMatchObject({ unit: 'days' })
    expect(annualLeaveKey?.label_ar).toContain('أيام الإجازة')

    const targetInput = world.planInputs.find((row) => row.kind === 'advance_plan' && row.person_id === world.batchPlanSubjects[0]?.person.id)
    const targetRow = batch.plans.find((row) => row.kind === 'advance_plan' && row.person_id === world.batchPlanSubjects[0]?.person.id)
    if (!targetInput || targetInput.kind !== 'advance_plan' || !targetRow) {
      throw new Error('synthetic BR-12 advance row is absent')
    }
    const mistyped: OpeningBalancePlanCreate = {
      ...targetInput,
      installments: [
        { sequence: 1, due_period: '2026-08', amount: '343.3333', state: 'posted_before_cutover', posted_reference: 'SYNTHETIC/PAYROLL/2026-08' },
        { sequence: 2, due_period: '2026-09', amount: '323.3333', state: 'scheduled' },
        { sequence: 3, due_period: '2026-10', amount: '333.3334', state: 'scheduled' },
      ],
    }
    const edited = await createOpeningBalancePlanService().update(
      targetRow.id,
      mistyped,
      migrationWriteContext(actors.entererId, 'Correct synthetic plan with an intentional control mismatch'),
    )
    expect(edited.status).toBe('entered')
    // After an edit the plan returns to `entered` (A-6): the read reports it as pending
    // verification, and its counts still equal the server's own (never a browser sum).
    const afterEditRead = await createMigrationControlTotalService().reconciliation(
      batch.batchId,
      await migrationReadContext(actors.entererId),
    )
    expect(afterEditRead.plan_count).toBe(60)
    expect(afterEditRead.pending_verification_count).toBe(1)
    expect(afterEditRead.mismatch_count).toBe(0)
    expect(afterEditRead.kind_counts.advance_plan).toBe(12)
    expect(afterEditRead.required_keys.some((entry) => entry.key === `leave_liability_days:${leaveTypeId('ANNUAL')}`)).toBe(true)
    await createOpeningBalanceVerificationService().verify(
      edited.id,
      { note: 'Second actor verified the deliberately mistyped installment schedule.' },
      migrationWriteContext(actors.verifierId, 'Re-verify intentionally mistyped synthetic plan'),
    )

    const afterEdit = await createOpeningBalanceReconciliationService().reconcile(
      batch.batchId,
      await migrationReadContext(actors.entererId),
    )
    const withheld = afterEdit.find((row) => row.key === 'advances_withheld_total')
    const outstanding = afterEdit.find((row) => row.key === 'advances_outstanding_total')
    const total = afterEdit.find((row) => row.key === 'advances_total')
    expect(withheld).toMatchObject({ status: 'mismatch', difference: '10.0000' })
    expect(outstanding).toMatchObject({ status: 'mismatch', difference: '-10.0000' })
    expect(total).toMatchObject({ status: 'match', difference: '0.0000' })
    await expectServiceError(
      () => createOpeningBalancePostingService().post(batch.batchId, migrationWriteContext(actors.posterId)),
      { code: 'ReconciliationIncomplete', status: 409, details: { keys: expect.arrayContaining(['advances_withheld_total', 'advances_outstanding_total']) } },
    )

    const explanationService = createOpeningBalanceExplanationService()
    for (const key of ['advances_withheld_total', 'advances_outstanding_total']) {
      const explained = await explanationService.explain(
        batch.batchId,
        key,
        { reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'] ?? '', note: 'Synthetic source control deliberately differs by 10.0000.' },
        migrationWriteContext(actors.entererId, 'Explain synthetic control-total variance'),
      )
      expect(explained).toMatchObject({ key, status: 'explained' })
      const systemBeforeExplain = afterEdit.find((row) => row.key === key)?.system_value
      expect(explained.system_value).toBe(systemBeforeExplain)
      expect(explained.control_value).toBe(world.expectedControlValues[key])
    }
    const allowedPost = await createOpeningBalancePostingService().post(
      batch.batchId,
      migrationWriteContext(actors.posterId, 'Post synthetic batch with documented control differences'),
    )
    expect(allowedPost).toMatchObject({ batch_id: batch.batchId, posted_plan_count: 60 })

    const { rows: storedTotals } = await ownerPool().query<{
      key: string
      supplied_by: string
      source_document_key: string | null
      system_value: string | null
      live_value: string | null
      status: string
    }>(
      `SELECT key, supplied_by, source_document_key, system_value::text, live_value::text, status
         FROM migration_control_total WHERE batch_id = $1 ORDER BY key`,
      [batch.batchId],
    )
    expect(storedTotals).toHaveLength(EXPECTED_R9_KEYS.length)
    expect(storedTotals.every((row) => row.supplied_by.length > 0 && row.source_document_key !== null)).toBe(true)
    expect(storedTotals.every((row) => row.live_value !== null && row.live_value === row.system_value)).toBe(true)
    expect(storedTotals.find((row) => row.key === 'advances_withheld_total')?.status).toBe('explained')
    expect(storedTotals.find((row) => row.key === 'advances_outstanding_total')?.status).toBe('explained')

    const report = await createFixedReportRegistry().run(
      'opening-balance-reconciliation',
      { batch_id: batch.batchId },
      await migrationReadContext(actors.entererId, '2026-09-01', ['payroll.opening_balance.manage']),
    )
    expect(report.rows).toHaveLength(11)
    expect(report.rows.every((row) => row.live_value === row.system_value)).toBe(true)
  })

  it('refuses post when one system key has no supplied control row', async () => {
    const world = await seedMigrationWorld()
    const actors = await seedMigrationActors()
    const batch = await openAndEnterMigrationBatch(world, actors)
    await verifyPlans(batch.plans, actors.verifierId)
    await createMigrationControlTotalService().supply(
      batch.batchId,
      world.controlTotals.filter((row) => row.key !== 'open_review_item_count'),
      migrationWriteContext(actors.entererId),
    )
    await createOpeningBalanceReconciliationService().reconcile(batch.batchId, await migrationReadContext(actors.entererId))
    await expectServiceError(
      () => createOpeningBalancePostingService().post(batch.batchId, migrationWriteContext(actors.posterId)),
      { status: 409, code: 'ReconciliationIncomplete', details: { keys: expect.arrayContaining(['open_review_item_count']) } },
    )
  })

  it('refuses post when verified hire-date plans do not cover every person in the batch', async () => {
    const world = await seedMigrationWorld()
    const actors = await seedMigrationActors()
    const planInputs = world.planInputs.filter((row) => !(row.kind === 'hire_date' && row.person_id === world.batchPlanSubjects[23]?.person.id))
    const batch = await openAndEnterMigrationBatch(world, actors, planInputs)
    await verifyPlans(batch.plans, actors.verifierId)
    const controls = world.controlTotals.map((row) => row.key === 'hire_date_verified_count'
      ? Object.assign({}, row, { control_value: '23.0000' })
      : row)
    await createMigrationControlTotalService().supply(batch.batchId, controls, migrationWriteContext(actors.entererId))
    const rows = await createOpeningBalanceReconciliationService().reconcile(batch.batchId, await migrationReadContext(actors.entererId))
    expect(rows.find((row) => row.key === 'hire_date_verified_count')?.system_value).toBe('23.0000')
    expect(rows.find((row) => row.key === 'persons_in_batch_count')?.system_value).toBe('24.0000')
    expect(rows.every((row) => row.status === 'match')).toBe(true)
    await expectServiceError(
      () => createOpeningBalancePostingService().post(batch.batchId, migrationWriteContext(actors.posterId)),
      { status: 409, code: 'ReconciliationIncomplete', details: { keys: expect.arrayContaining(['hire_date_verified_count', 'persons_in_batch_count']) } },
    )
  })
})
