/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:19; spec.md §1.1.
 * Pins P8-RULINGS.md R-6: `migration_posted` participates in balance, repayment selection
 * skips it, `markPosted` cannot add a payslip line to it, reconciliation has no migrated
 * advance gap, and P-6's installment row carries the flag. Owed by P8-T05; all subjects are
 * synthetic and the posting arrangement uses the public migration seam.
 */
import { expect, it } from 'vitest'
import { createAdvanceReconciliationService, createAdvanceRecoveryService, createAdvanceService } from '../../../src/money/payroll/index.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import { createMigrationControlTotalService, createOpeningBalancePostingService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { migrationReadContext, migrationWriteContext, openAndEnterMigrationBatch, seedMigrationActors, seedSeptemberPayrollSubject, tableCount, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

it('treats a pre-cutover installment as posted across balance, repayment, markPosted, reconciliation and P-6', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const entered = await openAndEnterMigrationBatch(world, actors)
  await verifyPlans(entered.plans, actors.verifierId)
  await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
  const post = await createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(actors.posterId))
  expect(post.posted_plan_count).toBe(60)
  const plan = entered.plans.find((row) => row.kind === 'advance_plan')
  const subject = world.batchPlanSubjects[0]
  if (!plan || !subject) throw new Error('synthetic BR-12 advance subject missing')
  const advanceRow = await ownerPool().query<{ posted_ref: Record<string, unknown> | null }>(
    `SELECT posted_ref FROM opening_balance_plan WHERE id = $1`, [plan.id],
  )
  const advanceId = String(advanceRow.rows[0]?.posted_ref?.advance_id)
  const service = createAdvanceService()
  const readContext = await migrationReadContext(actors.posterId, '2026-09-30')

  const balance = await service.list(readContext, { person: plan.person_id, page: 1, limit: 50 })
  expect(balance.totals.outstanding_total).toBe('666.6667')
  const p6Rows = await service.installments(readContext, advanceId, { page: 1, limit: 50 })
  expect(p6Rows.rows[0]).toMatchObject({ migration_posted: true, posted_payslip_line_id: null, amount: '333.3333' })
  expect(p6Rows.rows[0]?.migration_posted).toBe(true)

  const payslip = await seedSeptemberPayrollSubject(subject)
  const payrollInputs = await readPayrollInputs(payslip.payrollRunId)
  const septemberInput = payrollInputs.find((row) => row.contract.personId === plan.person_id)
  expect(septemberInput?.advanceInstalments).toEqual([
    { advanceId, sequence: 2, duePeriod: '2026-09', amount: '333.3333' },
  ])
  const dueLines = await service.repaymentLines({
    personId: plan.person_id,
    yearMonth: '2026-09',
    payrollRunId: payslip.payrollRunId,
    slips: [{
      payslipId: payslip.payslipId,
      employmentContractId: subject.contract.id,
      accountingPeriodId: payslip.accountingPeriodId,
      payCycleId: null,
      netSoFar: '480.0000',
      isPersonPrimary: true,
    }],
    primaryPayslipId: payslip.payslipId,
    resolved: {},
    taxableBase: '480.0000',
    resolvedRuleIds: {},
  }, migrationWriteContext(actors.posterId))
  expect(dueLines[0]?.exactAmount).toBe('333.3333')
  expect(dueLines[0]?.advanceInstallmentIds).toEqual([`${advanceId}:2`])

  // Even a caller that accidentally includes this ID cannot turn the migration marker
  // into a payroll line. Use the real synthetic September basic payslip line as the FK.
  await service.markPosted([{ advanceInstallmentIds: [`${advanceId}:1`], payslipLineId: payslip.basicLineId }], migrationWriteContext(actors.posterId))
  const afterMarkPosted = await service.installments(readContext, advanceId, { page: 1, limit: 50 })
  expect(afterMarkPosted.rows.find((row) => row.sequence === 1)).toMatchObject({ migration_posted: true, posted_payslip_line_id: null })
  expect(await tableCount('SELECT count(*) FROM advance_installment WHERE advance_id = $1 AND migration_posted AND posted_payslip_line_id IS NOT NULL', [advanceId])).toBe(0)

  const recoveryService = createAdvanceRecoveryService()
  const recovery = await recoveryService.open(advanceId, { last_known_contact: null, note: 'Synthetic migration-predicate recovery check.' }, migrationWriteContext(actors.posterId))
  await recoveryService.writeOff(recovery.recovery.id, {
    // PD-571: a write-off's reason is an A-6 «أسباب السلف» row, never a migration-domain code.
    reason_code_id: await seedReasonCode({ domain: 'advance', code: 'P8AMPWO' }),
    second_approver_id: actors.verifierId,
    note: 'Synthetic write-off reads only the remaining 666.6667 balance.',
  }, migrationWriteContext(actors.posterId))
  const writeOffOverride = await ownerPool().query<{ computed_value: string; applied_value: string; money_effect: string | null }>(
    `SELECT computed_value #>> '{}' AS computed_value, applied_value #>> '{}' AS applied_value, money_effect::text
       FROM "override" WHERE subject_ref->>'advance' = $1 ORDER BY proposed_at DESC LIMIT 1`,
    [advanceId],
  )
  expect(writeOffOverride.rows[0]).toEqual({ computed_value: '666.6667', applied_value: '0.0000', money_effect: '-666.6667' })

  // Only the September-due installment may be recovered by this run. The following
  // installment is not yet due and must stay scheduled for its owning month.
  await service.markPosted([{ advanceInstallmentIds: [`${advanceId}:2`], payslipLineId: payslip.basicLineId }], migrationWriteContext(actors.posterId))
  const completedAfterPayroll = await ownerPool().query<{ status: string }>('SELECT status FROM advance WHERE id = $1', [advanceId])
  expect(completedAfterPayroll.rows[0]?.status).toBe('disbursed')

  const reconciliation = await createAdvanceReconciliationService().reconcile(readContext, 'SYNTHETIC-ENTITY-WIDE')
  const allPostedSubject = world.batchPlanSubjects[1]
  if (!allPostedSubject) throw new Error('synthetic all-posted reconciliation subject missing')
  expect(reconciliation.unmatched_rows.some((row) => row.person_id === allPostedSubject.person.id)).toBe(false)
  const br12Reconciliation = reconciliation.unmatched_rows.find((row) => row.person_id === plan.person_id)
  expect(br12Reconciliation?.withheld).toBe('333.3333')
})
