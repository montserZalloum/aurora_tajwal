import { expect, it } from 'vitest'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type SupplyControlTotalsRequest,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
  createOpeningBalanceVerificationService,
} from '../../../src/surfaces/migration/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { migrationReadContext, migrationWriteContext, seedMigrationActors } from '../../fixtures/p8/migration-fixtures.js'
import type { MigrationSubject } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'
import { seedSecondLegalEntity } from '../../support/app.js'

const AS_OF = '2026-07-01'
const CONTROL_VALUES: Array<[string, string, 'money' | 'count']> = [
  ['advances_total', '0.0000', 'money'],
  ['advances_outstanding_total', '0.0000', 'money'],
  ['advances_withheld_total', '0.0000', 'money'],
  ['withheld_unvouchered_total', '0.0000', 'money'],
  ['suspense_held_total', '0.0000', 'money'],
  ['ss_registered_wage_total', '0.0000', 'money'],
  ['hire_date_verified_count', '1.0000', 'count'],
  ['persons_in_batch_count', '1.0000', 'count'],
  ['in_flight_transfer_count', '0.0000', 'count'],
  ['open_review_item_count', '0.0000', 'count'],
]

async function seedSubject(legalEntityId: string): Promise<MigrationSubject> {
  const clientId = fixtureId('OBF01CLIENT', 1)
  const siteId = fixtureId('OBF01SITE', 1)
  const departmentId = fixtureId('OBF01DEPT', 1)
  const jobTitleId = fixtureId('OBF01TITLE', 1)
  const personId = fixtureId('OBF01PERSON', 1)
  const contractId = fixtureId('OBF01CONTRACT', 1)

  await ownerPool().query(
    `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, created_by)
     VALUES ($1, $2, 'OB-F01-CLIENT', 'عميل اختبار رصيد افتتاحي', 'Opening balance test client', 'fixture')`,
    [clientId, legalEntityId],
  )
  await ownerPool().query(
    `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
     VALUES ($1, $2, $3, 'OB-F01-SITE', 'موقع اختبار الرصيد الافتتاحي', 'Opening balance test site', 'fixture')`,
    [siteId, legalEntityId, clientId],
  )
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, 'OB-F01-DEPT', 'قسم اختبار الرصيد الافتتاحي', DATE '2010-01-01', 'fixture')`,
    [departmentId, legalEntityId, siteId],
  )
  await ownerPool().query(
    `INSERT INTO job_title (id, legal_entity_id, code, name_ar, created_by)
     VALUES ($1, $2, 'OB-F01-TITLE', 'عامل اختبار الرصيد الافتتاحي', 'fixture')`,
    [jobTitleId, legalEntityId],
  )
  await ownerPool().query(
    `INSERT INTO person
       (id, legal_entity_id, master_job_number, name_ar, name_en, hire_date, status, created_by)
     VALUES ($1, $2, 'SYN-OB-F01-001', 'موظف اختبار الرصيد الافتتاحي', 'Opening balance test employee', DATE '2010-01-01', 'active', 'fixture')`,
    [personId, legalEntityId],
  )
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'شهري', DATE '2010-01-01', 'monthly', '480.0000', true, 'active', 'fixture')`,
    [contractId, legalEntityId, personId, siteId, departmentId, jobTitleId],
  )
  await ownerPool().query('UPDATE person SET primary_contract_id = $2 WHERE id = $1', [personId, contractId])

  return {
    person: {
      id: personId,
      nameAr: 'موظف اختبار الرصيد الافتتاحي',
      masterJobNumber: 'SYN-OB-F01-001',
      nationalId: null,
      identifierId: null,
    },
    contract: {
      id: contractId,
      personId,
      siteId,
      departmentId,
      jobTitleId,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '480.0000',
      effectiveFrom: '2010-01-01',
      effectiveTo: null,
    },
    jobNumber: 'SYN-OB-F01-001',
    nameAr: 'موظف اختبار الرصيد الافتتاحي',
    hireDate: '2010-01-01',
  }
}

