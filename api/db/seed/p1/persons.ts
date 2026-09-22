import {
  BANKS,
  EMPLOYEES,
  EXCHANGE_HOUSES,
  JOB_TITLES,
  SITES,
  TAGS,
  type Contract,
  type Employee,
} from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { NATIONALITY_CODES } from './lookups.js'
import { departmentCode } from './org.js'
import {
  SEED_ACTOR,
  bankId,
  contractTypeId,
  decimal,
  departmentId,
  disbursementProfileId,
  employmentContractId,
  exchangeHouseId,
  gradeId,
  jobTitleId,
  nationalityId,
  personId,
  personIdentifierId,
  siteId,
  tagId,
  tagMembershipId,
} from './keys.js'

/**
 * Step 4 of the phase-1 seed: the 240 synthetic persons with their identifier chains,
 * their contracts, their disbursement profiles and their tag memberships (spec §6,
 * migrations 0103–0104).
 *
 * **The blank national ids stay blank.** `EMPLOYEES` draws one for 72 % of the 240 and
 * leaves the rest empty — 58 men on today's seed — and this seed writes NULL for every
 * one of them rather than inventing an id. That is the
 * single most important thing in this file: the merge scanner's strongest signal is
 * the national id, and E-5, A5 and A6 are all about a population where it is usually
 * missing. A seed that filled the gap would make every one of those screens look easy
 * and would prove nothing about the estate the customer actually has.
 *
 * **The job number is a CHAIN, not only a column.** Spec §2.2 says the four chains are
 * uniform, so every person's `master_job_number` is mirrored as a
 * `person_identifier(kind = 'internal_reference')`. A job number that is a column but
 * not a chain is one `resolve()` cannot follow, and F3 is a chain lookup.
 *
 * **Every badge is scoped to the device that read it.** `person_identifier`'s exclusion
 * is on (kind, value, scope, period): badge numbers are unique within a device and
 * never globally, and the BioTime export carries a serial and no site identity at all.
 * An unscoped badge is case A1's collision, seeded in.
 *
 * Written as set-based inserts over `unnest` rather than as a thousand round trips:
 * `gates/p1/seed-idempotent.spec.ts` runs the whole seed twice per scenario, so the
 * difference is minutes.
 */

const PERSON_STATUS: Record<Employee['status'], string> = {
  'نشط': 'active',
  'تحت التجربة': 'probation',
  'موقوف': 'suspended',
  'مؤرشف': 'archived',
}

const GENDER: Record<Employee['gender'], string> = { 'ذكر': 'male', 'أنثى': 'female' }

const PAY_RATE_KIND: Record<Contract['rateUnit'], string> = {
  'ساعة': 'hourly',
  'يوم': 'daily',
  'شهر': 'monthly',
}

const CONTRACT_STATUS: Record<Contract['status'], string> = {
  'نشط': 'active',
  'منتهٍ': 'ended',
  'معلّق': 'suspended',
}

/**
 * `Employee.channel` onto `person_disbursement_profile.channel`'s closed set.
 *
 * «موقف — أمانات» is not a channel: it is FR-PAY-17(b)'s withheld net, and spec §6 is
 * explicit that «`held` becomes nothing here — phase 5's payment status». The man still
 * has the bank account the sheet lists, so the profile records `bank` and the
 * withholding stays a payment state phase 5 owns rather than a disbursement method
 * nobody could ever pay through.
 */
const CHANNEL: Record<string, string> = {
  'حوالة بنكية': 'bank',
  'شركة صرافة': 'exchange_house',
  'محفظة إلكترونية': 'wallet',
  'نقداً — أمين الصندوق': 'cash',
  'شيك': 'cheque',
  'موقف — أمانات': 'bank',
}

const bankCodeByName = new Map(BANKS.map((bank) => [bank.name, bank.code]))
const bankSwiftByName = new Map(BANKS.map((bank) => [bank.name, bank.swift]))
const titleByCode = new Map(JOB_TITLES.map((title) => [title.code, title]))

/** (site, department name) → the department row `org.ts` derived a code for. */
const departmentByName = new Map<string, string>()
for (const site of SITES) {
  for (const [index, name] of site.departments.entries()) {
    departmentByName.set(`${site.id}|${name}`, departmentId(site.id, departmentCode(site.id, index)))
  }
}

