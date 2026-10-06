/**
 * Shared helpers for the synthetic P8 migration gate specs.
 *
 * Source: docs/phases/phase-8-reporting-migration/gate.md §2; spec §§2.5–2.9;
 * P8-RULINGS.md R-8/R-9/R-15/R-16 and A-5–A-10/A-15. Owed by P8-T05, P8-T06,
 * P8-T05b, and P8-T12. These helpers create actors and subject rows only; batch,
 * plan, control-total, paste-diff, posting, and override outcomes are produced by the
 * service under test. The one raw batch row below is only a prerequisite subject for
 * paste/control-total specs, never the paste diff or control-total outcome.
 */
import { expect } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type {
  CreateOpeningBalanceBatchRequest,
  OpeningBalancePlanCreate,
  OpeningBalancePlanRow,
} from '@tajwal/contracts'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  createOpeningBalanceBatchService,
  createOpeningBalancePlanService,
} from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { defaultLegalEntityId } from '../p1/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture, seedPayslipFixture } from '../p5/index.js'
import { fixtureId, seedUser } from '../p0/index.js'
import type { MigrationWorld } from './migration-world.js'

export type MigrationActors = {
  entererId: string
  verifierId: string
  posterId: string
  approverId: string
}

let syntheticMigrationEntityId: string | undefined

export type EnteredMigrationBatch = {
  batchId: string
  plans: OpeningBalancePlanRow[]
}

export type PayrollSubject = {
  accountingPeriodId: string
  payrollRunId: string
  payslipId: string
  basicLineId: string
}

export type SeptemberPayrollSubject = PayrollSubject

/** A real synthetic payroll payslip used as an advance deduction calculation subject. */
export async function seedPayrollSubject(
  subject: MigrationWorld['subjects'][number],
  yearMonth: string,
): Promise<PayrollSubject> {
  const departmentId = subject.contract.departmentId
  if (!departmentId) throw new Error('synthetic payroll subject requires a department')
  await seedPayrollRuleLayer()
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth })
  const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
  const payslip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: subject.person.id,
    contractId: subject.contract.id,
    periodRef: yearMonth,
    gross: '480.0000',
    deductions: '0.0000',
    net: '480.0000',
    isPrimary: true,
    lines: [{
      lineType: 'basic',
      hourClass: 'basic',
      quantitySeconds: 208 * 60 * 60,
      unitRate: '2.30769230769230769231',
      exactAmount: '480.0000',
    }],
  })
  const basicLineId = payslip.lineIds[0]
  if (!basicLineId) throw new Error('synthetic payroll payslip did not create its basic line')
  return { accountingPeriodId: period.id, payrollRunId: run.id, payslipId: payslip.id, basicLineId }
}

/** A real synthetic September payslip used by the existing September recovery gate. */
export async function seedSeptemberPayrollSubject(subject: MigrationWorld['subjects'][number]): Promise<SeptemberPayrollSubject> {
  return seedPayrollSubject(subject, '2026-09')
}

export const SYNTHETIC_BATCH_REQUEST: CreateOpeningBalanceBatchRequest = {
  as_of_date: '2026-09-01',
  label_ar: 'بيانات ترحيل اصطناعية للاختبار — لا تحتوي بيانات عميل',
  control_source: 'customer',
  customer_control_sheet_key: 'synthetic/p8/control-totals.xlsx',
  notes: 'Synthetic Phase 8 regression data; not customer data.',
}

export async function seedMigrationActors(): Promise<MigrationActors> {
  syntheticMigrationEntityId = await defaultLegalEntityId()
  const [enterer, verifier, poster, approver] = await Promise.all([
    seedUser({ login: 'p8-migration-enterer' }),
    seedUser({ login: 'p8-migration-verifier' }),
    seedUser({ login: 'p8-migration-poster' }),
    seedUser({ login: 'p8-override-approver' }),
  ])
  return {
    entererId: enterer.id,
    verifierId: verifier.id,
    posterId: poster.id,
    approverId: approver.id,
  }
}

