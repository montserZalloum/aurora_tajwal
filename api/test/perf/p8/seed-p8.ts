import { seedFieldVisibility, seedRoles } from '../../../db/seed/access-control.js'
import { userAccountId } from '../../../db/seed/p1/keys.js'
import { seedSemanticFields } from '../../../db/seed/p8/semantic-fields.js'
import { seedReportTemplates } from '../../../db/seed/p8/templates.js'
import { fixtureId, seedReasonCode } from '../../fixtures/p0/index.js'
import { seedLookupsFixture, seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedLeaveTypesFixture, seedAccountingPeriodFixture, seedPayrollRuleLayer, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P8-T17 — the synthetic datasets behind `api/test/perf/p8/*.perf.ts` (gate.md §4).
 *
 * These builders write only SOURCE rows a report reads (the subject). The report run,
 * its totals and exports are always produced by the real reporting services under test.
 * Every row is synthetic; the prefix names it (`P8…`) and no customer name appears.
 * `ensurePerfCatalog` seeds the semantic metadata idempotently, because the perf suite
 * shares one database across files (test/perf-setup.ts) and never truncates between them.
 */

export type PayslipCohort = {
  org: OrgFixture
  payrollRunId: string
  personIds: string[]
  contractIds: string[]
  payslipIds: string[]
  period: string
}

export type LedgerCohort = {
  org: OrgFixture
  personIds: string[]
  entries: number
}

export type AuditCohort = {
  org: OrgFixture
  personId: string
  events: number
}

export type OpeningCohort = {
  org: OrgFixture
  batchId: string
  planCount: number
}

async function insertPersons(prefix: string, headcount: number): Promise<{ personIds: string[]; contractIds: string[] }> {
  const personIds = Array.from({ length: headcount }, (_, index) => fixtureId(`${prefix}PSN`, index + 1))
  const contractIds = Array.from({ length: headcount }, (_, index) => fixtureId(`${prefix}ECT`, index + 1))
  const jobNumbers = Array.from({ length: headcount }, (_, index) => String(770_000 + index))
  const names = Array.from({ length: headcount }, (_, index) => `موظف بيانات الأداء ${index + 1}`)
  await ownerPool().query(
    `INSERT INTO person (id, legal_entity_id, master_job_number, name_ar, name_en, hire_date, status, created_by)
     SELECT p.id, default_legal_entity_id(), p.job_no, p.name_ar, 'Perf synthetic subject', DATE '2024-01-01', 'active', 'p8-perf'
       FROM unnest($1::text[], $2::text[], $3::text[]) AS p(id, job_no, name_ar)`,
    [personIds, jobNumbers, names],
  )
  return { personIds, contractIds }
}

async function insertContracts(org: OrgFixture, jobTitleId: string, personIds: string[], contractIds: string[]): Promise<void> {
  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, attendance_type,
        effective_from, pay_rate_kind, pay_rate, is_primary, status, created_by)
     SELECT c.id, default_legal_entity_id(), c.person_id, $3, $4, $5,
            'شهري', DATE '2024-01-01', 'monthly', '600.0000', true, 'active', 'p8-perf'
       FROM unnest($1::text[], $2::text[]) AS c(id, person_id)`,
    [contractIds, personIds, org.siteId, org.openDepartmentId, jobTitleId],
  )
}

/** Roles, field visibility, semantic fields and fixed templates — idempotent on a shared DB. */
export async function ensurePerfCatalog(): Promise<void> {
  await seedRoles()
  await seedFieldVisibility()
  await seedSemanticFields()
  const owner = userAccountId('U-152')
  const { rows } = await ownerPool().query('SELECT 1 FROM user_account WHERE id = $1', [owner])
  if (rows.length === 0) {
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'p8-perf-owner', 'P8 Perf Owner', 'active', 'p8-perf')`,
      [owner],
    )
  }
  await seedReportTemplates()
}

