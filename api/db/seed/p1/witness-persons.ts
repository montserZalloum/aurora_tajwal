import { JOB_TITLES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import {
  SEED_ACTOR,
  contractTypeId,
  decimal,
  departmentId,
  gradeId,
  jobTitleId,
  overrideId,
  reasonCodeId,
  siteId,
  tagId,
  tagMembershipId,
} from './keys.js'
import { SCAFFOLDER_TITLE_CODE, TRAINING_TITLE_CODE } from './lookups.js'
import { CEM_PACKING, CEM_SUCTION, departmentCode } from './org.js'
import {
  insertContracts,
  insertIdentifiers,
  insertPersons,
  insertTagMemberships,
  linkPrimaryContracts,
} from './persons.js'
import {
  A10_HIRE_DATE,
  A1_ATTARAT_DEVICE,
  A1_BIOTIME_ID,
  A1_CLIENT_BADGE,
  A1_JOB_NUMBER,
  A2_JULY_RATES,
  A2_MAY_RATES,
  A8_EFFECTIVE_FROM,
  A9_APPLIED_RATE,
  A9_CONTRACT_RATE,
  WITNESS_KEYS,
  witnessContractId,
  witnessIdentifierId,
  witnessPersonId,
} from './witnesses.js'

/**
 * Step 5 of the phase-1 seed: the corpus witnesses of case group A, on stable ids
 * (`witnesses.ts`, spec §6, `gates/p1/seed-witnesses.spec.ts`).
 *
 * These men are seeded into the REAL database, not built only as fixtures, for the two
 * reasons `witnesses.ts` states: E-1, E-2 and E-3 must open on the exact records the
 * acceptance cases argue about — manual gate §3.1 is literally «press F3, type 82308 →
 * حسام's file opens» — and a demonstration to the customer must show their own data
 * rather than a synthetic approximation of it.
 *
 * They live in the corpus's own org rather than in an org of their own: عتويل's two
 * contracts are at سمنترا because that is where they were, حسام's badge is on the
 * Attarat device because that is the device that read it, and the scaffolder is on the
 * shutdown site. `api/test/fixtures/p1/index.ts` rebuilds the same men on the same ids
 * against a synthetic org, which is what lets a spec assert about a witness without
 * depending on the global seed.
 *
 * Their job numbers are the 824xx band the fixtures use, disjoint from the 240
 * synthetic people (80000–81677) and from the staff accounts (88xxx), so «resolves to
 * exactly one man» is true of the whole seeded population and not only of the corpus.
 */

// A2's dates. Mirrored from `api/test/fixtures/p1`'s constants of the same names —
// mirrored rather than imported, because `api/db` may not depend on `api/test`.
const A2_EFFECTIVE_FROM = '2026-05-01'
const A2_SWAP_ON = '2026-07-01'
/** A7, PD-39: half-open, so 07-01 is the first day NOT covered — «gone by July». */
const A7_EFFECTIVE_TO = '2026-07-01'
/** A8: the row live before the memo closes the day the successor opens; zero shared days. */
const A8_ORIGINAL_FROM = '2026-01-01'
const CORPUS_YEAR_START = '2026-01-01'

/** Rates the corpus states for the witnesses' ordinary contracts. */
const MONTHLY_RATE = '600.0000'
const DAILY_RATE = '25.0000'
const TRAINEE_STIPEND = '300.0000'
const SCAFFOLDER_OLD_RATE = '30.0000'
const SCAFFOLDER_NEW_RATE = '40.0000'

const titleByCode = new Map(JOB_TITLES.map((title) => [title.code, title]))

function titleGradeId(code: string): string {
  const title = titleByCode.get(code)
  if (!title) throw new Error(`witness seed: unknown job title ${code}`)
  return gradeId(code, title.grade)
}

function hourlyRateOf(code: string): string {
  const title = titleByCode.get(code)
  if (!title) throw new Error(`witness seed: unknown job title ${code}`)
  return decimal(title.costRate)
}

function billingRateOf(code: string): string {
  const title = titleByCode.get(code)
  if (!title) throw new Error(`witness seed: unknown job title ${code}`)
  return decimal(title.saleRate)
}

function dept(site: string, index: number): string {
  return departmentId(site, departmentCode(site, index))
}

type Witness = {
  key: string
  nameAr: string
  nameEn?: string
  jobNumber: string
  nationalId: string
  hireDate: string
  ssEnrolled?: boolean
}

type WitnessContract = {
  key: string
  n: number
  siteCode: string
  departmentId: string
  jobTitleCode: string
  gradeId?: string | null
  contractTypeCode?: string
  attendanceType: string
  effectiveFrom: string
  effectiveTo?: string | null
  payRateKind: string
  payRate: string
  billingTitleCode?: string
  isPrimary?: boolean
  supersedes?: { key: string; n: number }
  status?: string
}

/**
 * The ten cases, as data. A4 and A5 are FAMILIES rather than individuals, so their
 * person keys carry a 1-based index — the convention `fixtures/p1` uses and
 * `seed-witnesses.spec.ts` derives its expectations from, and the two halves must
 * agree or they name the same man by two different ids.
 */
const A4_KEYS = [1, 2, 3, 4].map((index) => `${WITNESS_KEYS.a4_cross_site}:${index}`)
const A5_KEYS = [1, 2].map((index) => `${WITNESS_KEYS.a5_ammoush}:${index}`)

const WITNESSES: readonly Witness[] = [
  {
    key: WITNESS_KEYS.a1_zoghby,
    nameAr: 'حسام الزغبي',
    nameEn: 'Hussam Al-Zoghby',
    jobNumber: A1_JOB_NUMBER,
    nationalId: '9990000001',
    hireDate: '2026-05-01',
  },
  {
    key: WITNESS_KEYS.a2_atwil,
    nameAr: 'عتويل علي سالم',
    jobNumber: '82401',
    nationalId: '9990000002',
    hireDate: A2_EFFECTIVE_FROM,
  },
  {
    key: WITNESS_KEYS.a3_mashaqbeh,
    nameAr: 'زيد المشاقبة',
    jobNumber: '82402',
    nationalId: '9990000003',
    hireDate: CORPUS_YEAR_START,
  },
  ...A4_KEYS.map((key, index) => ({
    key,
    nameAr: `م. عامل ${index + 1}`,
    jobNumber: String(82410 + index),
    nationalId: `99900000${String(10 + index)}`,
    hireDate: CORPUS_YEAR_START,
  })),
  // A5: ONE name string, two men — distinct job numbers, distinct national ids. The
  // merge scanner must propose NOTHING for this pair, and cannot: `matched_on` has no
  // `name` member and the database refuses to record one (INV-8).
  ...A5_KEYS.map((key, index) => ({
    key,
    nameAr: 'سامي العموش',
    jobNumber: String(82420 + index),
    nationalId: `99900000${String(20 + index)}`,
    hireDate: CORPUS_YEAR_START,
  })),
  {
    key: WITNESS_KEYS.a7_samer,
    nameAr: 'سامر فواز',
    jobNumber: '82430',
    nationalId: '9990000030',
    hireDate: CORPUS_YEAR_START,
    ssEnrolled: false,
  },
  {
    key: WITNESS_KEYS.a7_alaa,
    nameAr: 'علاء فواز',
    jobNumber: '82431',
    nationalId: '9990000031',
    hireDate: CORPUS_YEAR_START,
    ssEnrolled: false,
  },
  {
    key: WITNESS_KEYS.a8_scaffolder,
    nameAr: 'عامل السقالات',
    jobNumber: '82440',
    nationalId: '9990000040',
    hireDate: A8_ORIGINAL_FROM,
  },
  {
    key: WITNESS_KEYS.a9_nooreddin,
    nameAr: 'نورالدين احمد',
    jobNumber: '82450',
    nationalId: '9990000050',
    hireDate: CORPUS_YEAR_START,
  },
  {
    // A10: the CLEAN name. The Tadamon sheet kept the hire date inside the string
    // (`A10_RAW_NAME`); `person.hire_date` is where the value belongs, and no seeded
    // name may carry a date token.
    key: WITNESS_KEYS.a10_rajab,
    nameAr: 'رجب عبد الحميد سليمان',
    jobNumber: '82460',
    nationalId: '9990000060',
    hireDate: A10_HIRE_DATE,
  },
]

const CONTRACTS: readonly WitnessContract[] = [
  // A1 — one ordinary contract at Attarat. The case is about the four ID CHAINS, which
  // are written below; the contract exists so E-1 can open his file at all.
  {
    key: WITNESS_KEYS.a1_zoghby,
    n: 1,
    siteCode: 'ATR',
    departmentId: dept('ATR', 0),
    jobTitleCode: 'JT-04',
    attendanceType: 'شفتات',
    effectiveFrom: '2026-05-01',
    payRateKind: 'hourly',
    payRate: hourlyRateOf('JT-04'),
    billingTitleCode: 'JT-04',
    isPrimary: true,
  },

  // A2 — two live Cementra «Other» contracts at 1.25 and 2.25 hourly in May, and
  // SUCCESSOR rows from 07-01 with the rates SWAPPED (س53). The source sheet claimed
  // 2.25 for both; only dated rows can say which rate applied when, so the July pair is
  // two NEW rows and never an edit of the May pair — what عتويل was owed in May has to
  // survive the correction.
  {
    key: WITNESS_KEYS.a2_atwil,
    n: 1,
    siteCode: 'CEM',
    departmentId: dept('CEM', 4),
    jobTitleCode: 'JT-01',
    attendanceType: 'شفتات',
    effectiveFrom: A2_EFFECTIVE_FROM,
    effectiveTo: A2_SWAP_ON,
    payRateKind: 'hourly',
    payRate: A2_MAY_RATES[0],
    status: 'ended',
  },
  {
    key: WITNESS_KEYS.a2_atwil,
    n: 2,
    siteCode: 'CEM',
    departmentId: dept('CEM', 4),
    jobTitleCode: 'JT-02',
    attendanceType: 'شفتات',
    effectiveFrom: A2_EFFECTIVE_FROM,
    effectiveTo: A2_SWAP_ON,
    payRateKind: 'hourly',
    payRate: A2_MAY_RATES[1],
    status: 'ended',
  },
  {
    key: WITNESS_KEYS.a2_atwil,
    n: 3,
    siteCode: 'CEM',
    departmentId: dept('CEM', 4),
    jobTitleCode: 'JT-01',
    attendanceType: 'شفتات',
    effectiveFrom: A2_SWAP_ON,
    payRateKind: 'hourly',
    payRate: A2_JULY_RATES[0],
    supersedes: { key: WITNESS_KEYS.a2_atwil, n: 1 },
    isPrimary: true,
  },
  {
    key: WITNESS_KEYS.a2_atwil,
    n: 4,
    siteCode: 'CEM',
    departmentId: dept('CEM', 4),
    jobTitleCode: 'JT-02',
    attendanceType: 'شفتات',
    effectiveFrom: A2_SWAP_ON,
    payRateKind: 'hourly',
    payRate: A2_JULY_RATES[1],
    supersedes: { key: WITNESS_KEYS.a2_atwil, n: 2 },
  },

  // A3 — monthly in التعبئة and daily in الشافطة, simultaneously, in two files at once.
  // Mixed attendance types on one man is the NORMAL case (FR-EMP-2), and a schema that
  // forced one contract per person is what made the customer's two files impossible to
  // reconcile.
  {
    key: WITNESS_KEYS.a3_mashaqbeh,
    n: 1,
    siteCode: 'CEM',
    departmentId: departmentId('CEM', CEM_PACKING),
    jobTitleCode: 'JT-01',
    attendanceType: 'شهري',
    effectiveFrom: CORPUS_YEAR_START,
    payRateKind: 'monthly',
    payRate: MONTHLY_RATE,
    isPrimary: true,
  },
  {
    key: WITNESS_KEYS.a3_mashaqbeh,
    n: 2,
    siteCode: 'CEM',
    departmentId: departmentId('CEM', CEM_SUCTION),
    jobTitleCode: 'JT-06',
    attendanceType: 'يوميات',
    effectiveFrom: CORPUS_YEAR_START,
    payRateKind: 'daily',
    payRate: DAILY_RATE,
  },

  // A4 — billed at Cementra, paid from the Phosphate site entirely. The July Cementra
  // sheet listed four men who were simply absent from that payroll because their money
  // came from somewhere else; nothing in the schema forces one site per person.
  ...A4_KEYS.flatMap((key): WitnessContract[] => [
    {
      key,
      n: 1,
      siteCode: 'CEM',
      departmentId: dept('CEM', 4),
      jobTitleCode: 'JT-01',
      attendanceType: 'شهري',
      effectiveFrom: CORPUS_YEAR_START,
      payRateKind: 'monthly',
      payRate: MONTHLY_RATE,
      billingTitleCode: 'JT-01',
      isPrimary: true,
    },
    {
      key,
      n: 2,
      siteCode: 'JPMC',
      departmentId: dept('JPMC', 0),
      jobTitleCode: 'JT-02',
      attendanceType: 'يوميات',
      effectiveFrom: CORPUS_YEAR_START,
      payRateKind: 'daily',
      payRate: DAILY_RATE,
    },
  ]),

  // A5 — both men hold a live contract, because the other half of the case is that a
  // name-keyed join made the second row invisible to the totals: `GET /persons?q=` has
  // to have two rows to count.
  ...A5_KEYS.map(
    (key): WitnessContract => ({
      key,
      n: 1,
      siteCode: 'CEM',
      departmentId: dept('CEM', 0),
      jobTitleCode: 'JT-01',
      attendanceType: 'شهري',
      effectiveFrom: CORPUS_YEAR_START,
      payRateKind: 'monthly',
      payRate: MONTHLY_RATE,
      isPrimary: true,
    }),
  ),

  // A7 — a trainee is a man with an ordinary contract on an ordinary job title, and
  // that is the whole of it (FR-EMP-14, س47): no entity, no flag, no special table.
  // Present in June, absent from July, closed half-open at 07-01 (PD-39).
  ...[WITNESS_KEYS.a7_samer, WITNESS_KEYS.a7_alaa].map(
    (key): WitnessContract => ({
      key,
      n: 1,
      siteCode: 'CEM',
      departmentId: departmentId('CEM', CEM_PACKING),
      jobTitleCode: TRAINING_TITLE_CODE,
      gradeId: null,
      contractTypeCode: 'TRAINING',
      attendanceType: 'شهري',
      effectiveFrom: CORPUS_YEAR_START,
      effectiveTo: A7_EFFECTIVE_TO,
      payRateKind: 'monthly',
      payRate: TRAINEE_STIPEND,
      status: 'ended',
    }),
  ),

  // A8 — «فني سقايل من 29-4». The memo day is paid at the OLD rate (DD-9), so the
  // successor opens on 04-30 and the two rows share zero days under [from, to).
  {
    key: WITNESS_KEYS.a8_scaffolder,
    n: 1,
    siteCode: 'SHD',
    departmentId: dept('SHD', 0),
    jobTitleCode: 'JT-01',
    attendanceType: 'يوميات',
    effectiveFrom: A8_ORIGINAL_FROM,
    effectiveTo: A8_EFFECTIVE_FROM,
    payRateKind: 'daily',
    payRate: SCAFFOLDER_OLD_RATE,
    status: 'ended',
  },
  {
    key: WITNESS_KEYS.a8_scaffolder,
    n: 2,
    siteCode: 'SHD',
    departmentId: dept('SHD', 0),
    jobTitleCode: SCAFFOLDER_TITLE_CODE,
    gradeId: null,
    attendanceType: 'يوميات',
    effectiveFrom: A8_EFFECTIVE_FROM,
    payRateKind: 'daily',
    payRate: SCAFFOLDER_NEW_RATE,
    supersedes: { key: WITNESS_KEYS.a8_scaffolder, n: 1 },
    isPrimary: true,
  },

  // A9 — the contract says 40 a day. The hand-written sheet paid 20, and the deviation
  // is an OVERRIDE against the contract, never an edit of it (س59): the row below is
  // left at 40 on purpose, because `PUT /contracts/{id}` with pay_rate = 20 and no
  // effective date must be REFUSED and that refusal needs an unchanged row to be about.
  {
    key: WITNESS_KEYS.a9_nooreddin,
    n: 1,
    siteCode: 'CEM',
    departmentId: dept('CEM', 0),
    jobTitleCode: 'JT-01',
    attendanceType: 'يوميات',
    effectiveFrom: CORPUS_YEAR_START,
    payRateKind: 'daily',
    payRate: A9_CONTRACT_RATE,
    isPrimary: true,
  },

  // A10 — the man whose hire date lived inside his name.
  {
    key: WITNESS_KEYS.a10_rajab,
    n: 1,
    siteCode: 'TAD',
    departmentId: dept('TAD', 0),
    jobTitleCode: 'JT-01',
    attendanceType: 'شهري',
    effectiveFrom: A10_HIRE_DATE,
    payRateKind: 'monthly',
    payRate: MONTHLY_RATE,
    isPrimary: true,
  },
]

/**
 * A1's four parallel ID chains, one man. Each carries its OWN scope, because the
 * BioTime space (8–68) is disjoint from job numbers and nothing stops it colliding with
 * a client's badge series — which is why a badge is scoped to the DEVICE that read it
 * and why `resolve()` must quarantine an ambiguity rather than guess.
 *
 * «Maintenance» is not a site of its own in `packages/seed-data`, so the BioTime id is
 * scoped to سمنترا — the site whose maintenance departments the corpus's Maintenance
 * sheets came from. What the case turns on is that the chain is scoped to a DIFFERENT
 * place from the badge, and it is.
 */
function zoghbyIdentifiers(): Array<{
  id: string
  personId: string
  kind: string
  value: string
  deviceSerial: string | null
  scopeSiteId: string | null
  validFrom: string
  validTo: string | null
}> {
  const key = WITNESS_KEYS.a1_zoghby
  const person = witnessPersonId(key)
  const from = '2026-05-01'
  return [
    {
      id: witnessIdentifierId(key, 'client_badge'),
      personId: person,
      kind: 'client_badge',
      value: A1_CLIENT_BADGE,
      deviceSerial: A1_ATTARAT_DEVICE,
      scopeSiteId: null,
      validFrom: from,
      validTo: null,
    },
    {
      id: witnessIdentifierId(key, 'biotime_id'),
      personId: person,
      kind: 'biotime_id',
      value: A1_BIOTIME_ID,
      deviceSerial: null,
      scopeSiteId: siteId('CEM'),
      validFrom: from,
      validTo: null,
    },
    {
      id: witnessIdentifierId(key, 'statement_serial'),
      personId: person,
      kind: 'statement_serial',
      value: `ST-${A1_JOB_NUMBER}`,
      deviceSerial: null,
      scopeSiteId: null,
      validFrom: from,
      validTo: null,
    },
  ]
}

/** A9's deviation: proposed, reasoned, approved — and never applied to the contract. */
async function seedNooreddinOverride(): Promise<void> {
  await appPool().query(
    `INSERT INTO "override"
       (id, legal_entity_id, subject_ref, computed_value, applied_value, reason_code_id,
        note, status, proposed_by, approved_by, approved_at)
     VALUES ($1, default_legal_entity_id(), $2::jsonb, $3::jsonb, $4::jsonb, $5, $6,
             'approved', $7, $7, now())
     ON CONFLICT DO NOTHING`,
    [
      overrideId('a9-hand-rate-deviation'),
      JSON.stringify({
        entity: 'employment_contract',
        id: witnessContractId(WITNESS_KEYS.a9_nooreddin, 1),
        field: 'pay_rate',
      }),
      JSON.stringify({ pay_rate: A9_CONTRACT_RATE }),
      JSON.stringify({ pay_rate: A9_APPLIED_RATE }),
      reasonCodeId('RC-07'),
      'الكشف اليدوي دفع 20 بدل 40',
      SEED_ACTOR,
    ],
  )
}

export async function loadWitnesses(): Promise<void> {
  await insertPersons(
    WITNESSES.map((witness) => ({
      id: witnessPersonId(witness.key),
      jobNumber: witness.jobNumber,
      nameAr: witness.nameAr,
      nameEn: witness.nameEn ?? null,
      nationalId: witness.nationalId,
      nationalityCode: 'JOR',
      hireDate: witness.hireDate,
      birthDate: null,
      gender: 'male',
      status: 'active',
      ssWage: null,
      ssEnrolled: witness.ssEnrolled ?? true,
      fingerprintExempt: false,
      phone: null,
    })),
  )

  // Every witness's job number is a CHAIN as well as a column (spec §2.2), so F3
  // resolves each of them to exactly one man.
  await insertIdentifiers([
    ...WITNESSES.map((witness) => ({
      id: witnessIdentifierId(witness.key, 'internal_reference'),
      personId: witnessPersonId(witness.key),
      kind: 'internal_reference',
      value: witness.jobNumber,
      deviceSerial: null,
      scopeSiteId: null,
      validFrom: witness.hireDate,
      validTo: null,
    })),
    ...zoghbyIdentifiers(),
  ])

  await insertContracts(
    CONTRACTS.map((contract) => ({
      id: witnessContractId(contract.key, contract.n),
      personId: witnessPersonId(contract.key),
      siteId: siteId(contract.siteCode),
      departmentId: contract.departmentId,
      jobTitleId: jobTitleId(contract.jobTitleCode),
      gradeId:
        contract.gradeId === undefined ? titleGradeId(contract.jobTitleCode) : contract.gradeId,
      contractTypeId: contractTypeId(contract.contractTypeCode ?? 'PERM'),
      attendanceType: contract.attendanceType,
      effectiveFrom: contract.effectiveFrom,
      effectiveTo: contract.effectiveTo ?? null,
      payRateKind: contract.payRateKind,
      payRate: contract.payRate,
      billingTitleId: contract.billingTitleCode ? jobTitleId(contract.billingTitleCode) : null,
      billingRate: contract.billingTitleCode ? billingRateOf(contract.billingTitleCode) : null,
      overtimeEligible: true,
      isPrimary: contract.isPrimary ?? false,
      supersedesContractId: contract.supersedes
        ? witnessContractId(contract.supersedes.key, contract.supersedes.n)
        : null,
      status: contract.status ?? 'active',
    })),
  )

  await linkPrimaryContracts(
    CONTRACTS.filter((contract) => contract.isPrimary === true).map((contract) => ({
      personId: witnessPersonId(contract.key),
      contractId: witnessContractId(contract.key, contract.n),
    })),
  )

  // A10's «يوجد بصمة». Phase 0 seeded that tag with `applies_to = ['person']` (its
  // `appliesTo` in `TAGS` is «موظف»), so spec §6's rule — contract when the catalogue
  // admits a contract, person otherwise — puts the membership on the MAN. Reported with
  // the task: case A10 reads it as a per-contract annotation, which needs `TAGS`'
  // «يوجد بصمة» widened to «عقد» in phase 0's catalogue before the seed can say so.
  await insertTagMemberships([
    {
      id: tagMembershipId('يوجد بصمة', 'person', witnessPersonId(WITNESS_KEYS.a10_rajab)),
      tagId: tagId(2),
      subjectKind: 'person',
      subjectRef: witnessPersonId(WITNESS_KEYS.a10_rajab),
      validFrom: A10_HIRE_DATE,
    },
  ])

  await seedNooreddinOverride()
}