export function migrationWriteContext(
  actorId: string,
  reason = 'Synthetic Phase 8 regression action',
  actorRole = 'payroll_accountant',
): WriteContext & { legalEntityId: string; scopeContext: ScopeContext } {
  if (!syntheticMigrationEntityId) {
    throw new Error('seedMigrationActors must establish the synthetic migration entity before a write context is made')
  }
  return {
    actorId,
    actorRole,
    realm: 'staff',
    requestId: `p8-migration-${actorId.slice(-8)}`,
    reason,
    legalEntityId: syntheticMigrationEntityId,
    scopeContext: {
      principal: {
        userAccountId: actorId,
        realm: 'staff',
        roles: [actorRole],
        permissions: [
          'payroll.opening_balance.manage',
          'payroll.opening_balance.verify',
          'payroll.opening_balance.explain',
          'payroll.opening_balance.post',
          'payroll.opening_balance.internal_close',
        ],
        legalEntityId: syntheticMigrationEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: syntheticMigrationEntityId }],
      asOf: '2026-09-01',
    },
  }
}

export async function migrationReadContext(
  actorId: string,
  asOf = '2026-09-01',
  permissions: readonly string[] = [
    'reporting.report.run', 'payroll.eos.read', 'identity.person.read',
  ],
): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: actorId,
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions,
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
    fieldVisibility: {},
  }
}

/** Opens a batch and enters its plan rows through the public migration service seam. */
export async function openAndEnterMigrationBatch(
  world: MigrationWorld,
  actors: MigrationActors,
  planInputs: readonly OpeningBalancePlanCreate[] = world.planInputs,
): Promise<EnteredMigrationBatch> {
  const batch = await createOpeningBalanceBatchService().open(
    SYNTHETIC_BATCH_REQUEST,
    migrationWriteContext(actors.entererId, 'Open synthetic 2026-09 cutover batch'),
  )
  const planService = createOpeningBalancePlanService()
  const plans: OpeningBalancePlanRow[] = []
  for (const input of planInputs) {
    plans.push(await planService.create(
      batch.id,
      input,
      migrationWriteContext(actors.entererId, 'Enter synthetic plan with source reference'),
    ))
  }
  return { batchId: batch.id, plans }
}

/** A prerequisite batch SUBJECT for a paste or supply test; the tested output stays absent. */
export async function seedOpenBatchSubject(actorId: string, asOfDate = '2026-09-01'): Promise<string> {
  const id = fixtureId('MIGBT', 821)
  const legalEntityId = await defaultLegalEntityId()
  await ownerPool().query(
    `INSERT INTO opening_balance_batch
       (id, legal_entity_id, as_of_date, label_ar, status, opened_by, control_source,
        customer_control_sheet_key, notes)
     VALUES ($1, $2, $4::date,
             'دفعة اصطناعية لاختبار اللصق — ليست بيانات عميل', 'open', $3, 'customer',
             'synthetic/p8/paste-subject.xlsx', 'Synthetic test subject only.')`,
    [id, legalEntityId, actorId, asOfDate],
  )
  return id
}

export async function verifyPlans(
  plans: readonly OpeningBalancePlanRow[],
  verifierId: string,
): Promise<OpeningBalancePlanRow[]> {
  const verificationService = (await import('../../../src/surfaces/migration/index.js'))
    .createOpeningBalanceVerificationService()
  const verified: OpeningBalancePlanRow[] = []
  for (const plan of plans) {
    verified.push(await verificationService.verify(
      plan.id,
      { note: 'Synthetic row verified against its synthetic source cell.' },
      migrationWriteContext(verifierId, 'Verify synthetic opening-balance plan'),
    ))
  }
  return verified
}

export function isOwedBy(error: unknown): error is Error {
  return error instanceof Error && /is not implemented yet — P8-T\d+ owes it/.test(error.message)
}

/** Keeps an unimplemented service's thrown owedBy message as the visible test red. */
export async function expectServiceError(
  work: () => unknown | Promise<unknown>,
  expected: Record<string, unknown>,
): Promise<unknown> {
  try {
    await work()
  } catch (error) {
    if (isOwedBy(error)) throw error
    expect(error).toMatchObject(expected)
    return error
  }
  throw new Error(`expected service error ${JSON.stringify(expected)}`)
}

export async function tableCount(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...values])
  return Number(rows[0]?.count ?? '0')
}