/** The tag catalogue phase 0 seeded, by name, with the `applies_to` it was seeded with. */
const tagByName = new Map(
  TAGS.map((tag, index) => [
    tag.name,
    { id: tagId(index), appliesToContract: tag.appliesTo === 'عقد' },
  ]),
)

/** The identifier key for a person's job-number chain — one per person, forever. */
export function internalReferenceKey(jobNumber: string): string {
  return `${jobNumber}:internal_reference`
}

type PersonRow = {
  id: string
  jobNumber: string
  nameAr: string
  nameEn: string | null
  nationalId: string | null
  nationalityCode: string | null
  hireDate: string
  birthDate: string | null
  gender: string | null
  status: string
  ssWage: string | null
  ssEnrolled: boolean
  fingerprintExempt: boolean
  phone: string | null
}

type IdentifierRow = {
  id: string
  personId: string
  kind: string
  value: string
  deviceSerial: string | null
  scopeSiteId: string | null
  validFrom: string
  validTo: string | null
}

type ContractRow = {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  jobTitleId: string
  gradeId: string | null
  contractTypeId: string | null
  attendanceType: string
  effectiveFrom: string
  effectiveTo: string | null
  payRateKind: string
  payRate: string
  billingTitleId: string | null
  billingRate: string | null
  overtimeEligible: boolean
  isPrimary: boolean
  supersedesContractId: string | null
  status: string
}

type DisbursementRow = {
  id: string
  personId: string
  channel: string
  bankId: string | null
  iban: string | null
  swift: string | null
  exchangeHouseId: string | null
  exchangeHouse: string | null
  walletPhone: string | null
  validFrom: string
}

type MembershipRow = {
  id: string
  tagId: string
  subjectKind: string
  subjectRef: string
  validFrom: string
}

// ------------------------------------------------------------ set-based writers
//
// Exported because the witnesses (step 5) are the same shapes on different data, and
// two writers for one table is two places for a column to be forgotten.

export async function insertPersons(rows: readonly PersonRow[]): Promise<void> {
  if (rows.length === 0) return
  await appPool().query(
    `INSERT INTO person
       (id, legal_entity_id, master_job_number, name_ar, name_en, national_id, nationality_id,
        hire_date, birth_date, gender, status, ss_registered_wage, ss_enrolled,
        fingerprint_exempt, phone, created_by)
     SELECT r.id, default_legal_entity_id(), r.job_number, r.name_ar, r.name_en,
            r.national_id, r.nationality_id, r.hire_date::date, r.birth_date::date, r.gender,
            r.status, r.ss_wage::numeric, r.ss_enrolled, r.fingerprint_exempt, r.phone, $15
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                   $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
                   $12::boolean[], $13::boolean[], $14::text[])
            AS r(id, job_number, name_ar, name_en, national_id, nationality_id, hire_date,
                 birth_date, gender, status, ss_wage, ss_enrolled, fingerprint_exempt, phone)
     ON CONFLICT DO NOTHING`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.jobNumber),
      rows.map((row) => row.nameAr),
      rows.map((row) => row.nameEn),
      rows.map((row) => row.nationalId),
      rows.map((row) => (row.nationalityCode ? nationalityId(row.nationalityCode) : null)),
      rows.map((row) => row.hireDate),
      rows.map((row) => row.birthDate),
      rows.map((row) => row.gender),
      rows.map((row) => row.status),
      rows.map((row) => row.ssWage),
      rows.map((row) => row.ssEnrolled),
      rows.map((row) => row.fingerprintExempt),
      rows.map((row) => row.phone),
      SEED_ACTOR,
    ],
  )
}