function scopeForEntity(context: ScopeContext, legalEntityId: string, asOf: string): ScopeContext {
  return {
    ...context,
    principal: { ...context.principal, legalEntityId },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

async function makeReconciledScenario() {
  const entity = await seedSecondLegalEntity()
  const actors = await seedMigrationActors()
  const subject = await seedSubject(entity.id)
  const personId = subject.person.id
  const contractId = subject.contract.id
  await ownerPool().query(
    'UPDATE user_account SET legal_entity_id = $2 WHERE id = ANY($1::text[])',
    [[actors.entererId, actors.verifierId, actors.posterId], entity.id],
  )
  const write = (actorId: string, reason: string) => {
    const context = migrationWriteContext(actorId, reason)
    return {
      ...context,
      legalEntityId: entity.id,
      scopeContext: scopeForEntity(context.scopeContext, entity.id, AS_OF),
    }
  }
  const readBase = await migrationReadContext(actors.entererId, AS_OF)
  const read = scopeForEntity(readBase, entity.id, AS_OF)
  const batch = await createOpeningBalanceBatchService().open({
    as_of_date: AS_OF,
    label_ar: 'دفعة اختبار كيان غير افتراضي حتى 1 تموز 2026',
    control_source: 'customer',
    customer_control_sheet_key: 'synthetic/pf-openbal/non-default-control.xlsx',
    notes: 'Synthetic F-01 non-default-entity regression; no customer data.',
  }, write(actors.entererId, 'Open synthetic non-default opening-balance batch'))
  const plan = await createOpeningBalancePlanService().create(batch.id, {
    person_id: subject.person.id,
    employment_contract_id: subject.contract.id,
    source_ref: 'synthetic/pf-openbal/non-default/hire-date',
    note: 'Synthetic hire-date evidence for the entity-scoped post regression.',
    kind: 'hire_date',
    hire_date: subject.hireDate,
  }, write(actors.entererId, 'Enter synthetic non-default hire date'))
  await createOpeningBalanceVerificationService().verify(
    plan.id,
    { note: 'Synthetic hire date checked against the source.' },
    write(actors.verifierId, 'Verify synthetic non-default hire date'),
  )
  const controls: SupplyControlTotalsRequest = CONTROL_VALUES.map(([key, control_value, unit]) => ({
    key,
    label_ar: `بيانات اصطناعية — ${key}`,
    unit,
    control_value,
    supplied_by: 'Synthetic non-default-entity F-01 regression',
    source_document_key: `synthetic/pf-openbal/non-default-control/${key}.xlsx`,
  }))
  await createMigrationControlTotalService().supply(
    batch.id,
    controls,
    write(actors.entererId, 'Supply synthetic non-default controls'),
  )
  await createOpeningBalanceReconciliationService().reconcile(batch.id, read)

  return {
    entity,
    actors,
    subject,
    batchId: batch.id,
    planId: plan.id,
    write,
    cleanup: async () => {
      await ownerPool().query('DELETE FROM audit_event WHERE legal_entity_id = $1', [entity.id])
      await ownerPool().query('DELETE FROM opening_balance_installment WHERE plan_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)', [batch.id])
      await ownerPool().query('DELETE FROM opening_balance_plan WHERE batch_id = $1', [batch.id])
      await ownerPool().query('DELETE FROM migration_control_total WHERE batch_id = $1', [batch.id])
      await ownerPool().query('DELETE FROM opening_balance_batch WHERE id = $1', [batch.id])
      await ownerPool().query('UPDATE person SET primary_contract_id = NULL WHERE id = $1', [personId])
      await ownerPool().query('DELETE FROM employment_contract WHERE id = $1', [contractId])
      await ownerPool().query('DELETE FROM person WHERE id = $1', [personId])
      await ownerPool().query('DELETE FROM job_title WHERE id = $1', [fixtureId('OBF01TITLE', 1)])
      await entity.cleanup()
    },
  }
}

it('does not auto-create a missing reserved posting reason for a post-migration entity', async () => {
  const scenario = await makeReconciledScenario()
  try {
    await ownerPool().query(
      `DELETE FROM reason_code WHERE legal_entity_id = $1 AND system_key = 'migration.opening_post'`,
      [scenario.entity.id],
    )
    const before = await ownerPool().query(
      `SELECT 1 FROM reason_code
        WHERE legal_entity_id = $1 AND system_key = 'migration.opening_post'`,
      [scenario.entity.id],
    )
    expect(before.rows).toHaveLength(0)

    await expect(createOpeningBalancePostingService().post(
      scenario.batchId,
      scenario.write(scenario.actors.posterId, 'Post without reserved reason'),
    )).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409 })
    const after = await ownerPool().query(
      `SELECT 1 FROM reason_code WHERE legal_entity_id = $1 AND system_key = 'migration.opening_post'`,
      [scenario.entity.id],
    )
    expect(after.rows).toHaveLength(0)
  } finally {
    await scenario.cleanup()
  }
})

it('posts a reconciled opening balance for a non-default entity with its ensured reserved reason', async () => {
  const scenario = await makeReconciledScenario()
  try {
    const reserved = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND system_key = 'migration.opening_post' AND retired_at IS NULL`,
      [scenario.entity.id],
    )
    expect(reserved.rows).toHaveLength(1)
    const posted = await createOpeningBalancePostingService().post(
      scenario.batchId,
      scenario.write(scenario.actors.posterId, 'Post synthetic non-default opening balance'),
    )
    expect(posted).toMatchObject({ batch_id: scenario.batchId, posted_plan_count: 1 })
    const outcomes = await ownerPool().query<{ batch_status: string; plan_status: string }>(
      `SELECT b.status AS batch_status, p.status AS plan_status
         FROM opening_balance_batch b JOIN opening_balance_plan p ON p.batch_id = b.id
        WHERE b.id = $1`,
      [scenario.batchId],
    )
    expect(outcomes.rows).toEqual([{ batch_status: 'posted', plan_status: 'posted' }])
  } finally {
    await scenario.cleanup()
  }
})

it('refuses a retired entity-specific post reason with an Arabic DomainError and leaves the batch retryable', async () => {
  const scenario = await makeReconciledScenario()
  try {
    await ownerPool().query(
      `UPDATE reason_code SET retired_at = now()
        WHERE legal_entity_id = $1 AND system_key = 'migration.opening_post'`,
      [scenario.entity.id],
    )
    let refusal: unknown
    try {
      await createOpeningBalancePostingService().post(
        scenario.batchId,
        scenario.write(scenario.actors.posterId, 'Attempt post with retired system reason'),
      )
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(DomainError)
    expect(refusal).toMatchObject({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'رمز ترحيل الرصيد الافتتاحي متوقف لهذا الكيان',
    })
    const unchanged = await ownerPool().query<{ batch_status: string; plan_status: string }>(
      `SELECT b.status AS batch_status, p.status AS plan_status
         FROM opening_balance_batch b JOIN opening_balance_plan p ON p.batch_id = b.id
        WHERE b.id = $1`,
      [scenario.batchId],
    )
    expect(unchanged.rows).toEqual([{ batch_status: 'reconciled', plan_status: 'verified' }])
  } finally {
    await scenario.cleanup()
  }
})
