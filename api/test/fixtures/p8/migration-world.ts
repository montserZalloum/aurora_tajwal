/**
 * SYNTHETIC Phase 8 migration world.
 *
 * Gate/source: docs/phases/phase-8-reporting-migration/spec.md §6 and gate.md §2
 * reconciliation row; P8-RULINGS.md R-6, R-7, R-9, R-15, A-15, A-16.
 * Golden values 568.33 and 6,470.0000: analysis/verification-analysis.md:327,333
 * (corpus values restated as synthetic inputs per R-15). Every other amount below is
 * an explicitly synthetic regression value; this fixture contains no client data.
 * Owed by: P8-T05 / P8-T06 / P8-T12.
 */
import { EMPLOYEES } from '@tajwal/seed-data'
import type { OpeningBalancePlanCreate, SupplyControlTotalsRequest } from '@tajwal/contracts'
import { seedRuleTemplates } from '../../../db/seed/templates.js'
import { seedSystemRuleSet } from '../../../db/seed/system-rule-set.js'
import { reasonCodeId } from '../../../db/seed/p1/keys.js'
import { leaveTypeId } from '../../../db/seed/p5/keys.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
  type ContractFixture,
  type PersonFixture,
} from '../p1/index.js'
import { seedLeaveTypesFixture } from '../p5/index.js'
import { seedReasonCode } from '../p0/index.js'
import { seedReportingCatalog } from './reporting-world.js'
import { ownerPool } from '../../setup.js'

export const MIGRATION_AS_OF = '2026-09-01'
export const MIGRATION_PERIOD = '2026-09'
export const MIGRATION_BATCH_LABEL = 'بيانات ترحيل اصطناعية للاختبار — 60 خطة'

export type MigrationSubject = {
  person: PersonFixture
  contract: ContractFixture
  jobNumber: string
  nameAr: string
  hireDate: string
}

export type StandingOverrideRegisterRow = {
  person_id: string
  employment_contract_id: string
  job_number: string
  kind: 'personal_rate' | 'ss_pot' | 'hold' | 'exempt' | 'inflight' | 'unexplained'
  reason_code_id: string
  computed_value: string
  applied_value: string
  money_effect: string | null
  source_ref: string
  note: string | null
  subject_ref: {
    person_id: string
    employment_contract_id: string
    migration: { kind: StandingOverrideRegisterRow['kind'] }
  }
  rule_kind?: 'rest_day_multiplier' | 'ph_multiplier' | 'ot_rule' | 'holiday_allowance'
  parameters?: Record<string, string | boolean>
  follow_up?: 'identity.contract.amend'
}

export type MigrationWorld = {
  subjects: MigrationSubject[]
  batchPlanSubjects: MigrationSubject[]
  planInputs: OpeningBalancePlanCreate[]
  controlTotals: SupplyControlTotalsRequest
  expectedControlValues: Record<string, string>
  reasonCodeIds: Record<string, string>
  leaveTypeIds: Record<string, string>
  overrideRegister: StandingOverrideRegisterRow[]
  eosSubjects: { nonEnrolled: MigrationSubject; enrolled: MigrationSubject }
}

const SOURCE = 'SYNTHETIC · verification-scripts/05/p8-wave-zero'

function planSource(cell: string): string {
  return `${SOURCE}/${cell}`
}

function subjectAt(subjects: readonly MigrationSubject[], index: number): MigrationSubject {
  const subject = subjects[index]
  if (!subject) throw new Error(`migration fixture needs seeded-data subject ${index}`)
  return subject
}

function provenance(subject: MigrationSubject, source: string) {
  return {
    person_id: subject.person.id,
    employment_contract_id: subject.contract.id,
    source_ref: planSource(source),
    note: 'Synthetic Phase 8 regression fixture; not customer data.',
  }
}

function paddedPlanAmount(n: number): string {
  return `${n}.0000`
}

function migrationHireDate(subject: MigrationSubject): string {
  const [year, month, day] = subject.hireDate.split('-')
  if (!year || !month || !day) throw new Error(`synthetic seeded hire date is invalid: ${subject.hireDate}`)
  return `${String(Number(year) - 1).padStart(4, '0')}-${month}-${day}`
}