export async function insertIdentifiers(rows: readonly IdentifierRow[]): Promise<void> {
  if (rows.length === 0) return
  await appPool().query(
    `INSERT INTO person_identifier
       (id, person_id, kind, value, scope_device_serial, scope_site_id, valid_from, valid_to,
        source, created_by)
     SELECT r.id, r.person_id, r.kind, r.value, r.device_serial, r.scope_site_id,
            r.valid_from::date, r.valid_to::date, 'seed', $9
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                   $7::text[], $8::text[])
            AS r(id, person_id, kind, value, device_serial, scope_site_id, valid_from, valid_to)
     ON CONFLICT DO NOTHING`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.personId),
      rows.map((row) => row.kind),
      rows.map((row) => row.value),
      rows.map((row) => row.deviceSerial),
      rows.map((row) => row.scopeSiteId),
      rows.map((row) => row.validFrom),
      rows.map((row) => row.validTo),
      SEED_ACTOR,
    ],
  )
}

export async function insertContracts(rows: readonly ContractRow[]): Promise<void> {
  if (rows.length === 0) return
  await appPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, job_title_id, grade_id,
        contract_type_id, attendance_type, effective_from, effective_to, pay_rate_kind,
        pay_rate, billing_title_id, billing_rate, overtime_eligible, is_primary,
        supersedes_contract_id, status, created_by)
     SELECT r.id, default_legal_entity_id(), r.person_id, r.site_id, r.department_id,
            r.job_title_id, r.grade_id, r.contract_type_id, r.attendance_type,
            r.effective_from::date, r.effective_to::date, r.pay_rate_kind, r.pay_rate::numeric,
            r.billing_title_id, r.billing_rate::numeric, r.overtime_eligible, r.is_primary,
            r.supersedes_contract_id, r.status, $19
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                   $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[],
                   $13::text[], $14::text[], $15::boolean[], $16::boolean[], $17::text[],
                   $18::text[])
            AS r(id, person_id, site_id, department_id, job_title_id, grade_id,
                 contract_type_id, attendance_type, effective_from, effective_to,
                 pay_rate_kind, pay_rate, billing_title_id, billing_rate, overtime_eligible,
                 is_primary, supersedes_contract_id, status)
     ON CONFLICT DO NOTHING`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.personId),
      rows.map((row) => row.siteId),
      rows.map((row) => row.departmentId),
      rows.map((row) => row.jobTitleId),
      rows.map((row) => row.gradeId),
      rows.map((row) => row.contractTypeId),
      rows.map((row) => row.attendanceType),
      rows.map((row) => row.effectiveFrom),
      rows.map((row) => row.effectiveTo),
      rows.map((row) => row.payRateKind),
      rows.map((row) => row.payRate),
      rows.map((row) => row.billingTitleId),
      rows.map((row) => row.billingRate),
      rows.map((row) => row.overtimeEligible),
      rows.map((row) => row.isPrimary),
      rows.map((row) => row.supersedesContractId),
      rows.map((row) => row.status),
      SEED_ACTOR,
    ],
  )
}

/**
 * `person.primary_contract_id`, the mirror of the single live `is_primary` contract
 * (0106). Written after the contracts because the column is a foreign key into them.
 */
export async function linkPrimaryContracts(
  links: ReadonlyArray<{ personId: string; contractId: string }>,
): Promise<void> {
  if (links.length === 0) return
  await appPool().query(
    `UPDATE person p
        SET primary_contract_id = l.contract_id
       FROM unnest($1::text[], $2::text[]) AS l(person_id, contract_id)
      WHERE p.id = l.person_id AND p.primary_contract_id IS NULL`,
    [links.map((link) => link.personId), links.map((link) => link.contractId)],
  )
}

export async function insertDisbursementProfiles(
  rows: readonly DisbursementRow[],
): Promise<void> {
  if (rows.length === 0) return
  await appPool().query(
    `INSERT INTO person_disbursement_profile
       (id, person_id, channel, bank_id, iban, swift, exchange_house_id, exchange_house,
        wallet_phone, valid_from, created_by)
     SELECT r.id, r.person_id, r.channel, r.bank_id, r.iban, r.swift, r.exchange_house_id,
            r.exchange_house, r.wallet_phone, r.valid_from::date, $11
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                   $7::text[], $8::text[], $9::text[], $10::text[])
            AS r(id, person_id, channel, bank_id, iban, swift, exchange_house_id,
                 exchange_house, wallet_phone, valid_from)
     ON CONFLICT DO NOTHING`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.personId),
      rows.map((row) => row.channel),
      rows.map((row) => row.bankId),
      rows.map((row) => row.iban),
      rows.map((row) => row.swift),
      rows.map((row) => row.exchangeHouseId),
      rows.map((row) => row.exchangeHouse),
      rows.map((row) => row.walletPhone),
      rows.map((row) => row.validFrom),
      SEED_ACTOR,
    ],
  )
}

/**
 * `tag_membership`, never a `tags[]` column (PD-33): `ContractCohortSource` builds its
 * tag set from this table and A-16 lists members from it, so a denormalised copy could
 * only ever drift — and targeting silently disagreeing with the tag screen is the
 * failure class this project has already hit twice.
 */
export async function insertTagMemberships(rows: readonly MembershipRow[]): Promise<void> {
  if (rows.length === 0) return
  await appPool().query(
    `INSERT INTO tag_membership
       (id, tag_id, subject_kind, subject_ref, valid_from, granted_by)
     SELECT r.id, r.tag_id, r.subject_kind, r.subject_ref, r.valid_from::date, $6
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
            AS r(id, tag_id, subject_kind, subject_ref, valid_from)
     ON CONFLICT DO NOTHING`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.tagId),
      rows.map((row) => row.subjectKind),
      rows.map((row) => row.subjectRef),
      rows.map((row) => row.validFrom),
      SEED_ACTOR,
    ],
  )
}

// ------------------------------------------------------------------ the population

/** The house this man is paid through, by position — stable across a re-seed. */
function houseOf(index: number): (typeof EXCHANGE_HOUSES)[number] {
  const house = EXCHANGE_HOUSES[index % EXCHANGE_HOUSES.length]
  if (!house) throw new Error('seed-data EXCHANGE_HOUSES is empty')
  return house
}

function disbursementOf(employee: Employee, index: number): DisbursementRow {
  const channel = CHANNEL[employee.channel]
  if (!channel) throw new Error(`seed-data EMPLOYEES: unmapped channel ${employee.channel}`)
  const code = bankCodeByName.get(employee.bank)

  return {
    id: disbursementProfileId(employee.jobNo),
    personId: personId(employee.jobNo),
    channel,
    bankId: channel === 'bank' && code ? bankId(code) : null,
    iban: channel === 'bank' ? employee.iban : null,
    swift: channel === 'bank' ? (bankSwiftByName.get(employee.bank) ?? null) : null,
    // The corpus records «شركة صرافة» without naming the house; the three the client
    // uses are `EXCHANGE_HOUSES`, assigned by position so a re-seed picks the same one.
    // Both columns are written for the reason the service writes both (0611): the id is
    // the reference, the name is the snapshot a filed payment file carries.
    exchangeHouseId: channel === 'exchange_house' ? exchangeHouseId(houseOf(index).code) : null,
    exchangeHouse: channel === 'exchange_house' ? houseOf(index).name : null,
    walletPhone: channel === 'wallet' ? employee.phone : null,
    validFrom: employee.hireDate,
  }
}

function contractRowsOf(employee: Employee): ContractRow[] {
  return employee.contracts.map((contract) => {
    const title = titleByCode.get(contract.jobCode)
    if (!title) throw new Error(`seed-data EMPLOYEES: unknown job code ${contract.jobCode}`)
    const payRateKind = PAY_RATE_KIND[contract.rateUnit]
    const status = CONTRACT_STATUS[contract.status]
    if (!payRateKind || !status) {
      throw new Error(`seed-data EMPLOYEES: unmapped contract shape on ${contract.id}`)
    }

    return {
      id: employmentContractId(contract.id),
      personId: personId(employee.jobNo),
      siteId: siteId(contract.siteId),
      departmentId: departmentByName.get(`${contract.siteId}|${contract.department}`) ?? null,
      jobTitleId: jobTitleId(title.code),
      gradeId: gradeId(title.code, title.grade),
      // «حشد موسمي»: the shutdown crew is seasonal, everybody else is permanent. The
      // corpus states this as a tag on the man and as a site; the contract TYPE is the
      // lookup A-6 offers and the two agree here by construction.
      contractTypeId: contractTypeId(contract.siteId === 'SHD' ? 'SEASONAL' : 'PERM'),
      attendanceType: contract.attendanceType,
      effectiveFrom: contract.from,
      effectiveTo: contract.to,
      payRateKind,
      payRate: decimal(contract.rate),
      billingTitleId: title.isBillingTitle ? jobTitleId(title.code) : null,
      billingRate: title.isBillingTitle ? decimal(contract.billRate) : null,
      overtimeEligible: contract.otEligible,
      isPrimary: contract.primary,
      supersedesContractId: null,
      status,
    }
  })
}

function membershipRowsOf(employee: Employee): MembershipRow[] {
  const primary = employee.contracts.find((contract) => contract.primary)
  const rows: MembershipRow[] = []

  for (const name of employee.tags) {
    const tag = tagByName.get(name)
    if (!tag) throw new Error(`seed-data EMPLOYEES: ${employee.jobNo} carries unknown tag ${name}`)

    // Spec §6: a tag whose `applies_to` includes contract is a CONTRACT membership —
    // «مؤهل للإضافي» and «وردية ليلية» answer differently on a man's two contracts —
    // and everything else is a person membership.
    const onContract = tag.appliesToContract && primary !== undefined
    const subjectRef = onContract && primary ? employmentContractId(primary.id) : personId(employee.jobNo)
    const validFrom = onContract && primary ? primary.from : employee.hireDate

    rows.push({
      id: tagMembershipId(name, onContract ? 'contract' : 'person', subjectRef),
      tagId: tag.id,
      subjectKind: onContract ? 'contract' : 'person',
      subjectRef,
      validFrom,
    })
  }

  return rows
}

export async function loadPersons(): Promise<void> {
  const persons: PersonRow[] = []
  const identifiers: IdentifierRow[] = []
  const contracts: ContractRow[] = []
  const disbursements: DisbursementRow[] = []
  const memberships: MembershipRow[] = []
  const primaries: Array<{ personId: string; contractId: string }> = []

  for (const [index, employee] of EMPLOYEES.entries()) {
    const status = PERSON_STATUS[employee.status]
    const gender = GENDER[employee.gender]
    if (!status || !gender) {
      throw new Error(`seed-data EMPLOYEES: unmapped status/gender on ${employee.jobNo}`)
    }

    persons.push({
      id: personId(employee.jobNo),
      jobNumber: employee.jobNo,
      nameAr: employee.name,
      nameEn: employee.nameEn,
      // The ones the corpus leaves blank stay blank — see this file's header.
      nationalId: employee.nationalId === '' ? null : employee.nationalId,
      nationalityCode: NATIONALITY_CODES[employee.nationality] ?? null,
      hireDate: employee.hireDate,
      birthDate: employee.birthDate,
      gender,
      status,
      ssWage: employee.ssEnrolled ? decimal(employee.insuranceWage) : null,
      ssEnrolled: employee.ssEnrolled,
      fingerprintExempt: employee.fingerprintExempt,
      phone: employee.phone,
    })

    identifiers.push({
      id: personIdentifierId(internalReferenceKey(employee.jobNo)),
      personId: personId(employee.jobNo),
      kind: 'internal_reference',
      value: employee.jobNo,
      deviceSerial: null,
      scopeSiteId: null,
      validFrom: employee.hireDate,
      validTo: null,
    })

    for (const badge of employee.badges) {
      identifiers.push({
        id: personIdentifierId(`${employee.jobNo}:client_badge:${badge.device}:${badge.badge}`),
        personId: personId(employee.jobNo),
        kind: 'client_badge',
        value: badge.badge,
        deviceSerial: badge.device,
        scopeSiteId: null,
        validFrom: badge.from,
        validTo: badge.to,
      })
    }

    contracts.push(...contractRowsOf(employee))
    disbursements.push(disbursementOf(employee, index))
    memberships.push(...membershipRowsOf(employee))

    const primary = employee.contracts.find((contract) => contract.primary)
    if (primary) {
      primaries.push({
        personId: personId(employee.jobNo),
        contractId: employmentContractId(primary.id),
      })
    }
  }

  await insertPersons(persons)
  await insertIdentifiers(identifiers)
  await insertContracts(contracts)
  await linkPrimaryContracts(primaries)
  await insertDisbursementProfiles(disbursements)
  await insertTagMemberships(memberships)
}