export async function ensurePerfActor(prefix: string): Promise<string> {
  const id = fixtureId(`${prefix}ACT`, 1)
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $2, $2, 'active', 'p8-perf')
     ON CONFLICT (id) DO NOTHING`,
    [id, `${prefix.toLowerCase()}-perf-actor`],
  )
  return id
}

/** `headcount` persons, contracts and current payslips of one period under one completed run. */
export async function seedPayslipCohort(options: {
  headcount: number
  period: string
  prefix: string
}): Promise<PayslipCohort> {
  const { headcount, period, prefix } = options
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture()
  await seedPayrollRuleLayer()
  const periodRow = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: period })
  const run = await seedPayrollRunFixture({ accountingPeriodId: periodRow.id, versionKind: 'payment' })
  const { personIds, contractIds } = await insertPersons(prefix, headcount)
  await insertContracts(org, lookups.jobTitleIds[0]!, personIds, contractIds)

  const payslipIds = Array.from({ length: headcount }, (_, index) => fixtureId(`${prefix}SLP`, index + 1))
  const net = Array.from({ length: headcount }, (_, index) => (1000 + (index % 500)).toFixed(4))
  const zeros = Array.from({ length: headcount }, () => '0.0000')
  await ownerPool().query(
    `INSERT INTO payslip
       (id, payroll_run_id, person_id, employment_contract_id, is_person_primary, gross, deductions, net, status, period_ref)
     SELECT s.id, $4, s.person_id, s.contract_id, true, s.net::numeric, s.zero::numeric,
            s.net::numeric, 'computed', $5
       FROM unnest($1::text[], $2::text[], $3::text[], $6::text[], $7::text[])
              AS s(id, person_id, contract_id, net, zero)`,
    [payslipIds, personIds, contractIds, run.id, period, net, zeros],
  )
  return { org, payrollRunId: run.id, personIds, contractIds, payslipIds, period }
}

/** A three-year exceptions ledger over `count` applied/reversal entries (gate §4: RP-3). */
export async function seedLedgerCohort(prefix: string, count: number): Promise<LedgerCohort> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture()
  const actor = await ensurePerfActor(prefix)
  const personCount = Math.min(220, Math.max(20, Math.floor(count / 14)))
  const { personIds, contractIds } = await insertPersons(prefix, personCount)
  await insertContracts(org, lookups.jobTitleIds[0]!, personIds, contractIds)
  const plainReason = await seedReasonCode({ domain: 'migration', code: 'MIG-PERSONAL-RATE' })
  const unexplainedReason = await seedReasonCode({ domain: 'migration', code: 'MIG-UNEXPLAINED' })

  const overrideIds = Array.from({ length: count }, (_, index) => fixtureId(`${prefix}OVR`, index + 1))
  const entryIds = Array.from({ length: count }, (_, index) => fixtureId(`${prefix}LED`, index + 1))
  const subjects: string[] = []
  const ats: string[] = []
  const reasonIds: string[] = []
  const start = Date.UTC(2023, 8, 1)
  const step = Math.floor((Date.UTC(2026, 8, 1) - start) / count)
  for (let index = 0; index < count; index += 1) {
    subjects.push(JSON.stringify({ person_id: personIds[index % personIds.length]!, domain: 'migration' }))
    ats.push(new Date(start + index * step).toISOString())
    reasonIds.push(index % 9 === 0 ? unexplainedReason : plainReason)
  }
  await ownerPool().query(
    `INSERT INTO "override"
       (id, legal_entity_id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, status, proposed_by)
     SELECT o.id, default_legal_entity_id(), o.subject_ref::jsonb, '{"value":"1000.0000"}', '{"value":"900.0000"}',
            '-100.0000', o.reason_code_id, NULL, 'proposed', $4
       FROM unnest($1::text[], $2::text[], $3::text[]) AS o(id, subject_ref, reason_code_id)`,
    [overrideIds, subjects, reasonIds, actor],
  )
  const kinds = overrideIds.map((_, index) => (index % 2 === 0 ? 'applied' : 'reversal'))
  await ownerPool().query(
    `INSERT INTO exception_ledger_entry
       (id, override_id, kind, at, actor_id, subject_ref, computed_value, applied_value, delta, reason_code_id, legal_entity_id)
     SELECT e.id, e.override_id, e.kind, e.at::timestamptz, $5, e.subject_ref::jsonb,
            '{"value":"1000.0000"}'::jsonb, '{"value":"900.0000"}'::jsonb, '-100.0000', e.reason_code_id,
            default_legal_entity_id()
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $6::text[], $7::text[])
              AS e(id, override_id, kind, at, subject_ref, reason_code_id)`,
    [entryIds, overrideIds, kinds, ats, actor, subjects, reasonIds],
  )
  return { org, personIds, entries: count }
}

/** A three-year audit timeline for one person (gate §4: audit timeline, cold partitions). */
export async function seedAuditCohort(prefix: string, count: number): Promise<AuditCohort> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture()
  const { personIds, contractIds } = await insertPersons(prefix, 1)
  await insertContracts(org, lookups.jobTitleIds[0]!, personIds, contractIds)
  const actor = await ensurePerfActor(prefix)
  const personId = personIds[0]!
  const ids = Array.from({ length: count }, (_, index) => fixtureId(`${prefix}AUD`, index + 1))
  const ats: string[] = []
  const actions: string[] = []
  const start = Date.UTC(2023, 8, 1)
  const step = Math.floor((Date.UTC(2026, 8, 1) - start) / count)
  const vocabulary = ['create', 'update', 'read', 'approve', 'apply']
  for (let index = 0; index < count; index += 1) {
    ats.push(new Date(start + index * step).toISOString())
    actions.push(vocabulary[index % vocabulary.length]!)
  }
  await ownerPool().query(
    `INSERT INTO audit_event (id, at, actor_id, actor_role, realm, entity_type, entity_id, action, before, after, legal_entity_id)
     SELECT a.id, a.at::timestamptz, $6, 'fixture', 'staff', 'person', $7, a.action,
            a.before::jsonb, a.after::jsonb, default_legal_entity_id()
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS a(id, at, action, before, after)`,
    [ids, ats, actions, ats.map(() => JSON.stringify({ status: 'active' })), ats.map(() => JSON.stringify({ status: 'active', note: 'synthetic' })), actor, personId],
  )
  return { org, personId, events: count }
}

/** A batch with `personCount` persons and every plan kind (gate §4: reconcile, 650-person batch). */
export async function seedOpeningCohort(prefix: string, personCount: number): Promise<OpeningCohort> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture()
  const actor = await ensurePerfActor(prefix)
  const { personIds, contractIds } = await insertPersons(prefix, personCount)
  await insertContracts(org, lookups.jobTitleIds[0]!, personIds, contractIds)
  const leaveTypes = await seedLeaveTypesFixture()
  const holdReason = await seedReasonCode({ domain: 'payroll', code: 'P8-PERF-HOLD' })

  const batchId = fixtureId(`${prefix}BAT`, 1)
  await ownerPool().query(
    `INSERT INTO opening_balance_batch (id, legal_entity_id, as_of_date, label_ar, status, opened_by, control_source)
     VALUES ($1, default_legal_entity_id(), DATE '2026-09-01', 'دفعة أداء اصطناعية', 'entering', $2, 'internal')`,
    [batchId, actor],
  )

  const planIds = (kind: string): string[] =>
    personIds.map((_, index) => fixtureId(`${prefix}${kind.slice(0, 3).toUpperCase()}`, index + 1))

  const insertSimple = async (kind: string, columns: string, select: string, extra: unknown[] = []): Promise<void> => {
    await ownerPool().query(
      `INSERT INTO opening_balance_plan (id, batch_id, person_id, employment_contract_id, kind, ${columns}, source_ref, entered_by)
       SELECT p.id, $1, p.person_id, p.contract_id, $2, ${select}, 'P8-PERF-SYNTHETIC', $3
         FROM unnest($4::text[], $5::text[], $6::text[]) AS p(id, person_id, contract_id)`,
      [batchId, kind, actor, planIds(kind), personIds, contractIds, ...extra],
    )
  }

  // advance_plan needs an ordinal for a per-row voucher_no.
  await ownerPool().query(
    `INSERT INTO opening_balance_plan
       (id, batch_id, person_id, employment_contract_id, kind, amount, voucher_no, disbursed_channel,
        installments_total, installments_posted, source_ref, entered_by)
     SELECT p.id, $1, p.person_id, p.contract_id, 'advance_plan', '2500.0000',
            'P8V' || p.ord::text, 'bank', 3, 1, 'P8-PERF-SYNTHETIC', $2
       FROM unnest($3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS p(id, person_id, contract_id, ord)`,
    [batchId, actor, planIds('advance_plan'), personIds, contractIds],
  )
  await insertSimple('withheld_unvouchered', 'amount', `'6470.00'`)
  await insertSimple('suspense', 'amount, hold_reason_code_id', `'568.33', $7::text`, [holdReason])
  await insertSimple('leave_balance', 'days, leave_type_id, contract_year_anchor', `'12.50', $7::text, DATE '2026-01-01'`, [leaveTypes.ANNUAL])
  await insertSimple('hire_date', 'hire_date', `DATE '2024-01-01'`)
  await insertSimple('in_flight_transfer',
    'transfer_from_ref, transfer_to_ref, transfer_kind, transfer_seconds',
    `jsonb_build_object('department_id', $7::text, 'period', '2026-09'), jsonb_build_object('department_id', $7::text, 'period', '2026-10'), 'نقل_department_hours', 3600`,
    [org.openDepartmentId])
  await insertSimple('open_review_item', 'review_kind, review_subject_ref',
    `'advance_recovery', jsonb_build_object('person_id', p.person_id, 'period', '2026-09')`)
  await ownerPool().query(
    `INSERT INTO opening_balance_plan
       (id, batch_id, person_id, employment_contract_id, kind, amount, ss_enrolled, ss_number, source_ref, entered_by)
     SELECT p.id, $1, p.person_id, p.contract_id, 'ss_registered_wage',
            (1000 + (p.ord - 1) % 400)::numeric(18,4), true, 'SS' || lpad(p.ord::text, 6, '0'),
            'P8-PERF-SYNTHETIC', $2
       FROM unnest($3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS p(id, person_id, contract_id, ord)`,
    [batchId, actor, planIds('ss_registered_wage'), personIds, contractIds],
  )

  const controlKeys: Array<{ key: string; label: string; unit: 'money' | 'days' | 'count'; value: string }> = [
    { key: 'advances_total', label: 'إجمالي السلف', unit: 'money', value: '1625000.0000' },
    { key: 'advances_outstanding_total', label: 'المتبقي من السلف', unit: 'money', value: '1083333.3334' },
    { key: 'advances_withheld_total', label: 'المحتجز من السلف', unit: 'money', value: '541666.6666' },
    { key: 'withheld_unvouchered_total', label: 'المحتجز غير المسند', unit: 'money', value: '4205500.00' },
    { key: 'suspense_held_total', label: 'أمانات الموقوفين', unit: 'money', value: '369414.50' },
    { key: 'ss_registered_wage_total', label: 'الأجر المسجل', unit: 'money', value: '1250000.0000' },
    { key: 'hire_date_verified_count', label: 'تواريخ التعيين الموثقة', unit: 'count', value: String(personCount) },
    { key: 'persons_in_batch_count', label: 'عدد الموظفين في الدفعة', unit: 'count', value: String(personCount) },
    { key: 'in_flight_transfer_count', label: 'بنود نقل قيد الحركة', unit: 'count', value: String(personCount) },
    { key: 'open_review_item_count', label: 'بنود مراجعة مفتوحة', unit: 'count', value: String(personCount) },
  ]
  const controlIds = controlKeys.map((_, index) => fixtureId(`${prefix}CTL`, index + 1))
  await ownerPool().query(
    `INSERT INTO migration_control_total
       (id, batch_id, legal_entity_id, key, label_ar, unit, control_value, supplied_by, source_document_key)
     SELECT c.id, $1, default_legal_entity_id(), c.key, c.label, c.unit, c.value::numeric, 'P8 synthetic control', 'P8-SYNTHETIC-CONTROL'
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS c(id, key, label, unit, value)`,
    [batchId, controlIds, controlKeys.map((entry) => entry.key), controlKeys.map((entry) => entry.label), controlKeys.map((entry) => entry.unit), controlKeys.map((entry) => entry.value)],
  )
  return { org, batchId, planCount: personCount * 8 }
}