function makeBatchPlans(
  subjects: readonly MigrationSubject[],
  annualLeaveTypeId: string,
  holdReasonCodeId: string,
): OpeningBalancePlanCreate[] {
  const plans: OpeningBalancePlanCreate[] = []

  // A-15/R-9: exactly one hire_date evidence plan for each of the 24 people in this batch.
  for (const [index, subject] of subjects.slice(0, 24).entries()) {
    plans.push({
      ...provenance(subject, `hire-date/${subject.jobNumber}!D${index + 2}`),
      kind: 'hire_date',
      hire_date: migrationHireDate(subject),
    })
  }

  // Twelve advances. The first is BR-12's 1-of-3 1,000.0000 example; the other eleven
  // have two scheduled installments. Explicit rows make the control fixture independent
  // of the service's installment splitter, which has a separate gate assertion.
  for (let index = 0; index < 12; index += 1) {
    const subject = subjectAt(subjects, index)
    const isBr12 = index === 0
    const amount = isBr12 ? '1000.0000' : '200.0000'
    const allPosted = index === 1
    const installmentCount = isBr12 ? 3 : 2
    plans.push({
      ...provenance(subject, `advance/${subject.jobNumber}!F${index + 2}`),
      kind: 'advance_plan',
      amount,
      voucher_no: `SYN-MIG-${subject.jobNumber}`,
      voucher_date: '2026-08-01',
      disbursed_channel: 'bank',
      installments_total: installmentCount,
      installments_posted: isBr12 ? 1 : allPosted ? 2 : 0,
      installments: isBr12
        ? [
            { sequence: 1, due_period: '2026-08', amount: '333.3333', state: 'posted_before_cutover', posted_reference: 'SYNTHETIC/PAYROLL/2026-08' },
            { sequence: 2, due_period: '2026-09', amount: '333.3333', state: 'scheduled' },
            { sequence: 3, due_period: '2026-10', amount: '333.3334', state: 'scheduled' },
          ]
        : allPosted
          ? [
              { sequence: 1, due_period: '2026-07', amount: '100.0000', state: 'posted_before_cutover', posted_reference: 'SYNTHETIC/PAYROLL/2026-07' },
              { sequence: 2, due_period: '2026-08', amount: '100.0000', state: 'posted_before_cutover', posted_reference: 'SYNTHETIC/PAYROLL/2026-08' },
            ]
          : [
            { sequence: 1, due_period: '2026-09', amount: '100.0000', state: 'scheduled' },
            { sequence: 2, due_period: '2026-10', amount: '100.0000', state: 'scheduled' },
          ],
    })
  }

  // 6 unvouchered rows. The 6,470.00 row is the two-decimal synthetic shutdown value.
  for (let index = 0; index < 6; index += 1) {
    const subject = subjectAt(subjects, index + 12)
    plans.push({
      ...provenance(subject, `withheld-unvouchered/${subject.jobNumber}!M${index + 2}`),
      kind: 'withheld_unvouchered',
      amount: index === 0 ? '6470.00' : '100.00',
    })
  }

  // 6 held suspense rows; the canonical R-15 value is kept at two decimal places.
  for (let index = 0; index < 6; index += 1) {
    // The 568.33 held suspense shares the BR-12 person so E-6 reads both migrated balances.
    const subject = subjectAt(subjects, index === 0 ? 0 : index + 18)
    plans.push({
      ...provenance(subject, `held-suspense/${subject.jobNumber}!G${index + 2}`),
      kind: 'suspense',
      amount: index === 0 ? '568.33' : '50.00',
      hold_reason_code_id: holdReasonCodeId,
      held_since: '2026-08-01',
    })
  }

  // Six annual leave balances, all anchored to each person's contract year.
  for (let index = 0; index < 6; index += 1) {
    const subject = subjectAt(subjects, index)
    plans.push({
      ...provenance(subject, `annual-leave/${subject.jobNumber}!J${index + 2}`),
      kind: 'leave_balance',
      days: paddedPlanAmount(index + 1).replace('.0000', '.00'),
      leave_type_id: annualLeaveTypeId,
      contract_year_anchor: '2026-01-01',
    })
  }

  // Two synthetic registered wages, two transfers and two review items complete the 60.
  for (const [index, subjectIndex] of [6, 7].entries()) {
    const subject = subjectAt(subjects, subjectIndex)
    plans.push({
      ...provenance(subject, `ss-wage/${subject.jobNumber}!H${index + 2}`),
      kind: 'ss_registered_wage',
      amount: index === 0 ? '300.0000' : '350.0000',
      ss_enrolled: true,
      ss_number: `SYN-SS-${subject.jobNumber}`,
      ss_enrolled_from: '2022-01-01',
    })
  }

  const hoursTransferSubject = subjectAt(subjects, 8)
  const monthlyTransferSubject = subjectAt(subjects, 9)
  const hoursDepartmentId = hoursTransferSubject.contract.departmentId
  const monthlyDepartmentId = monthlyTransferSubject.contract.departmentId
  if (!hoursDepartmentId || !monthlyDepartmentId) throw new Error('synthetic in-flight transfer requires a department')
  plans.push({
    ...provenance(hoursTransferSubject, `in-flight-hours/${hoursTransferSubject.jobNumber}!K2`),
    kind: 'in_flight_transfer',
    transfer_kind: 'نقل_department_hours',
    transfer_from_ref: { department_id: hoursDepartmentId, period: '2026-09' },
    transfer_to_ref: { department_id: hoursDepartmentId, period: '2026-10' },
    transfer_seconds: 3600,
  })
  plans.push({
    ...provenance(monthlyTransferSubject, `in-flight-monthly/${monthlyTransferSubject.jobNumber}!K3`),
    kind: 'in_flight_transfer',
    transfer_kind: 'على_راتبه_cycle_to_monthly',
    transfer_from_ref: { department_id: monthlyDepartmentId, period: '2026-09' },
    transfer_to_ref: { department_id: monthlyDepartmentId, period: '2026-10' },
    amount: '75.0000',
  })

  for (const [index, subjectIndex] of [10, 11].entries()) {
    const subject = subjectAt(subjects, subjectIndex)
    plans.push({
      ...provenance(subject, `open-review/${subject.jobNumber}!N${index + 2}`),
      kind: 'open_review_item',
      review_kind: 'negative_net',
      review_subject_ref: { person_id: subject.person.id, period: MIGRATION_PERIOD },
    })
  }

  if (plans.length !== 60) throw new Error(`synthetic migration batch has ${plans.length} plans, expected 60`)
  return plans
}

