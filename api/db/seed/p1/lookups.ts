import {
  ALLOWANCE_TYPES,
  BANKS,
  EXCHANGE_HOUSES,
  JOB_TITLES,
  NATIONALITIES,
  NON_LABOR,
  SETTLEMENTS,
  type AllowanceType,
} from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import {
  SEED_ACTOR,
  allowanceTypeId,
  bankId,
  contractTypeId,
  decimal,
  exchangeHouseId,
  gradeId,
  jobTitleGradeRateId,
  jobTitleId,
  nationalityId,
  nonLaborKindId,
  settlementCategoryId,
} from './keys.js'

/**
 * Step 2 of the phase-1 seed: the seven A-6 lookups, the contract types, the job titles,
 * their grades and their effective-dated DEFAULT rates (spec §6, migrations 0102/0611).
 *
 * Every lookup here is a table with an editor rather than a dropdown in a component,
 * for the reason requirements §7-7 gives about banks: a name typed twice, two ways, is
 * a payment file that bounces. `packages/seed-data` carries the customer's own Arabic
 * values and, for most of them, no code — so the codes are the one thing this file
 * decides, and it decides them in an explicit map that THROWS on an unmapped value
 * rather than in a slug function that would silently invent one the day somebody adds
 * a nationality.
 *
 * `job_title_grade_rate` is DEFAULTS, for prefilling a contract form (0102's own
 * comment, and `title-rate-not-in-money-path.spec.ts` scans the money modules to prove
 * nothing reads it). The corpus's `costRate`/`saleRate` are hourly, so the rows are
 * written `default_pay_rate_kind = 'hourly'` and nothing derives a daily or monthly
 * figure from them: «ممكن ميكانيكي يكون فيه أربعة ريتات» and the contract is the only
 * place that says which.
 */

/** The valid_from every catalogue row opens at — the corpus year. */
const CATALOGUE_FROM = '2026-01-01'

/** A7: «تدريب التعبئة» is an ordinary job title, never a trainee entity (FR-EMP-14, س47). */
export const TRAINING_TITLE_CODE = 'JT-TRN'
export const TRAINING_TITLE_NAME = 'تدريب التعبئة'
export const TRAINING_TITLE_GRADE = 'D'

/**
 * A8: «فني سقايل من 29-4». The memo's spelling, which is a DIFFERENT string from
 * `JOB_TITLES`' «فني سقالات» — and that is the case, not a typo to be normalised: the
 * memo granted a title the catalogue did not contain, and the amendment had to create
 * it before it could point at it.
 */
export const SCAFFOLDER_TITLE_CODE = 'JT-SCF'
export const SCAFFOLDER_TITLE_NAME = 'فني سقايل'
export const SCAFFOLDER_TITLE_GRADE = 'B'

/** `Employee.nationality` / `NATIONALITIES` (Arabic) → the ISO-3166 alpha-3 code. */
export const NATIONALITY_CODES: Record<string, string> = {
  'أردني': 'JOR',
  'مصري': 'EGY',
  'سوري': 'SYR',
  'باكستاني': 'PAK',
  'بنغلاديشي': 'BGD',
  'هندي': 'IND',
  'يمني': 'YEM',
  'عراقي': 'IRQ',
}

/** «أنواع العقود» — the four spec §6 names, and no fifth. */
const CONTRACT_TYPES: ReadonlyArray<{ code: string; nameAr: string }> = [
  { code: 'PERM', nameAr: 'دائم' },
  { code: 'SEASONAL', nameAr: 'موسمي' },
  { code: 'TEMP', nameAr: 'مؤقت' },
  { code: 'TRAINING', nameAr: 'تدريب' },
]

/**
 * `AllowanceType.kind` onto `allowance_type.kind`'s closed set
 * (`{allowance, reimbursement, bonus}`, migration 0102 and spec §1.4).
 *
 * DEVIATION, reported with the task: the customer's catalogue is «البدلات
 * والاستقطاعات» and half of `ALLOWANCE_TYPES` is «استقطاع» — social security, an
 * advance instalment, absence, an administrative decision, health insurance. The
 * closed set has no member for a deduction, so those five are written as `allowance`
 * and are distinguishable only by their corpus code, which is `DD-…` for every one of
 * them and `AL-…` for every actual allowance. They are seeded rather than dropped
 * because `gates/p1/seed-idempotent.spec.ts` requires the catalogue to hold every row
 * `ALLOWANCE_TYPES` carries. The fix is a migration adding `deduction` to the CHECK
 * and to `ALLOWANCE_TYPE_KINDS`, plus one UPDATE here — proposed as a P1-FIX rather
 * than taken, because migrations are never edited once merged (CONVENTIONS §3).
 */
