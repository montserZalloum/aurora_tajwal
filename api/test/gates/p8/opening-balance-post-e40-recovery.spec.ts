/**
 * Regression for Lane OPENBAL F-01. The fixture deliberately omits MIG-OPENING-POST:
 * posting must ensure its entity-scoped runtime reference in the posting transaction.
 * The E40-shaped schedule keeps 1 July 2026 explicit as the opening-balance effective
 * date and proves five pre-cutover installments plus normal July payroll recovery.
 */
import { expect, it } from 'vitest'
import type { OpeningBalancePlanCreate, SupplyControlTotalsRequest } from '@tajwal/contracts'
import { createAdvanceService } from '../../../src/money/payroll/index.js'
import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
  createOpeningBalanceVerificationService,
} from '../../../src/surfaces/migration/index.js'
import {
  migrationReadContext,
  migrationWriteContext,
  seedPayrollSubject,
  seedMigrationActors,
  tableCount,
} from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

const AS_OF = '2026-07-01'

it('posts E40 opening balance with the migrated runtime reason code and recovers remaining installments in July payroll', async () => {
  const world = await seedMigrationWorld({ omitOpeningPostReasonCode: true })
  const subject = world.batchPlanSubjects[0]
  if (!subject) throw new Error('synthetic E40 opening-balance subject missing')
  const actors = await seedMigrationActors()
  const asOfWrite = (actorId: string, reason: string) => {
    const context = migrationWriteContext(actorId, reason)
    return { ...context, scopeContext: { ...context.scopeContext, asOf: AS_OF } }
  }
  const batch = await createOpeningBalanceBatchService().open({
    as_of_date: AS_OF,
    label_ar: 'أرصدة افتتاحية اصطناعية حتى 1 تموز 2026',
    control_source: 'customer',
    customer_control_sheet_key: 'synthetic/pf-openbal/e40-control.xlsx',
    notes: 'Synthetic E40-shaped older-advance regression; not customer data.',
  }, asOfWrite(actors.entererId, 'Open synthetic E40 cutover batch'))

  const advanceInput: OpeningBalancePlanCreate = {
    person_id: subject.person.id,
    employment_contract_id: subject.contract.id,
    source_ref: 'synthetic/pf-openbal/E40/advance',
    note: 'Synthetic older advance; five installments were withheld before cutover.',
    kind: 'advance_plan',
    amount: '3000.0000',
    voucher_no: 'SYN-PF-E40-ADV-OPEN',
    voucher_date: '2026-06-30',
    disbursed_channel: 'bank',
    installments_total: 9,
    installments_posted: 5,
    installments: [
      { sequence: 1, due_period: '2026-02', amount: '300.0000', state: 'posted_before_cutover', posted_reference: 'synthetic/payroll/2026-02' },
      { sequence: 2, due_period: '2026-03', amount: '300.0000', state: 'posted_before_cutover', posted_reference: 'synthetic/payroll/2026-03' },
      { sequence: 3, due_period: '2026-04', amount: '400.0000', state: 'posted_before_cutover', posted_reference: 'synthetic/payroll/2026-04' },
      { sequence: 4, due_period: '2026-05', amount: '400.0000', state: 'posted_before_cutover', posted_reference: 'synthetic/payroll/2026-05' },
      { sequence: 5, due_period: '2026-06', amount: '200.0000', state: 'posted_before_cutover', posted_reference: 'synthetic/payroll/2026-06' },
      { sequence: 6, due_period: '2026-07', amount: '400.0000', state: 'scheduled' },
      { sequence: 7, due_period: '2026-08', amount: '400.0000', state: 'scheduled' },
      { sequence: 8, due_period: '2026-09', amount: '400.0000', state: 'scheduled' },
      { sequence: 9, due_period: '2026-10', amount: '200.0000', state: 'scheduled' },
    ],
  }
  const planService = createOpeningBalancePlanService()
  const hireDatePlan = await planService.create(batch.id, {
    person_id: subject.person.id,
    employment_contract_id: subject.contract.id,
    source_ref: 'synthetic/pf-openbal/E40/hire-date',
    note: 'Synthetic verified hire-date evidence.',
    kind: 'hire_date',
    hire_date: subject.hireDate,
  }, asOfWrite(actors.entererId, 'Enter synthetic E40 hire date'))
  const advancePlan = await planService.create(batch.id, advanceInput, asOfWrite(actors.entererId, 'Enter synthetic E40 older advance'))

  const verifier = createOpeningBalanceVerificationService()
  await verifier.verify(hireDatePlan.id, { note: 'Synthetic hire date checked against the source.' }, asOfWrite(actors.verifierId, 'Verify synthetic hire date'))
  await verifier.verify(advancePlan.id, { note: 'Synthetic schedule checked against the source.' }, asOfWrite(actors.verifierId, 'Verify synthetic older advance'))

  const values: Array<[string, string, 'money' | 'count']> = [
    ['advances_total', '3000.0000', 'money'],
    ['advances_outstanding_total', '1400.0000', 'money'],
    ['advances_withheld_total', '1600.0000', 'money'],
    ['withheld_unvouchered_total', '0.0000', 'money'],
    ['suspense_held_total', '0.0000', 'money'],
    ['ss_registered_wage_total', '0.0000', 'money'],
    ['hire_date_verified_count', '1.0000', 'count'],
    ['persons_in_batch_count', '1.0000', 'count'],
    ['in_flight_transfer_count', '0.0000', 'count'],
    ['open_review_item_count', '0.0000', 'count'],
  ]
  const controlTotals: SupplyControlTotalsRequest = values.map(([key, control_value, unit]) => ({
    key,
    label_ar: `بيانات اصطناعية — ${key}`,
    unit,
    control_value,
    supplied_by: 'Synthetic E40 regression fixture',
    source_document_key: `synthetic/pf-openbal/e40-control/${key}.xlsx`,
  }))
  await createMigrationControlTotalService().supply(batch.id, controlTotals, asOfWrite(actors.entererId, 'Supply synthetic E40 controls'))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId, AS_OF))

  // The fixture still leaves the row absent here; posting ensures the system reason
  // within its transaction. The separate entity-post spec also proves this on a
  // non-default entity that migration 1180 cannot pre-seed.
  const posting = createOpeningBalancePostingService()
  const posted = await posting.post(batch.id, asOfWrite(actors.posterId, 'Post synthetic E40 opening balance'))
  expect(posted).toEqual({ batch_id: batch.id, posted_plan_count: 2 })
  const asOfRow = await ownerPool().query<{ as_of_date: string; status: string }>(
    'SELECT as_of_date::text, status FROM opening_balance_batch WHERE id = $1', [batch.id],
  )
  expect(asOfRow.rows[0]).toEqual({ as_of_date: AS_OF, status: 'posted' })

  const reasonCode = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE legal_entity_id = default_legal_entity_id() AND domain = 'migration' AND code = 'MIG-OPENING-POST' AND retired_at IS NULL`,
  )
  expect(reasonCode.rows).toHaveLength(1)
  const batchAudit = await ownerPool().query<{ before_status: string; after_status: string; reason_code_id: string | null }>(
    `SELECT before->>'status' AS before_status, after->>'status' AS after_status, reason_code_id
       FROM audit_event WHERE entity_type = 'opening_balance_batch' AND entity_id = $1 AND action = 'apply'`,
    [batch.id],
  )
  expect(batchAudit.rows).toEqual([{ before_status: 'reconciled', after_status: 'posted', reason_code_id: reasonCode.rows[0]?.id }])

  const duplicate = await posting.post(batch.id, asOfWrite(actors.posterId, 'Post synthetic E40 opening balance'))
  expect(duplicate).toEqual(posted)
  expect(await tableCount("SELECT count(*) FROM audit_event WHERE entity_type = 'opening_balance_batch' AND entity_id = $1 AND action = 'apply'", [batch.id])).toBe(1)

  const planRef = await ownerPool().query<{ advance_id: string }>(
    `SELECT posted_ref->>'advance_id' AS advance_id FROM opening_balance_plan WHERE id = $1`, [advancePlan.id],
  )
  const advanceId = planRef.rows[0]?.advance_id
  if (!advanceId) throw new Error('posted E40 plan has no linked advance')
  const readContext = await migrationReadContext(actors.posterId, '2026-07-31')
  const advances = createAdvanceService()
  const afterCutover = await advances.list(readContext, { person: subject.person.id, page: 1, limit: 50 })
  expect(afterCutover.totals.outstanding_total).toBe('1400.0000')
  const installments = await advances.installments(readContext, advanceId, { page: 1, limit: 50 })
  expect(installments.rows).toHaveLength(9)
  expect(installments.rows.slice(0, 5).every((row) => row.migration_posted && row.posted_payslip_line_id === null)).toBe(true)
  expect(installments.rows.slice(5).map(({ sequence, due_period, amount, migration_posted }) => ({ sequence, due_period, amount, migration_posted }))).toEqual([
    { sequence: 6, due_period: '2026-07', amount: '400.0000', migration_posted: false },
    { sequence: 7, due_period: '2026-08', amount: '400.0000', migration_posted: false },
    { sequence: 8, due_period: '2026-09', amount: '400.0000', migration_posted: false },
    { sequence: 9, due_period: '2026-10', amount: '200.0000', migration_posted: false },
  ])

  const payroll = await seedPayrollSubject(subject, '2026-07')
  const payrollInputs = await readPayrollInputs(payroll.payrollRunId)
  const julyInput = payrollInputs.find((row) => row.contract.personId === subject.person.id)
  expect(julyInput?.advanceInstalments).toEqual([
    { advanceId, sequence: 6, duePeriod: '2026-07', amount: '400.0000' },
  ])
  const dueLines = await advances.repaymentLines({
    personId: subject.person.id,
    yearMonth: '2026-07',
    payrollRunId: payroll.payrollRunId,
    slips: [{
      payslipId: payroll.payslipId,
      employmentContractId: subject.contract.id,
      accountingPeriodId: payroll.accountingPeriodId,
      payCycleId: null,
      netSoFar: '480.0000',
      isPersonPrimary: true,
    }],
    primaryPayslipId: payroll.payslipId,
    resolved: {},
    taxableBase: '480.0000',
    resolvedRuleIds: {},
  }, asOfWrite(actors.posterId, 'Recover synthetic E40 July installment'))
  expect(dueLines[0]?.exactAmount).toBe('400.0000')
  expect(dueLines[0]?.advanceInstallmentIds).toEqual([`${advanceId}:6`])

  await advances.markPosted([{ advanceInstallmentIds: [`${advanceId}:6`], payslipLineId: payroll.basicLineId }], asOfWrite(actors.posterId, 'Post synthetic E40 July deduction'))
  const afterJulyDeduction = await advances.list(readContext, { person: subject.person.id, page: 1, limit: 50 })
  expect(afterJulyDeduction.totals.outstanding_total).toBe('1000.0000')
})