/**
 * Hand-checked against the literal plan rows above (never derived from fixture rows):
 * advances = 1,000 + 11×200; outstanding = (1,000−333.3333) + 10×200 + 0;
 * withheld advances = 333.3333 + 200; unvouchered = 6,470 + 5×100;
 * suspense = 568.33 + 5×50; leave = 1+2+3+4+5+6; SS wage = 300+350.
 * Counts are 24 hires / 24 people, 2 transfers and 2 review items.
 */
function handCheckedControlValues(): Record<string, string> {
  return {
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
}

function makeControlTotals(values: Record<string, string>): SupplyControlTotalsRequest {
  const labels: Record<string, string> = {
    advances_total: 'إجمالي السلف الافتتاحية (اصطناعي)',
    advances_outstanding_total: 'رصيد السلف المتبقي (اصطناعي)',
    advances_withheld_total: 'الأقساط المرحّلة قبل القطع (اصطناعي)',
    withheld_unvouchered_total: 'سلم لم توزع (اصطناعي)',
    suspense_held_total: 'الأمانات الموقوفة (اصطناعي)',
    [`leave_liability_days:${leaveTypeId('ANNUAL')}`]: 'أيام الإجازة السنوية (اصطناعي)',
    ss_registered_wage_total: 'أجر الضمان المسجّل (اصطناعي)',
    hire_date_verified_count: 'تواريخ التعيين المثبتة (اصطناعي)',
    persons_in_batch_count: 'الأشخاص في الدفعة (اصطناعي)',
    in_flight_transfer_count: 'التحويلات قيد الحركة (اصطناعي)',
    open_review_item_count: 'بنود المراجعة المفتوحة (اصطناعي)',
  }
  return Object.entries(values).map(([key, control_value]) => ({
    key,
    label_ar: labels[key] ?? key,
    unit: key.startsWith('leave_liability_days:') ? 'days' : key.endsWith('_count') ? 'count' : 'money',
    control_value,
    supplied_by: 'Synthetic Phase 8 regression fixture',
    source_document_key: `synthetic/p8/control-totals/${key}.xlsx`,
  }))
}

function makeOverrideRegister(
  subjects: readonly MigrationSubject[],
  reasonCodeIds: Record<string, string>,
): StandingOverrideRegisterRow[] {
  const rows: StandingOverrideRegisterRow[] = []
  const sourcePath: Record<string, string> = {
    'MIG-PERSONAL-RATE': 'verification-scripts/07/personal-rates',
    'MIG-SS-POT': 'verification-scripts/07/manual-ss-pots',
    'MIG-HOLD': 'verification-scripts/05/held-statuses',
    'MIG-EXEMPT': 'verification-scripts/07/exempt-lists',
    'MIG-INFLIGHT': 'verification-scripts/05/in-flight',
    'MIG-UNEXPLAINED': 'verification-scripts/05/unexplained-anchors',
  }
  const kindByCode: Record<string, StandingOverrideRegisterRow['kind']> = {
    'MIG-PERSONAL-RATE': 'personal_rate', 'MIG-SS-POT': 'ss_pot', 'MIG-HOLD': 'hold',
    'MIG-EXEMPT': 'exempt', 'MIG-INFLIGHT': 'inflight', 'MIG-UNEXPLAINED': 'unexplained',
  }
  const pushRow = (
    subjectIndex: number,
    number: number,
    reasonCode: keyof typeof sourcePath,
    detail: { rule_kind?: StandingOverrideRegisterRow['rule_kind']; parameters?: Record<string, string | boolean>; follow_up?: 'identity.contract.amend'; unexplained?: boolean; manualPot?: boolean } = {},
  ) => {
    const subject = subjectAt(subjects, subjectIndex)
    const rule = detail.rule_kind === undefined ? {} : { rule_kind: detail.rule_kind, parameters: detail.parameters ?? {} }
    const sourcePathForRow = detail.manualPot
      ? 'verification-scripts/05/manual-pots'
      : detail.unexplained
        ? 'verification-scripts/05/unexplained-anchors'
        : sourcePath[reasonCode]
    const suffix = `SYNTHETIC/${sourcePathForRow}/${subject.jobNumber}!${String.fromCharCode(65 + (number % 20))}${number + 2}`
    rows.push({
      person_id: subject.person.id,
      employment_contract_id: subject.contract.id,
      job_number: subject.jobNumber,
      kind: kindByCode[detail.unexplained ? 'MIG-UNEXPLAINED' : reasonCode]!,
      reason_code_id: reasonCodeIds[detail.unexplained ? 'MIG-UNEXPLAINED' : reasonCode] ?? '',
      computed_value: number % 2 === 0 ? '40.0000' : '1.2500',
      applied_value: number % 2 === 0 ? '45.0000' : '1.5000',
      money_effect: detail.unexplained ? null : '5.0000',
      source_ref: suffix,
      note: detail.unexplained ? null : 'Synthetic standing decision copied from a documented pattern.',
      subject_ref: {
        person_id: subject.person.id,
        employment_contract_id: subject.contract.id,
        migration: { kind: kindByCode[detail.unexplained ? 'MIG-UNEXPLAINED' : reasonCode]! },
      },
      ...rule,
      ...(detail.follow_up === undefined ? {} : { follow_up: detail.follow_up }),
    })
  }

  const ruleKinds: StandingOverrideRegisterRow['rule_kind'][] = [
    'rest_day_multiplier',
    'ph_multiplier',
    'ot_rule',
    'holiday_allowance',
  ]
  for (let index = 0; index < 12; index += 1) {
    if (index === 11) {
      // A personal base pay rate is a contract amendment follow-up, not a rule.
      pushRow(index, rows.length, 'MIG-PERSONAL-RATE', { follow_up: 'identity.contract.amend' })
      continue
    }
    const ruleKind = ruleKinds[index % ruleKinds.length]
    if (!ruleKind) throw new Error(`missing synthetic rule kind at index ${index}`)
    pushRow(index, rows.length, 'MIG-PERSONAL-RATE', {
      rule_kind: ruleKind,
      parameters: ruleKind === 'ot_rule'
        ? { variant: 'multiplier', multiplier: '1.5000' }
        : ruleKind === 'holiday_allowance'
          ? { bonus_multiplier: '1.5000' }
          : { multiplier: ruleKind === 'ph_multiplier' ? '1.2500' : '1.5000' },
    })
  }
  for (let index = 0; index < 6; index += 1) pushRow(12 + index, rows.length, 'MIG-SS-POT')
  for (let index = 0; index < 5; index += 1) pushRow(18 + index, rows.length, 'MIG-HOLD')
  for (let index = 0; index < 5; index += 1) pushRow(23 + index, rows.length, 'MIG-EXEMPT')
  for (let index = 0; index < 6; index += 1) pushRow(28 + index, rows.length, 'MIG-INFLIGHT')
  // R-15: four unexplained anchors contradict source data; two are manual-pot entries.
  for (let index = 0; index < 4; index += 1) pushRow(34 + index, rows.length, 'MIG-SS-POT', { unexplained: true })
  for (let index = 0; index < 2; index += 1) pushRow(38 + index, rows.length, 'MIG-SS-POT', { unexplained: true, manualPot: true })

  if (rows.length !== 40) throw new Error(`synthetic standing-override register has ${rows.length} rows, expected 40`)
  if (rows.filter((row) => row.kind === 'unexplained').length !== 6) {
    throw new Error('synthetic standing-override register must carry exactly 6 MIG-UNEXPLAINED rows')
  }
  return rows
}

/** Supplies the active system ruleset that R-16 forks for person-scoped rate drafts. */
async function seedOverrideMigrationRuleSet(): Promise<void> {
  const { rows: activeRows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set
      WHERE legal_entity_id = default_legal_entity_id()
        AND kind = 'system' AND status = 'active'`,
  )
  if (activeRows.length > 0) return
  await seedRuleTemplates()
  await seedSystemRuleSet()
}

/** Seeds synthetic people, reference rows, and the rule set the migration gate forks (R-16). */
export async function seedMigrationWorld(options: { omitOpeningPostReasonCode?: boolean } = {}): Promise<MigrationWorld> {
  const org = await seedOrgFixture({ n: 821 })
  await seedReportingCatalog()
  const lookups = await seedLookupsFixture({ n: 821, commercialContractId: org.commercialContractId })
  const leaveTypeIds = await seedLeaveTypesFixture()
  const codes = [
    'MIG-HOLD',
    'MIG-PERSONAL-RATE',
    'MIG-SS-POT',
    'MIG-EXEMPT',
    'MIG-INFLIGHT',
    'MIG-UNEXPLAINED',
    'MIG-CONTROL-EXPLAINED',
    'MIG-OPENING-POST',
  ]
  const reasonCodeIds = Object.fromEntries(await Promise.all(
    codes.map(async (code) => [
      code,
      options.omitOpeningPostReasonCode && code === 'MIG-OPENING-POST'
        ? reasonCodeId(code)
        : await seedReasonCode({ domain: 'migration', code }),
    ] as const),
  )) as Record<string, string>

  await seedOverrideMigrationRuleSet()

  const subjects: MigrationSubject[] = []
  const seededEmployees = EMPLOYEES.slice(0, 40)
  for (const [index, employee] of seededEmployees.entries()) {
    const n = 8200 + index
    const person = await seedPersonFixture({
      n,
      nameAr: employee.name,
      masterJobNumber: employee.jobNo,
      nationalId: null,
      hireDate: employee.hireDate,
      ssEnrolled: employee.ssEnrolled,
      ssRegisteredWage: employee.ssEnrolled ? '480.0000' : null,
    })
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[0],
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '480.0000',
      effectiveFrom: '2010-01-01',
      isPrimary: true,
      status: 'active',
    })
    subjects.push({ person, contract, jobNumber: employee.jobNo, nameAr: employee.name, hireDate: employee.hireDate })
  }

  // R-4's paper figure uses two synthetic variants of the same active monthly contract:
  // one not enrolled, and one enrolled on 2022-01-01. They are separate people because
  // the fixture must never change a person's history between two accrual calls.
  const eosSubjects = {} as MigrationWorld['eosSubjects']
  for (const [index, variant] of [
    { key: 'nonEnrolled' as const, enrolled: false },
    { key: 'enrolled' as const, enrolled: true },
  ].entries()) {
    const n = 8290 + index
    const person = await seedPersonFixture({
      n,
      nameAr: variant.enrolled ? 'عامل نهاية الخدمة مشترك اصطناعي' : 'عامل نهاية الخدمة غير مشترك اصطناعي',
      masterJobNumber: `SYN-EOS-${String(index + 1).padStart(3, '0')}`,
      nationalId: null,
      hireDate: '2019-03-01',
      ssEnrolled: variant.enrolled,
      ssRegisteredWage: variant.enrolled ? '480.0000' : null,
    })
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      jobTitleId: lookups.jobTitleIds[0],
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '480.0000',
      effectiveFrom: '2019-03-01',
      isPrimary: true,
      status: 'active',
    })
    if (variant.enrolled) {
      await ownerPool().query('UPDATE person SET ss_enrolled_from = DATE \'2022-01-01\' WHERE id = $1', [person.id])
    }
    eosSubjects[variant.key] = { person, contract, jobNumber: `SYN-EOS-${String(index + 1).padStart(3, '0')}`, nameAr: person.nameAr, hireDate: '2019-03-01' }
  }

  const batchPlanSubjects = subjects.slice(0, 24)
  const planInputs = makeBatchPlans(batchPlanSubjects, leaveTypeIds.ANNUAL ?? '', reasonCodeIds['MIG-HOLD'] ?? '')
  const expectedControlValues = handCheckedControlValues()
  const controlTotals = makeControlTotals(expectedControlValues)
  const overrideRegister = makeOverrideRegister(subjects, reasonCodeIds)

  return { subjects, batchPlanSubjects, planInputs, controlTotals, expectedControlValues, reasonCodeIds, leaveTypeIds, overrideRegister, eosSubjects }
}