function allowanceKind(type: AllowanceType): string {
  if (type.kind === 'استقطاع') return 'allowance'
  return type.label.startsWith('مكافأة') ? 'bonus' : 'allowance'
}

/** «فئات المخالصة» — the categories `SETTLEMENTS` uses, with the sign each carries. */
const SETTLEMENT_CATEGORIES: Record<string, { code: string; sign: -1 | 1 }> = {
  'فرق ساعات': { code: 'HOURS_DIFF', sign: 1 },
  'فرق سعر': { code: 'RATE_DIFF', sign: 1 },
  'خصم إداري': { code: 'ADMIN_DEDUCTION', sign: -1 },
  'مكافأة': { code: 'BONUS', sign: 1 },
  'تصحيح شهر سابق': { code: 'PRIOR_MONTH', sign: 1 },
  'نقل داخلي': { code: 'INTERNAL_TRANSFER', sign: 1 },
}

/** Phase 7's `non_labor_item.kind`; the catalogue is A-6's, the items are billing's. */
const NON_LABOR_KINDS: Record<string, string> = {
  'مواد': 'MATERIAL',
  'عدد وأدوات': 'TOOLS',
  'آليات': 'EQUIPMENT',
  'سقالات': 'SCAFFOLDING',
  'حراريات': 'REFRACTORY',
}

/** The order-preserving distinct values of a column, so the seed is a function of the source. */
function distinct(values: readonly string[]): string[] {
  return [...new Set(values)]
}

async function seedNationalities(): Promise<void> {
  const pool = appPool()
  for (const name of NATIONALITIES) {
    const code = NATIONALITY_CODES[name]
    if (!code) throw new Error(`seed-data NATIONALITIES: no code mapped for ${name}`)
    await pool.query(
      `INSERT INTO nationality (id, code, name_ar) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [nationalityId(code), code, name],
    )
  }
}

async function seedContractTypes(): Promise<void> {
  const pool = appPool()
  for (const type of CONTRACT_TYPES) {
    await pool.query(
      `INSERT INTO contract_type (id, code, name_ar) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [contractTypeId(type.code), type.code, type.nameAr],
    )
  }
}

async function seedBanks(): Promise<void> {
  const pool = appPool()
  for (const bank of BANKS) {
    // A bank row with no SWIFT is the free-text bank name wearing a lookup's clothes.
    if (!bank.swift) throw new Error(`seed-data BANKS: ${bank.code} has no SWIFT`)
    await pool.query(
      `INSERT INTO bank (id, code, name_ar, swift) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [bankId(bank.code), bank.code, bank.name, bank.swift],
    )
  }
}

/**
 * «شركات الصرافة» (0611). The same shape as the banks above, for the same reason: the
 * house was free text until the channel with 346 of 456 shutdown rows on it (I1) and
 * 141,220 JOD of uncoordinated payments through it (I6) made that indefensible.
 */
async function seedExchangeHouses(): Promise<void> {
  const pool = appPool()
  for (const house of EXCHANGE_HOUSES) {
    await pool.query(
      `INSERT INTO exchange_house (id, code, name_ar) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [exchangeHouseId(house.code), house.code, house.name],
    )
  }
}

/**
 * The repair half of 0611, and it lives here because the mapping it needs — which
 * catalogue row a historical free-text string means — is knowledge this file has and a
 * migration does not.
 *
 * `insertDisbursementProfiles` is `ON CONFLICT DO NOTHING`, so a database seeded before
 * 0611 keeps its profile rows untouched on the next seed: the id would be there, and the
 * new column would stay NULL forever. Matching on the exact name is the whole rule — a
 * string that is not one of the three houses above is left alone with its text, which
 * still resolves and still pays, and is repaired the next time somebody saves that man's
 * channel through E-2.
 */
async function linkSeededExchangeHouses(): Promise<void> {
  await appPool().query(
    `UPDATE person_disbursement_profile p
        SET exchange_house_id = e.id
       FROM exchange_house e
      WHERE p.exchange_house_id IS NULL
        AND p.exchange_house = e.name_ar`,
  )
}

async function seedAllowanceTypes(): Promise<void> {
  const pool = appPool()
  for (const type of ALLOWANCE_TYPES) {
    await pool.query(
      `INSERT INTO allowance_type (id, code, name_ar, kind, taxable, prorated)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [
        allowanceTypeId(type.code),
        type.code,
        type.label,
        allowanceKind(type),
        type.taxable,
        // A lump sum does not earn a partial amount for a partial month; a monthly
        // allowance does.
        type.kind === 'بدل' && !type.label.startsWith('مكافأة'),
      ],
    )
  }
}

async function seedSettlementCategories(): Promise<void> {
  const pool = appPool()
  for (const name of distinct(SETTLEMENTS.map((settlement) => settlement.category))) {
    const category = SETTLEMENT_CATEGORIES[name]
    if (!category) throw new Error(`seed-data SETTLEMENTS: no settlement category for ${name}`)
    await pool.query(
      `INSERT INTO settlement_category (id, code, name_ar, sign) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [settlementCategoryId(category.code), category.code, name, category.sign],
    )
  }
}

async function seedNonLaborKinds(): Promise<void> {
  const pool = appPool()
  for (const name of distinct(NON_LABOR.map((item) => item.kind))) {
    const code = NON_LABOR_KINDS[name]
    if (!code) throw new Error(`seed-data NON_LABOR: no kind code for ${name}`)
    await pool.query(
      `INSERT INTO non_labor_kind (id, code, name_ar) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [nonLaborKindId(code), code, name],
    )
  }
}

async function insertTitle(
  code: string,
  nameAr: string,
  isBillingTitle: boolean,
  grade: string,
): Promise<void> {
  const pool = appPool()
  await pool.query(
    `INSERT INTO job_title (id, legal_entity_id, code, name_ar, is_billing_title, created_by)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [jobTitleId(code), code, nameAr, isBillingTitle, SEED_ACTOR],
  )
  await pool.query(
    `INSERT INTO grade (id, job_title_id, code, name_ar, sort_order)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [gradeId(code, grade), jobTitleId(code), grade, `درجة ${grade}`, 1],
  )
}

async function seedJobTitles(): Promise<void> {
  const pool = appPool()
  for (const title of JOB_TITLES) {
    await insertTitle(title.code, title.name, title.isBillingTitle, title.grade)

    // The dated default, hourly as the corpus states it. Prefill only.
    await pool.query(
      `INSERT INTO job_title_grade_rate
         (id, job_title_id, grade_id, valid_from, default_pay_rate_kind, default_pay_rate,
          default_billing_rate, created_by)
       VALUES ($1, $2, $3, $4::date, 'hourly', $5::numeric, $6::numeric, $7)
       ON CONFLICT DO NOTHING`,
      [
        jobTitleGradeRateId(title.code, title.grade),
        jobTitleId(title.code),
        gradeId(title.code, title.grade),
        CATALOGUE_FROM,
        decimal(title.costRate),
        decimal(title.saleRate),
        SEED_ACTOR,
      ],
    )
  }

  // The two titles the cases turn on and the prototype's catalogue does not carry.
  // Neither gets a default rate: a trainee's stipend and a memo-granted title are
  // negotiated on the contract, which is where a rate belongs anyway.
  await insertTitle(TRAINING_TITLE_CODE, TRAINING_TITLE_NAME, false, TRAINING_TITLE_GRADE)
  await insertTitle(SCAFFOLDER_TITLE_CODE, SCAFFOLDER_TITLE_NAME, false, SCAFFOLDER_TITLE_GRADE)
}

export async function loadLookups(): Promise<void> {
  await seedNationalities()
  await seedContractTypes()
  await seedBanks()
  await seedExchangeHouses()
  await seedAllowanceTypes()
  await seedSettlementCategories()
  await seedNonLaborKinds()
  await seedJobTitles()
  // After the houses exist AND after nothing else writes profiles in this step: the
  // persons step runs later and writes `exchange_house_id` itself, so this only ever
  // repairs rows that predate 0611.
  await linkSeededExchangeHouses()
}
