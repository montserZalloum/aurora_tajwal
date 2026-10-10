import { createHash, createHmac } from 'node:crypto'
import type {
  AllowanceTypeKind,
  AttendanceType,
  ContractStatus,
  DisbursementChannel,
  DocumentKind,
  HourClass,
  IdentifierKind,
  MergeCandidateStatus,
  MergeMatchSignal,
  MobilizationBatchStatus,
  MobilizationOutcome,
  PayRateKind,
  PersonGender,
  PersonStatus,
  PriceListStatus,
  SettlementSign,
  SightingStatus,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import {
  A10_HIRE_DATE,
  A10_RAW_NAME,
  A1_ATTARAT_DEVICE,
  A1_BIOTIME_ID,
  A1_CLIENT_BADGE,
  A1_JOB_NUMBER,
  A2_JULY_RATES,
  A2_MAY_RATES,
  A6_BATCH_ROWS,
  A6_DUPLICATE_VARIANTS,
  A6_TRUE_PERSONS,
  A8_EFFECTIVE_FROM,
  A8_MEMO_DATE,
  A9_APPLIED_RATE,
  A9_CONTRACT_RATE,
  WITNESS_KEYS,
  witnessContractId,
  witnessIdentifierId,
  witnessPersonId,
} from '../../../db/seed/p1/witnesses.js'
import { allowedPermissions, fieldRowsFor } from '../../authz/matrix.js'
import { ownerPool } from '../../setup.js'
import { ensureDeviceFixture } from '../p3/index.js'
import type { TestApp } from '../../support/app.js'
import {
  fixtureId,
  seedFieldVisibility,
  seedReasonCode,
  seedSession,
  seedStoredObjectFixture,
  seedUser,
} from '../p0/index.js'

/**
 * Phase-1 gate fixtures — org, catalogue, identity, and the ten corpus witnesses.
 *
 * Every phase-1 spec builds its world through these, for the reason phase 0's
 * fixtures exist: the scenarios in `gate.md` overlap almost completely. A1 needs a
 * person with four identifier chains, A2 needs the same person shape with two live
 * contracts, A4 needs it at two clients, and the merge, mobilization, scoping and
 * audited-read gates all need a population before they can assert anything about it.
 * If each spec seeded its own, the specs would stop agreeing about what "a person
 * with a live contract" is long before the implementation did.
 *
 * Four properties of the harness shape every builder below, and each one has cost a
 * debugging session already:
 *
 *   **Truncation is per TEST.** `api/test/setup.ts` registers `truncateAll()` in a
 *   `beforeEach`, not a `beforeAll`. Anything seeded once per file is gone before the
 *   first `it` runs, so these builders are written to be called from `beforeEach` —
 *   a few dozen small INSERTs, no argon2 hash unless a spec asks for a password, and
 *   the 456-row A6 batch goes in as ONE statement over `unnest`.
 *
 *   **`legal_entity` is the only table that survives** (migration 0003 owns it). Every
 *   lookup row, every role, every reason code is gone between tests, so a builder that
 *   needs reference data creates it rather than assuming the seed left it there.
 *
 *   **Ids are derived, never random.** `fixtureId(prefix, n)` maps every character
 *   outside Crockford base32 to `'0'` — I, L, O and U all collapse — so two prefixes
 *   differing only in those letters share a primary key. Every prefix here is short
 *   and free of those four letters (`CST`, `CMC`, `STE`, `DEPT`, `WPKG`, `PRSN`,
 *   `EMPC`, `CHAN`, …), and `n` is the caller's own disambiguator rather than a hidden
 *   counter: `seedPersonFixture({ n: 2 })` is predictable from the spec, a counter is
 *   predictable only from the order the file happened to run in.
 *
 *   **Counts come back from pg as STRINGS** (the type-parser override in
 *   `platform/db`). Nothing here returns a count for that reason; specs write
 *   `SELECT count(*)::text` and `Number(rows[0]?.count ?? '0')` themselves.
 *
 * Composition rule: a builder seeds only what the caller did not name. Half the
 * phase-1 gate rows are counts — «452 new, 4 candidates», «total_row_count = 2» — so a
 * builder that helpfully created a second client behind the caller's back would break
 * the assertion it was meant to serve. `seedOrgFixture()` and `seedLookupsFixture()`
 * are idempotent (`ON CONFLICT DO NOTHING` on fixed ids), which is what makes calling
 * them from three different builders in one test free.
 *
 * Money is a decimal STRING everywhere (INV-5): `'1.2500'`, `'40.0000'`. Every insert
 * goes through `ownerPool()`, because the app role has no TRUNCATE grant and fixtures
 * are setup, not behaviour under test.
 *
 * Anchors: PRD §3.2.1, §3.2.2, §3.2.9, §3.5; phase-1 spec §1–§2, §4; migrations
 * 0101–0106; gate.md §2 (cases A1–A10 and the `gates/p1/*` rows).
 */

// ------------------------------------------------------------------- constants

/** The corpus year. Every dated row below opens here unless a case names another date. */
export const ORG_VALID_FROM = '2026-01-01'

/** The closed department's `closed_on` — the dated entity, exercised by the default org. */
export const DEPARTMENT_CLOSED_ON = '2026-03-01'

/** A live contract's default start. Before every case date, so «as of» queries have a past. */
export const CONTRACT_EFFECTIVE_FROM = '2026-01-01'

/** A2: the month the sheet claimed 2.25 for both rows (س53). */
export const A2_EFFECTIVE_FROM = '2026-05-01'

/** A2: the day the two rates swap, as successor rows rather than as an edit. */
export const A2_SWAP_ON = '2026-07-01'

/** A5: one name string, two men. Never a join key, never a merge signal (INV-8). */
export const A5_NAME_AR = 'سامي العموش'

/** A7: an ordinary job title, not an entity of its own (FR-EMP-14, س47). */
export const TRAINING_JOB_TITLE_NAME = 'تدريب التعبئة'

/**
 * A7: «gone by July» — the two trainees are in the June sheet and absent from July's.
 *
 * Half-open `[from, to)`, so this is the first day NOT covered, and it is 07-01 rather
 * than 06-30. gate.md's phrase is «contracts closed 2026-06-30», which reads either way
 * in English and only one way in this schema: closing AT 06-30 would make 06-29 the last
 * paid day and silently drop a day of June from two men's pay. The property the case is
 * about — present in June, absent in July — is what the spec asserts, on both sides of
 * the boundary, so the convention cannot be got wrong twice in the same direction.
 *
 * Same convention as `A2_SWAP_ON`: the successor rates start ON 07-01.
 */
export const A7_EFFECTIVE_TO = '2026-07-01'

/** A8: the title the 29-4 memo grants. */
export const A8_JOB_TITLE_NAME = 'فني سقايل'

/** A10: the Tadamon annotation, carried as a CONTRACT tag (tag.applies_to includes contract). */
export const A10_CONTRACT_TAG_NAME = 'يوجد بصمة'

/** E-4's device, the one the manual gate maps badge 7741 on. */
export const SIGHTING_DEVICE_SERIAL = 'JPM-DEV-02'

const DEFAULT_MONTHLY_RATE = '600.0000'
const DEFAULT_DAILY_RATE = '25.0000'
const DEFAULT_HOURLY_RATE = '1.2500'
const DEFAULT_BILLING_RATE = '2.5000'
const FIXTURE_ACTOR = 'fixture'

/**
 * The caller's id, or the one this builder seeded on their behalf. The throw is not
 * defensive dressing: it is what turns a future edit that drops a fallback into a
 * named failure instead of an INSERT against `undefined`.
 */
function given(supplied: string | undefined, seeded: string | undefined, what: string): string {
  const id = supplied ?? seeded
  if (id === undefined) throw new Error(`p1 fixture: no ${what} supplied and none seeded`)
  return id
}

/** Two-digit suffix for the human-readable codes, so `n = 1` reads as `CST-01`. */
function suffixOf(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * The reserved «الشركة» row migration 0003 creates and `setup.ts` preserves. Read
 * rather than hard-coded so a fixture cannot disagree with the migration about which
 * entity is the default one.
 */
export async function defaultLegalEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('no default legal_entity row — has migration 0003 run?')
  return id
}

// ------------------------------------------------------------------------ org

export type OrgFixture = {
  legalEntityId: string
  clientId: string
  clientCode: string
  commercialContractId: string
  siteId: string
  siteCode: string
  /** «التعبئة» — live from `validFrom`, no `closed_on`. */
  openDepartmentId: string
  /** «الغسيل» — closed on `DEPARTMENT_CLOSED_ON`, so the DATED entity is exercised. */
  closedDepartmentId: string
  workPackageId: string
  validFrom: string
}

export type SeedOrgOptions = {
  /**
   * Which org this is. A4 («billed here, paid there») and A1's Maintenance site both
   * need a SECOND client, and `n` is what keeps their ids apart and predictable.
   */
  n?: number
  legalEntityId?: string
  clientCode?: string
  clientNameAr?: string
  siteCode?: string
  contractCode?: string
  validFrom?: string
  validTo?: string | null
  /** §5.8 "per contract": what an external rep invited under this contract inherits. */
  externalReverifyDays?: number
  departmentClosedOn?: string
}

/**
 * A client, one commercial contract, a site, two departments and a work package —
 * the skeleton phase-1 spec §1.1 says everything else hangs off.
 *
 * Idempotent on fixed ids, so three builders may each call it in one test and the
 * population still holds exactly one client. The second department is seeded CLOSED
 * because `department` is a dated entity and not a lookup: «مغلق» has to be a state a
 * spec can find without first performing a close.
 */
export async function seedOrgFixture(options: SeedOrgOptions = {}): Promise<OrgFixture> {
  const n = options.n ?? 1
  const suffix = suffixOf(n)
  const legalEntityId = options.legalEntityId ?? await defaultLegalEntityId()
  const clientId = fixtureId('CST', n)
  const commercialContractId = fixtureId('CMC', n)
  const siteId = fixtureId('STE', n)
  const openDepartmentId = fixtureId('DEPT', n)
  const closedDepartmentId = fixtureId('DEPTX', n)
  const workPackageId = fixtureId('WPKG', n)
  const clientCode = options.clientCode ?? `CST-${suffix}`
  const siteCode = options.siteCode ?? `STE-${suffix}`
  const validFrom = options.validFrom ?? ORG_VALID_FROM

  await ownerPool().query(
    `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
     VALUES ($1, $2, $3, $4, $5, 'active', $6)
     ON CONFLICT DO NOTHING`,
    [
      clientId,
      legalEntityId,
      clientCode,
      options.clientNameAr ?? `عميل ${suffix}`,
      `Client ${suffix}`,
      FIXTURE_ACTOR,
    ],
  )

  await ownerPool().query(
    `INSERT INTO commercial_contract
       (id, legal_entity_id, client_id, code, valid_from, valid_to,
        special_month_billing_face, billable_default,
        external_reverify_days, status, created_by)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, 'value', true, $7, 'active', $8)
     ON CONFLICT DO NOTHING`,
    [
      commercialContractId,
      legalEntityId,
      clientId,
      options.contractCode ?? `CMC-${suffix}`,
      validFrom,
      options.validTo ?? null,
      options.externalReverifyDays ?? 90,
      FIXTURE_ACTOR,
    ],
  )

  await ownerPool().query(
    `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING`,
    [
      siteId,
      legalEntityId,
      clientId,
      siteCode,
      `موقع ${suffix}`,
      `Site ${suffix}`,
      FIXTURE_ACTOR,
    ],
  )

  // Distinct codes, because the exclusion constraint is on (site_id, code, period): two
  // rows with one code would have to be consecutive, and these two overlap on purpose.
  await ownerPool().query(
    `INSERT INTO department
       (id, legal_entity_id, site_id, code, name_ar, opened_on, closed_on, created_by)
     VALUES ($1, $2, $3, $4, 'التعبئة', $5::date, NULL, $9),
            ($6, $2, $3, $7, 'الغسيل',  $5::date, $8::date, $9)
     ON CONFLICT DO NOTHING`,
    [
      openDepartmentId,
      legalEntityId,
      siteId,
      `DEP-${suffix}-A`,
      validFrom,
      closedDepartmentId,
      `DEP-${suffix}-Z`,
      options.departmentClosedOn ?? DEPARTMENT_CLOSED_ON,
      FIXTURE_ACTOR,
    ],
  )

  await ownerPool().query(
    `INSERT INTO work_package
       (id, legal_entity_id, client_id, commercial_contract_id, po_number, name,
        valid_from, status, budget, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, 'active', $8::numeric, $9)
     ON CONFLICT DO NOTHING`,
    [
      workPackageId,
      legalEntityId,
      clientId,
      commercialContractId,
      `PO-${suffix}`,
      `حزمة عمل ${suffix}`,
      validFrom,
      '50000.0000',
      FIXTURE_ACTOR,
    ],
  )

  return {
    legalEntityId,
    clientId,
    clientCode,
    commercialContractId,
    siteId,
    siteCode,
    openDepartmentId,
    closedDepartmentId,
    workPackageId,
    validFrom,
  }
}

export type SeedSiteGeoOptions = {
  /** `site.code` is UNIQUE, so it is this builder's identity and it is required. */
  code: string
  clientId?: string
  nameAr?: string
  /** Omitted or null = the site has no coordinates. Both or neither — never one. */
  lat?: number | null
  lng?: number | null
  /**
   * Defaults to `defaultLegalEntityId()`, exactly today's behaviour, so every caller that
   * omits it is byte-identical in effect. Reaches the SITE row's own `legal_entity_id`
   * column only. When omitting `clientId` too, the auto-seeded `client` row (via
   * `seedOrgFixture()`, which takes no such option) still lands in the DEFAULT entity —
   * `site.client_id` carries no cross-entity check against `site.legal_entity_id`, so a
   * caller that wants a site genuinely scoped to a second entity should pass `clientId`
   * explicitly (P3-T29's `seedSecondLegalEntity()` names the id; any existing client id is
   * enough to satisfy the FK).
   */
  legalEntityId?: string
}

/**
 * A site that carries coordinates — or deliberately does not.
 *
 * `site.geo_lat`/`geo_lng` have existed since `0101_org.sql:113-114` and no fixture has
 * ever written them: `seedOrgFixture`'s site INSERT above lists
 * `(id, legal_entity_id, client_id, code, name_ar, name_en, created_by)` and nothing
 * else. Phase 3's geographic-implausibility check needs three sites — an implausible
 * pair, a plausible pair, and one WITHOUT geo, which is the `site_missing_geo` arm of
 * `GeographicCheckResult`'s `not_evaluated` reason union — so «no coordinates» is a
 * state this has to be able to build, not an omission.
 *
 * **The constraints it satisfies:**
 *
 *   · `code` is UNIQUE (`0101:108`), so it is the conflict target. Calling this with a
 *     code `seedOrgFixture` already wrote ATTACHES geo to that site and returns its id,
 *     rather than raising — which is the common case, since the org builder makes the
 *     site every other phase-1 builder hangs off. Only the two geo columns are updated:
 *     a caller naming a code that exists asked for coordinates, not for a rename.
 *   · `client_id` is NOT NULL REFERENCES `client(id)` (`0101:107`); when the caller does
 *     not name one this seeds the default org and uses its client, the way
 *     `seedCycleFixture` does in p2.
 *   · `legal_entity_id` (P3-T29/A6) takes `options.legalEntityId ?? defaultLegalEntityId()`
 *     — the SITE row's own column only, never `client_id`'s owning entity; `timezone` is
 *     left to its default (`0101:115`).
 *   · `geo_lat`/`geo_lng` are `NUMERIC(9, 6)` and not floats — INV-5's schema scan
 *     rejects every floating-point column in this database without asking what it
 *     measures. The `number` this takes is written as a six-decimal STRING so the value
 *     stored is exactly the value the caller can predict; a magnitude of 1000 or more
 *     overflows the precision and raises `22003`, which is the whole reason a
 *     coordinate is not a `point`. A READ comes back as a string too (`platform/db/pool.ts:28`
 *     sets a NUMERIC type parser), so a spec asserts `'31.234567'`, never `31.234567`.
 *   · **Half a coordinate is not a point.** `packages/contracts/src/org.ts:131-145`'s
 *     `refineGeoPair` refuses a latitude without a longitude on every site payload, so a
 *     fixture that could build one would be building a site the API cannot — and the
 *     check would read it as `site_missing_geo` anyway, which is the answer the caller
 *     could have got honestly by passing neither. It throws instead.
 *
 * The id is derived from the code (`fixtureId`, which uppercases and collapses I, L, O
 * and U to `'0'`), so two codes differing only in those four letters collide on the
 * primary key and raise `23505` — loudly, from a conflict target that is not `code`,
 * which is the failure a silent `DO NOTHING` would have hidden behind the wrong site id.
 */
export async function seedSiteGeoFixture(options: SeedSiteGeoOptions): Promise<{ id: string }> {
  const hasLat = options.lat !== undefined && options.lat !== null
  const hasLng = options.lng !== undefined && options.lng !== null
  if (hasLat !== hasLng) {
    throw new Error(
      `seedSiteGeoFixture(${options.code}): geo_lat and geo_lng are set together or left ` +
        'out together (contracts/src/org.ts refineGeoPair) — a site with one of them is ' +
        'not a site the API can create, and reads as site_missing_geo regardless',
    )
  }

  const org = options.clientId === undefined ? await seedOrgFixture() : undefined
  const clientId = given(options.clientId, org?.clientId, 'client')
  const id = fixtureId(`STEG${options.code}`, 1)

  const { rows } = await ownerPool().query<{ id: string }>(
    `INSERT INTO site (id, legal_entity_id, client_id, code, name_ar, name_en, geo_lat, geo_lng, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, $8::numeric, $9)
     ON CONFLICT (code) DO UPDATE
        SET geo_lat = EXCLUDED.geo_lat, geo_lng = EXCLUDED.geo_lng
     RETURNING id`,
    [
      id,
      options.legalEntityId ?? (await defaultLegalEntityId()),
      clientId,
      options.code,
      options.nameAr ?? `موقع ${options.code}`,
      options.code,
      options.lat == null ? null : options.lat.toFixed(6),
      options.lng == null ? null : options.lng.toFixed(6),
      FIXTURE_ACTOR,
    ],
  )
  const seeded = rows[0]
  if (!seeded) throw new Error(`seedSiteGeoFixture: no site row for code ${options.code}`)
  return { id: seeded.id }
}

// -------------------------------------------------------------------- lookups

export type LookupsFixture = {
  nationalityIds: readonly [string, string]
  contractTypeIds: readonly [string, string]
  bankIds: readonly [string, string]
  /** «شركات الصرافة» (0611) — the second is the one specs archive. */
  exchangeHouseIds: readonly [string, string]
  allowanceTypeIds: readonly [string, string]
  settlementCategoryIds: readonly [string, string]
  nonLaborKindIds: readonly [string, string]
  /**
   * Two ordinary titles. The second is not decoration: A2's عتويل holds two live
   * contracts at ONE site, and the exclusion constraint keys on
   * (person, site, department, title) — so they must differ by title or not exist.
   */
  jobTitleIds: readonly [string, string]
  /** «تدريب التعبئة» (A7): a job title, never a trainee entity. */
  trainingTitleId: string
  /** `is_billing_title = true` — FR-BIL-1, what the client is billed for. */
  billingTitleId: string
  /** One grade per title, in the order [jobTitle 1, jobTitle 2, billing title]. */
  gradeIds: readonly [string, string, string]
  /** The dated DEFAULT rate — prefill only; a payslip never reads it (gate row). */
  jobTitleGradeRateId: string
  priceListId: string
  commercialContractId: string
}

export type SeedLookupsOptions = {
  /** Keys the PRICE LIST only. The six lookups and the titles are global reference data. */
  n?: number
  commercialContractId?: string
  /** `draft` by default: an ACTIVE list is immutable (A-4), which most specs do not want. */
  priceListStatus?: PriceListStatus
  defaultPayRateKind?: PayRateKind
  defaultPayRate?: string
  rateValidFrom?: string
}

/**
 * The six A-6 lookups with a couple of rows each, job titles + grades + one dated
 * default rate, and a price list with a few items (phase-1 spec §1.4, FR-EMP-6).
 *
 * The lookup ids do NOT vary with `n`. They are reference data — one catalogue per
 * database, archived and never deleted (INV-10) — so a second call returns the same
 * ids and inserts nothing. Only the price list is per-contract, because
 * `price_list.commercial_contract_id` is NOT NULL: the catalogue belongs to the estate,
 * the prices belong to the deal.
 */
export async function seedLookupsFixture(
  options: SeedLookupsOptions = {},
): Promise<LookupsFixture> {
  const n = options.n ?? 1
  const legalEntityId = await defaultLegalEntityId()
  const commercialContractId =
    options.commercialContractId ?? (await seedOrgFixture()).commercialContractId

  const nationalityIds = [fixtureId('NATN', 1), fixtureId('NATN', 2)] as const
  const contractTypeIds = [fixtureId('CTYP', 1), fixtureId('CTYP', 2)] as const
  const bankIds = [fixtureId('BANK', 1), fixtureId('BANK', 2)] as const
  const exchangeHouseIds = [fixtureId('EXCH', 1), fixtureId('EXCH', 2)] as const
  const allowanceTypeIds = [fixtureId('ATYP', 1), fixtureId('ATYP', 2)] as const
  const settlementCategoryIds = [fixtureId('SCAT', 1), fixtureId('SCAT', 2)] as const
  const nonLaborKindIds = [fixtureId('NKND', 1), fixtureId('NKND', 2)] as const
  const jobTitleIds = [fixtureId('JBTT', 1), fixtureId('JBTT', 2)] as const
  const trainingTitleId = fixtureId('JBTR', 1)
  const billingTitleId = fixtureId('JBBT', 1)
  const gradeIds = [fixtureId('GRDE', 1), fixtureId('GRDE', 2), fixtureId('GRDE', 3)] as const
  const jobTitleGradeRateId = fixtureId('RATE', 1)
  const priceListId = fixtureId('PRCE', n)

  await ownerPool().query(
    `INSERT INTO nationality (id, code, name_ar, name_en)
     VALUES ($1, 'JOR', 'الأردن', 'Jordan'), ($2, 'EGY', 'مصر', 'Egypt')
     ON CONFLICT DO NOTHING`,
    [nationalityIds[0], nationalityIds[1]],
  )

  await ownerPool().query(
    `INSERT INTO contract_type (id, code, name_ar)
     VALUES ($1, 'PERM', 'دائم'), ($2, 'TRAIN', 'تدريب')
     ON CONFLICT DO NOTHING`,
    [contractTypeIds[0], contractTypeIds[1]],
  )

  // Requirements §7-7: a bank is a LOOKUP with a SWIFT code, never free text — a name
  // typed twice, two ways, is a payment file that bounces.
  await ownerPool().query(
    `INSERT INTO bank (id, code, name_ar, name_en, swift)
     VALUES ($1, 'AHLI', 'البنك الأهلي', 'Jordan Ahli Bank', 'JONBJOAX'),
            ($2, 'ARAB', 'البنك العربي', 'Arab Bank', 'ARABJOAX')
     ON CONFLICT DO NOTHING`,
    [bankIds[0], bankIds[1]],
  )

  // 0611: the house is a lookup for the reason the bank is one — I1 puts 346 of 456
  // shutdown rows on this channel and I6 puts 141,220 JOD through it with no coordinates
  // at all, which is §7-7's argument against a larger number than the banks'.
  await ownerPool().query(
    `INSERT INTO exchange_house (id, code, name_ar, name_en)
     VALUES ($1, 'ALAWNEH', 'العلاونة للصرافة', 'Alawneh Exchange'),
            ($2, 'KHALDI', 'الخالدي للصرافة', NULL)
     ON CONFLICT DO NOTHING`,
    [exchangeHouseIds[0], exchangeHouseIds[1]],
  )

  const allowanceKinds: readonly AllowanceTypeKind[] = ['allowance', 'bonus']
  await ownerPool().query(
    `INSERT INTO allowance_type (id, code, name_ar, kind, taxable, prorated)
     VALUES ($1, 'TRANSPORT', 'بدل مواصلات', $3, false, true),
            ($2, 'EID', 'مكافأة العيد', $4, false, false)
     ON CONFLICT DO NOTHING`,
    [allowanceTypeIds[0], allowanceTypeIds[1], allowanceKinds[0], allowanceKinds[1]],
  )

  // +1 adds to the settlement, -1 deducts. A signed integer rather than `is_deduction`,
  // which inverts itself in somebody's head every time it is read (0102's own comment).
  const settlementSigns: readonly SettlementSign[] = [1, -1]
  await ownerPool().query(
    `INSERT INTO settlement_category (id, code, name_ar, sign)
     VALUES ($1, 'EOS', 'نهاية الخدمة', $3), ($2, 'ADVANCE', 'سلفة', $4)
     ON CONFLICT DO NOTHING`,
    [settlementCategoryIds[0], settlementCategoryIds[1], settlementSigns[0], settlementSigns[1]],
  )

  await ownerPool().query(
    `INSERT INTO non_labor_kind (id, code, name_ar)
     VALUES ($1, 'EQUIP', 'معدات'), ($2, 'MATERIAL', 'مواد')
     ON CONFLICT DO NOTHING`,
    [nonLaborKindIds[0], nonLaborKindIds[1]],
  )

  await ownerPool().query(
    `INSERT INTO job_title
       (id, legal_entity_id, code, name_ar, is_billing_title, created_by)
     VALUES ($1, $6, 'JT-01', 'فني', false, $7),
            ($2, $6, 'JT-02', 'ميكانيكي', false, $7),
            ($3, $6, 'JT-TRN', $5, false, $7),
            ($4, $6, 'JT-BIL', 'عامل فوترة', true, $7)
     ON CONFLICT DO NOTHING`,
    [
      jobTitleIds[0],
      jobTitleIds[1],
      trainingTitleId,
      billingTitleId,
      TRAINING_JOB_TITLE_NAME,
      legalEntityId,
      FIXTURE_ACTOR,
    ],
  )

  // Per title, not global: an LP welder at 40/day and an HP welder at 80/day are one
  // title at two grades, and the letters mean different things under different titles.
  await ownerPool().query(
    `INSERT INTO grade (id, job_title_id, code, name_ar, sort_order)
     VALUES ($1, $4, 'A', 'درجة أ', 1),
            ($2, $5, 'A', 'درجة أ', 1),
            ($3, $6, 'A', 'درجة أ', 1)
     ON CONFLICT DO NOTHING`,
    [gradeIds[0], gradeIds[1], gradeIds[2], jobTitleIds[0], jobTitleIds[1], billingTitleId],
  )

  await ownerPool().query(
    `INSERT INTO job_title_grade_rate
       (id, job_title_id, grade_id, valid_from, default_pay_rate_kind, default_pay_rate,
        default_billing_rate, created_by)
     VALUES ($1, $2, $3, $4::date, $5, $6::numeric, $7::numeric, $8)
     ON CONFLICT DO NOTHING`,
    [
      jobTitleGradeRateId,
      jobTitleIds[0],
      gradeIds[0],
      options.rateValidFrom ?? ORG_VALID_FROM,
      options.defaultPayRateKind ?? 'hourly',
      options.defaultPayRate ?? DEFAULT_HOURLY_RATE,
      DEFAULT_BILLING_RATE,
      FIXTURE_ACTOR,
    ],
  )

  await ownerPool().query(
    `INSERT INTO price_list
       (id, legal_entity_id, commercial_contract_id, code, valid_from, status, created_by)
     VALUES ($1, $2, $3, $4, $5::date, $6, $7)
     ON CONFLICT DO NOTHING`,
    [
      priceListId,
      legalEntityId,
      commercialContractId,
      `PL-${suffixOf(n)}`,
      ORG_VALID_FROM,
      options.priceListStatus ?? 'draft',
      FIXTURE_ACTOR,
    ],
  )

  // The A-4 matrix, three cells of it: billing title × grade × hour class → rate.
  const priceItems: ReadonlyArray<{ hourClass: HourClass; unitRate: string }> = [
    { hourClass: 'regular', unitRate: '2.5000' },
    { hourClass: 'overtime', unitRate: '3.7500' },
    { hourClass: 'rest_pay', unitRate: '5.0000' },
  ]
  // `id` is explicit because migration 0108 replaced the business-key primary key with a
  // surrogate one plus `archived_at`, so that removing a cell from the A-4 matrix archives
  // it instead of needing a DELETE the app role does not have (INV-10). The fixture was
  // written against 0102's shape and kept inserting without an id, which failed the NOT
  // NULL added by 0108 — one fixture defect that reddened every spec that seeds a price
  // list, in eleven different-looking ways (P1-FIX-03).
  for (const [index, item] of priceItems.entries()) {
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, $4, $5, $6::numeric, 'hour')
       ON CONFLICT DO NOTHING`,
      [
        fixtureId('PLIT', n * 10 + index),
        priceListId,
        billingTitleId,
        gradeIds[2],
        item.hourClass,
        item.unitRate,
      ],
    )
  }

  await ownerPool().query(
    'UPDATE commercial_contract SET price_list_id = $2 WHERE id = $1 AND price_list_id IS NULL',
    [commercialContractId, priceListId],
  )

  return {
    nationalityIds,
    contractTypeIds,
    bankIds,
    exchangeHouseIds,
    allowanceTypeIds,
    settlementCategoryIds,
    nonLaborKindIds,
    jobTitleIds,
    trainingTitleId,
    billingTitleId,
    gradeIds,
    jobTitleGradeRateId,
    priceListId,
    commercialContractId,
  }
}

// --------------------------------------------------------------------- person

export type PersonFixture = {
  id: string
  nameAr: string
  masterJobNumber: string | null
  nationalId: string | null
  /** The `internal_reference` chain, written with the person so all four chains are uniform. */
  identifierId: string | null
}

export type SeedPersonOptions = {
  /** The disambiguator. Two persons in one test are `n: 1` and `n: 2`, both predictable. */
  n?: number
  id?: string
  nameAr?: string
  nameEn?: string
  /** `null` for a draft person: FR-EMP-8 assigns the number on HR approval, not before. */
  masterJobNumber?: string | null
  nationalId?: string | null
  passportNo?: string | null
  nationalityId?: string | null
  hireDate?: string
  birthDate?: string | null
  gender?: PersonGender | null
  /** `draft` cannot hold a contract — the 0106 trigger, not a convention. */
  status?: PersonStatus
  ssRegisteredWage?: string | null
  ssEnrolled?: boolean
  ssNumber?: string | null
  fingerprintExempt?: boolean
  phone?: string | null
  notes?: string | null
}

/**
 * One person with sensible defaults, every one of them overridable.
 *
 * `master_job_number` is assigned here and mirrored as a
 * `person_identifier(kind = internal_reference)` in the same call, because spec §2.2
 * says the four chains are uniform — a job number that is a column but not a chain is
 * a job number `resolve()` cannot follow.
 *
 * Defaults are chosen not to collide with the witnesses: job numbers run from 90000,
 * national ids from `99…`, while the corpus people hold 82xxx and `999…`.
 */
export async function seedPersonFixture(options: SeedPersonOptions = {}): Promise<PersonFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('PRSN', n)
  const nameAr = options.nameAr ?? `عامل ${suffixOf(n)}`
  const masterJobNumber =
    options.masterJobNumber === undefined ? String(90000 + n) : options.masterJobNumber
  const nationalId =
    options.nationalId === undefined ? `99${String(n).padStart(8, '0')}` : options.nationalId
  const legalEntityId = await defaultLegalEntityId()

  await ownerPool().query(
    `INSERT INTO person
       (id, legal_entity_id, master_job_number, name_ar, name_en, national_id, passport_no,
        nationality_id, hire_date, birth_date, gender, status, ss_registered_wage, ss_enrolled,
        ss_number, fingerprint_exempt, phone, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13::numeric,
             $14, $15, $16, $17, $18, $19)`,
    [
      id,
      legalEntityId,
      masterJobNumber,
      nameAr,
      options.nameEn ?? null,
      nationalId,
      options.passportNo ?? null,
      options.nationalityId ?? null,
      options.hireDate ?? ORG_VALID_FROM,
      options.birthDate ?? null,
      options.gender ?? 'male',
      options.status ?? 'active',
      options.ssRegisteredWage ?? null,
      options.ssEnrolled ?? false,
      options.ssNumber ?? null,
      options.fingerprintExempt ?? false,
      options.phone ?? null,
      options.notes ?? null,
      FIXTURE_ACTOR,
    ],
  )

  let identifierId: string | null = null
  if (masterJobNumber !== null) {
    // Keyed on the PERSON id, not on `n`: every witness passes an explicit `id` and
    // leaves `n` at its default, so a counter-keyed identifier id would have given
    // ten different men one primary key.
    identifierId = fixtureId(`CHANREF${id.slice(-6)}`, n)
    await ownerPool().query(
      `INSERT INTO person_identifier
         (id, person_id, kind, value, valid_from, source, created_by)
       VALUES ($1, $2, 'internal_reference', $3, $4::date, 'fixture', $5)`,
      [identifierId, id, masterJobNumber, options.hireDate ?? ORG_VALID_FROM, FIXTURE_ACTOR],
    )
  }

  return { id, nameAr, masterJobNumber, nationalId, identifierId }
}

// ------------------------------------------------------------------ contracts

export type ContractFixture = {
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  jobTitleId: string
  attendanceType: AttendanceType
  payRateKind: PayRateKind
  /** A decimal STRING, as it is on the wire and in the column (INV-5). */
  payRate: string
  effectiveFrom: string
  effectiveTo: string | null
}

export type SeedContractOptions = {
  n?: number
  id?: string
  personId?: string
  /** Which org to seed when the caller names no site — A4 passes `2` for the other client. */
  orgN?: number
  siteId?: string
  /** Explicit `null` puts the contract at the site with no department. */
  departmentId?: string | null
  workPackageId?: string | null
  jobTitleId?: string
  gradeId?: string | null
  contractTypeId?: string | null
  billingTitleId?: string | null
  billingRate?: string | null
  /** Mandatory on the contract and never a tag (PD-10, third meeting §5.4). */
  attendanceType?: AttendanceType
  effectiveFrom?: string
  effectiveTo?: string | null
  payRateKind?: PayRateKind
  payRate?: string
  overtimeEligible?: boolean
  /** Sets `person.primary_contract_id` too — the mirror the 0106 index enforces. */
  isPrimary?: boolean
  deviceWorkCode?: string | null
  supersedesContractId?: string | null
  status?: ContractStatus
  closedReasonCodeId?: string | null
}

export type SeedBillingReadyContractOptions = Omit<SeedContractOptions, 'gradeId' | 'billingTitleId'> & {
  /** The same catalogue whose price-list cells the contract will use. */
  lookups: Pick<LookupsFixture, 'billingTitleId' | 'gradeIds'>
  /** Defaults to the catalogue's priced cell; false preserves a test's unpriced/untitled shape. */
  billingReady?: boolean
  /** Explicit cell overrides are reserved for cases that exercise a different title or grade. */
  gradeId?: string | null
  billingTitleId?: string | null
}

/**
 * One employment contract against a person, a site, a department and a title.
 *
 * Seeds only what the caller left unnamed. That restraint is the point: a spec
 * asserting «four persons at two clients» must not silently gain a fifth site because
 * a builder was being helpful.
 *
 * `is_primary` defaults to FALSE. The 0106 partial index allows one primary per person
 * among live contracts, and the normal phase-1 case (A2, A3) is a person with two
 * contracts — so a default of true would make the second call fail on an index the
 * spec was not testing.
 */
export async function seedContractFixture(
  options: SeedContractOptions = {},
): Promise<ContractFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('EMPC', n)
  const needsOrg = options.siteId === undefined || options.departmentId === undefined
  const org = needsOrg ? await seedOrgFixture({ n: options.orgN }) : undefined
  const needsCatalogue = options.jobTitleId === undefined
  const catalogue = needsCatalogue
    ? await seedLookupsFixture({ commercialContractId: org?.commercialContractId })
    : undefined
  const personId = options.personId ?? (await seedPersonFixture({ n })).id
  const siteId = given(options.siteId, org?.siteId, 'site')
  const departmentId =
    options.departmentId === undefined ? (org?.openDepartmentId ?? null) : options.departmentId
  const jobTitleId = given(options.jobTitleId, catalogue?.jobTitleIds[0], 'job title')
  const attendanceType = options.attendanceType ?? 'شهري'
  const payRateKind = options.payRateKind ?? 'monthly'
  const payRate = options.payRate ?? DEFAULT_MONTHLY_RATE
  const effectiveFrom = options.effectiveFrom ?? CONTRACT_EFFECTIVE_FROM
  const effectiveTo = options.effectiveTo ?? null
  const legalEntityId = await defaultLegalEntityId()

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, work_package_id, job_title_id,
        grade_id, contract_type_id, attendance_type, effective_from, effective_to,
        pay_rate_kind, pay_rate, billing_title_id, billing_rate, overtime_eligible,
        is_primary, device_work_code, supersedes_contract_id, status, closed_reason_code_id,
        created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::date, $13, $14::numeric,
             $15, $16::numeric, $17, $18, $19, $20, $21, $22, $23)`,
    [
      id,
      legalEntityId,
      personId,
      siteId,
      departmentId,
      options.workPackageId ?? null,
      jobTitleId,
      options.gradeId === undefined ? (catalogue?.gradeIds[0] ?? null) : options.gradeId,
      options.contractTypeId ?? null,
      attendanceType,
      effectiveFrom,
      effectiveTo,
      payRateKind,
      payRate,
      options.billingTitleId ?? null,
      options.billingRate ?? null,
      options.overtimeEligible ?? true,
      options.isPrimary ?? false,
      options.deviceWorkCode ?? null,
      options.supersedesContractId ?? null,
      options.status ?? 'active',
      options.closedReasonCodeId ?? null,
      FIXTURE_ACTOR,
    ],
  )

  if (options.isPrimary) {
    await ownerPool().query('UPDATE person SET primary_contract_id = $2 WHERE id = $1', [
      personId,
      id,
    ])
  }

  return {
    id,
    personId,
    siteId,
    departmentId,
    jobTitleId,
    attendanceType,
    payRateKind,
    payRate,
    effectiveFrom,
    effectiveTo,
  }
}

/**
 * Build one contract against the catalogue's populated billing cell. The legacy builder above
 * keeps its defaults for payroll and negative-control fixtures; those callers opt out explicitly.
 */
export async function seedBillingReadyContractFixture(
  options: SeedBillingReadyContractOptions,
): Promise<ContractFixture> {
  const {
    lookups,
    billingReady = true,
    gradeId,
    billingTitleId,
    ...contract
  } = options

  return seedContractFixture({
    ...contract,
    gradeId:
      gradeId === undefined
        ? (billingReady ? lookups.gradeIds[2] : lookups.gradeIds[0])
        : gradeId,
    billingTitleId:
      billingTitleId === undefined
        ? (billingReady ? lookups.billingTitleId : null)
        : billingTitleId,
  })
}

// ---------------------------------------------------------------- identifiers

export type IdentifierFixture = {
  id: string
  personId: string
  kind: IdentifierKind
  value: string
  scopeDeviceSerial: string | null
  scopeSiteId: string | null
}

export type SeedIdentifierOptions = {
  n?: number
  id?: string
  personId?: string
  kind?: IdentifierKind
  value?: string
  /** The BioTime export carries the serial and nothing else — no site identity at all. */
  scopeDeviceSerial?: string | null
  scopeSiteId?: string | null
  validFrom?: string
  validTo?: string | null
  source?: string | null
}

/**
 * One identifier chain link. Uniqueness holds only within (kind, scope, period) — the
 * same digits belong to different people on different devices, and that is how the
 * client's hardware works, not a defect to normalise away (A1).
 */
export async function seedIdentifierFixture(
  options: SeedIdentifierOptions = {},
): Promise<IdentifierFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('CHAN', n)
  const personId = options.personId ?? (await seedPersonFixture({ n })).id
  const kind: IdentifierKind = options.kind ?? 'client_badge'
  const value = options.value ?? `BG${String(n).padStart(4, '0')}`
  const scopeDeviceSerial =
    options.scopeDeviceSerial === undefined ? SIGHTING_DEVICE_SERIAL : options.scopeDeviceSerial
  const scopeSiteId = options.scopeSiteId ?? null

  // `person_identifier.scope_device_serial` gained its foreign key to `device` in migration
  // 0304 (PD-115) — phase 1 wrote the intent into that column's own comment and left the key
  // out because `device` did not exist. It does now, and `setup.ts` truncates every table
  // before each file, so the device has to be here before the badge that names it. Called
  // HERE rather than by this function's twenty callers: a helper every caller must remember
  // is a helper somebody forgets, and the forgetting shows up as a phase-1 case failing for
  // a phase-3 reason.
  if (scopeDeviceSerial !== null) {
    await ensureDeviceFixture(scopeDeviceSerial, { siteId: scopeSiteId ?? undefined })
  }

  await ownerPool().query(
    `INSERT INTO person_identifier
       (id, person_id, kind, value, scope_device_serial, scope_site_id, valid_from, valid_to,
        source, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10)`,
    [
      id,
      personId,
      kind,
      value,
      scopeDeviceSerial,
      scopeSiteId,
      options.validFrom ?? ORG_VALID_FROM,
      options.validTo ?? null,
      options.source ?? 'fixture',
      FIXTURE_ACTOR,
    ],
  )

  return { id, personId, kind, value, scopeDeviceSerial, scopeSiteId }
}

// ------------------------------------------------------- person-adjacent data

export type DisbursementFixture = {
  id: string
  personId: string
  channel: DisbursementChannel
  bankId: string | null
  validFrom: string
}

export type SeedDisbursementOptions = {
  n?: number
  id?: string
  personId?: string
  channel?: DisbursementChannel
  bankId?: string | null
  iban?: string | null
  swift?: string | null
  accountNameEn?: string | null
  exchangeHouse?: string | null
  walletProvider?: string | null
  walletPhone?: string | null
  validFrom?: string
  validTo?: string | null
  /** The catalogue row (0611). The TEXT below is the snapshot the service derives. */
  exchangeHouseId?: string | null
}

/**
 * A DATED disbursement profile. One live row per person (the exclusion constraint), so
 * a channel change is a successor, not an edit — February's payment file must still be
 * explicable in March (spec §1.3).
 */
export async function seedDisbursementFixture(
  options: SeedDisbursementOptions = {},
): Promise<DisbursementFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('DSBM', n)
  const personId = options.personId ?? (await seedPersonFixture({ n })).id
  const channel: DisbursementChannel = options.channel ?? 'bank'
  const bankId =
    options.bankId === undefined && channel === 'bank'
      ? (await seedLookupsFixture()).bankIds[0]
      : (options.bankId ?? null)
  const validFrom = options.validFrom ?? ORG_VALID_FROM

  await ownerPool().query(
    `INSERT INTO person_disbursement_profile
       (id, person_id, channel, bank_id, iban, swift, account_name_en, exchange_house_id,
        exchange_house, wallet_provider, wallet_phone, valid_from, valid_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13::date, $14)`,
    [
      id,
      personId,
      channel,
      bankId,
      options.iban ?? (channel === 'bank' ? `JO94AHLI${String(n).padStart(22, '0')}` : null),
      options.swift ?? (channel === 'bank' ? 'JONBJOAX' : null),
      options.accountNameEn ?? (channel === 'bank' ? 'FIXTURE WORKER' : null),
      options.exchangeHouseId ?? null,
      options.exchangeHouse ?? null,
      options.walletProvider ?? null,
      options.walletPhone ?? null,
      validFrom,
      options.validTo ?? null,
      FIXTURE_ACTOR,
    ],
  )

  return { id, personId, channel, bankId, validFrom }
}

export type DocumentFixture = {
  id: string
  personId: string
  kind: DocumentKind
  title: string | null
  /** The ObjectStore key. `person_document` stores the key, never the bytes (PD-2). */
  objectKey: string
}

export type SeedDocumentOptions = {
  n?: number
  id?: string
  personId?: string
  kind?: DocumentKind
  /** What a human called it (migration 0612). Null by default: most historical rows have none. */
  title?: string | null
  objectKey?: string
  contentType?: string
  uploadedBy?: string
  verifiedBy?: string | null
  expiresOn?: string | null
}

/**
 * A person document AND the `stored_object` row its foreign key needs. Both, because
 * `person_document.object_key` REFERENCES `stored_object(key)`: a fixture that wrote
 * only the document row would be testing nothing but the foreign key.
 */
export async function seedDocumentFixture(
  options: SeedDocumentOptions = {},
): Promise<DocumentFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('DCMT', n)
  const personId = options.personId ?? (await seedPersonFixture({ n })).id
  const kind: DocumentKind = options.kind ?? 'id_passport'
  const objectKey = options.objectKey ?? `p1-fixture/document-${String(n).padStart(4, '0')}`
  const contentType = options.contentType ?? 'application/pdf'
  const uploadedBy = options.uploadedBy ?? FIXTURE_ACTOR

  // The `stored_object` half is p0's builder now — the table is migration 0008's and this
  // was one of its two inline copies. Two changes come with the extraction and neither is
  // asserted anywhere: `legal_entity_id` is left to its column default, which resolves
  // through `default_legal_entity_id()` to the row `defaultLegalEntityId()` reads; and the
  // digest is `placeholderSha256` over a qualified identity string rather than a bare
  // sha256 of the key. `size_bytes` is still 1024.
  await seedStoredObjectFixture({
    key: objectKey,
    bucket: 'person-documents',
    contentType,
    originalName: `${kind}.pdf`,
    uploadedBy,
  })

  const title = options.title ?? null

  await ownerPool().query(
    `INSERT INTO person_document
       (id, person_id, kind, title, object_key, content_type, uploaded_by, verified_by,
        verified_at, expires_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8::text IS NULL THEN NULL ELSE now() END,
             $9::date)`,
    [
      id,
      personId,
      kind,
      title,
      objectKey,
      contentType,
      uploadedBy,
      options.verifiedBy ?? null,
      options.expiresOn ?? null,
    ],
  )

  return { id, personId, kind, title, objectKey }
}

export type SightingFixture = {
  id: string
  rawBadge: string
  deviceSerial: string
  siteId: string | null
  status: SightingStatus
}

export type SeedSightingOptions = {
  n?: number
  id?: string
  rawBadge?: string
  deviceSerial?: string
  siteId?: string | null
  punchCount?: number
  status?: SightingStatus
}

/**
 * An unresolved badge sighting for E-4. Phase 3's importer writes these from
 * quarantined punches; phase 1 owns the table and the mapping action, so the screen
 * has to have something real to open on (spec §1.3, requirements §7-13: a badge is
 * never turned into a person by a machine).
 */
export async function seedSightingFixture(
  options: SeedSightingOptions = {},
): Promise<SightingFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('SGHT', n)
  const rawBadge = options.rawBadge ?? String(7740 + n)
  const deviceSerial = options.deviceSerial ?? SIGHTING_DEVICE_SERIAL
  const siteId = options.siteId === undefined ? (await seedOrgFixture()).siteId : options.siteId
  const status: SightingStatus = options.status ?? 'open'

  await ownerPool().query(
    `INSERT INTO unresolved_badge_sighting
       (id, raw_badge, device_serial, site_id, first_seen_at, last_seen_at, punch_count, status)
     VALUES ($1, $2, $3, $4, now() - interval '3 days', now() - interval '1 day', $5, $6)
     ON CONFLICT (raw_badge, device_serial) DO NOTHING`,
    [id, rawBadge, deviceSerial, siteId, options.punchCount ?? 3, status],
  )

  return { id, rawBadge, deviceSerial, siteId, status }
}

// ---------------------------------------------------------------------- merge

export type MergeCandidateFixture = {
  id: string
  personAId: string
  personBId: string
  /** NUMERIC(5,2), so a decimal string — `'0.60'` is the national-id weight. */
  score: string
  matchedOn: readonly MergeMatchSignal[]
  status: MergeCandidateStatus
}

export type SeedMergeCandidateOptions = {
  n?: number
  id?: string
  personAId?: string
  personBId?: string
  score?: string
  /**
   * A NAME is not a member of this set and the database refuses it (INV-8, A5). Passing
   * one is meant to fail: `merge_candidate_matched_on_is_evidence` is the assertion.
   */
  matchedOn?: readonly MergeMatchSignal[]
  status?: MergeCandidateStatus
}

/**
 * A pending merge candidate over two persons. Defaults to the strongest signal the
 * scorer has — a shared national id at weight 0.6 — because that is the pair E-5 opens
 * on and the one A6's four spelling variants produce.
 */
export async function seedMergeCandidateFixture(
  options: SeedMergeCandidateOptions = {},
): Promise<MergeCandidateFixture> {
  const n = options.n ?? 1
  const id = options.id ?? fixtureId('MCND', n)
  const personAId = options.personAId ?? (await seedPersonFixture({ n })).id
  const personBId = options.personBId ?? (await seedPersonFixture({ n: n + 1 })).id
  const score = options.score ?? '0.60'
  const matchedOn: readonly MergeMatchSignal[] = options.matchedOn ?? ['national_id']
  const status: MergeCandidateStatus = options.status ?? 'pending'

  await ownerPool().query(
    `INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
     VALUES ($1, $2, $3, $4::numeric, $5::text[], $6)`,
    [id, personAId, personBId, score, matchedOn, status],
  )

  return { id, personAId, personBId, score, matchedOn, status }
}

// ----------------------------------------------------------------------- tags

export type TagFixture = {
  tagId: string
  membershipId: string | null
  code: string
  nameAr: string
}

export type SeedTagOptions = {
  n?: number
  code?: string
  nameAr?: string
  /** Closed to person/contract/record/department at the schema (PD-10). */
  appliesTo?: readonly string[]
  subjectKind?: 'person' | 'contract' | 'record' | 'department'
  /** The contract or person id the membership attaches to; omit for a tag with no members. */
  subjectRef?: string
  validFrom?: string
  validTo?: string | null
}

/**
 * A tag and, optionally, one dated membership. Contract is a first-class subject kind
 * (third meeting §5.4): a person with two concurrent contracts is tagged differently
 * on each, which is exactly what A10's «يوجد بصمة» and the two-concurrent-contracts
 * gate both need. Membership is dated so a rule targeting a tag resolves as-of a date
 * rather than as-of now (AD-2).
 */
export async function seedTagFixture(options: SeedTagOptions = {}): Promise<TagFixture> {
  const n = options.n ?? 1
  const tagId = fixtureId('TAGG', n)
  const code = options.code ?? `TAG-${suffixOf(n)}`
  const nameAr = options.nameAr ?? `وسم ${suffixOf(n)}`
  const legalEntityId = await defaultLegalEntityId()

  await ownerPool().query(
    `INSERT INTO tag (id, legal_entity_id, code, name_ar, applies_to)
     VALUES ($1, $2, $3, $4, $5::text[])
     ON CONFLICT (code) DO NOTHING`,
    [tagId, legalEntityId, code, nameAr, options.appliesTo ?? ['contract']],
  )

  let membershipId: string | null = null
  if (options.subjectRef !== undefined) {
    membershipId = fixtureId('TAGM', n)
    await ownerPool().query(
      `INSERT INTO tag_membership
         (id, tag_id, subject_kind, subject_ref, valid_from, valid_to, granted_by)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, $7)`,
      [
        membershipId,
        tagId,
        options.subjectKind ?? 'contract',
        options.subjectRef,
        options.validFrom ?? ORG_VALID_FROM,
        options.validTo ?? null,
        FIXTURE_ACTOR,
      ],
    )
  }

  return { tagId, membershipId, code, nameAr }
}

// -------------------------------------------------------------- external realm

export type ExternalRepFixture = {
  userAccountId: string
  login: string
  clientId: string
  roleId: string
  /** An EXTERNAL-realm session row. `app.as()` opens a STAFF one; see below. */
  sessionId: string
  /** The signed `Cookie` header value that names `sessionId`. */
  cookie: string
  reverifyIntervalDays: number
}

export type SeedExternalRepOptions = {
  n?: number
  login?: string
  clientId?: string
  contactEmail?: string
  sponsorContact?: string
  /** `false` leaves the account `invited` with no re-verification clock started yet. */
  verified?: boolean
  reverifyIntervalDays?: number
  /**
   * Hashed with argon2, which costs ~100 ms. Left unset by default because the session
   * is seeded directly and only `auth.spec.ts` needs the password path.
   */
  password?: string
}

/**
 * A client representative: an EXTERNAL-realm account with its `external_user_link`, a
 * `client` data scope, the role's field-visibility rows, and an external session.
 *
 * The session is the reason this builder exists. `api/test/support/app.ts`'s `as()`
 * always opens a STAFF session, and PRD §7.3's realm law is checked on the SESSION
 * before roles are consulted — so a rep driven through `as()` would be a staff
 * principal wearing an external account's roles, and every scoping assertion made
 * against it would be meaningless. `seedSession(id, { realm: 'external' })` is the
 * only correct route, and it is what this calls.
 *
 * Roles and field visibility come from `authz/matrix.ts` rather than from a list here.
 * The matrix is the single source (`portals.person.read` is the external realm's one
 * and only phase-1 allow, and `person.national_id` is HIDDEN, not masked): a fixture
 * with its own opinion about that would let a spec pass against permissions the matrix
 * denies.
 */
export async function seedExternalRepFixture(
  options: SeedExternalRepOptions = {},
): Promise<ExternalRepFixture> {
  const n = options.n ?? 1
  const suffix = suffixOf(n)
  const userAccountId = fixtureId('XREP', n)
  const login = options.login ?? `rep-${suffix}`
  const clientId = options.clientId ?? (await seedOrgFixture()).clientId
  const reverifyIntervalDays = options.reverifyIntervalDays ?? 90
  const verified = options.verified ?? true

  const seeded = await seedUser({
    id: userAccountId,
    login,
    realm: 'external',
    status: verified ? 'active' : 'invited',
    password: options.password,
    roles: [
      { code: 'external_client_rep', permissions: [...allowedPermissions('external_client_rep')] },
    ],
    scopes: [{ kind: 'client', ref: clientId }],
  })
  const roleId = given(seeded.roleIds[0], undefined, 'external_client_rep role')

  // §3.2.9's realm law — external requires a client — is enforced in the invite path
  // rather than by a CHECK (0105's header explains why), so the fixture sets the column
  // the invite path would have set.
  //
  // The invitation lives on `user_account` and not on `external_user_link`: migration
  // 0107 moved it there (PD-37), because `POST /users/{id}/accept-invitation` serves BOTH
  // realms and a staff invitation had nowhere to put its token. Writing it to the link
  // was this builder's shape until 0107 dropped those two columns.
  await ownerPool().query(
    `UPDATE user_account
        SET client_id = $2,
            invitation_token_hash = $3,
            invitation_expires_at = now() + interval '72 hours'
      WHERE id = $1`,
    [
      userAccountId,
      clientId,
      createHash('sha256').update(`invitation:${userAccountId}`).digest('hex'),
    ],
  )

  await seedFieldVisibility(
    fieldRowsFor('external_client_rep').map((row) => ({
      roleId,
      entity: row.entity,
      field: row.field,
      visibility: row.expect,
    })),
  )

  await ownerPool().query(
    `INSERT INTO external_user_link
       (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
        reverify_due_at, reverify_interval_days, invited_by, invited_at)
     VALUES ($1, $2, $3, $4,
             CASE WHEN $5::boolean THEN now() ELSE NULL END,
             CASE WHEN $5::boolean THEN now() + make_interval(days => $6::int) ELSE NULL END,
             $6::int, $7, now())
     ON CONFLICT (user_account_id) DO NOTHING`,
    [
      userAccountId,
      clientId,
      options.contactEmail ?? `${login}@client.example`,
      options.sponsorContact ?? 'sponsor@client.example',
      verified,
      reverifyIntervalDays,
      FIXTURE_ACTOR,
    ],
  )

  const sessionId = await seedSession(userAccountId, { realm: 'external' })

  return {
    userAccountId,
    login,
    clientId,
    roleId,
    sessionId,
    cookie: await externalSessionCookie(sessionId),
    reverifyIntervalDays,
  }
}

/**
 * `cookie-signature`'s algorithm over the session id, replicated the way
 * `support/app.ts` replicates it — pnpm's strict node_modules does not promise
 * `cookie-signature` resolves from here, and the guard module is imported lazily so
 * that a purely database-level spec importing this file does not drag the Nest graph
 * in behind it.
 */
async function externalSessionCookie(sessionId: string): Promise<string> {
  const { SESSION_COOKIE, sessionSecret } = await import(
    '../../../src/platform/http/session.guard.js'
  )
  const signature = createHmac('sha256', sessionSecret())
    .update(sessionId)
    .digest('base64')
    .replace(/=+$/, '')
  return `${SESSION_COOKIE}=s:${sessionId}.${signature}`
}

const AGENT_VERBS = ['get', 'post', 'put', 'patch', 'delete'] as const

/**
 * A supertest agent carrying the rep's EXTERNAL session cookie.
 *
 * supertest's own jar only learns a cookie from a `Set-Cookie` response and there is no
 * login round trip here, so the cookie is forced onto every request — sound because
 * PD-3 makes the ROW the truth: a signature-valid cookie naming a live session row is
 * indistinguishable from one a real login issued.
 */
export async function externalAgent(app: TestApp, rep: ExternalRepFixture): Promise<Agent> {
  const { default: supertest } = await import('supertest')
  const agent = supertest.agent(app.nest.getHttpServer())
  for (const verb of AGENT_VERBS) {
    const original = agent[verb].bind(agent)
    agent[verb] = (url: string) => original(url).set('Cookie', rep.cookie)
  }
  return agent
}

// ------------------------------------------------------------- the witnesses
//
// One builder per case that needs a specific person. They are separate from the
// generic builders above for the reason `db/seed/p1/witnesses.ts` gives: these are the
// records that BROKE, and the breakage is the specification. A case spec should say
// `await witnessAtwil()` and then assert about rates — not spend forty lines
// reconstructing a man from the corpus and get one date wrong.
//
// Person, contract and identifier ids come from `witnesses.ts` (`seedId`, a stable
// hash), so the fixture and `pnpm db:seed` name the same man by the same id.

export type WitnessOptions = {
  /** Reuse an org the spec already seeded, so the witness lands in ITS site. */
  org?: OrgFixture
  /** Reuse a catalogue the spec already seeded. */
  lookups?: LookupsFixture
}

async function witnessWorld(
  options: WitnessOptions = {},
): Promise<{ org: OrgFixture; lookups: LookupsFixture }> {
  const org = options.org ?? (await seedOrgFixture())
  const lookups =
    options.lookups ??
    (await seedLookupsFixture({ commercialContractId: org.commercialContractId }))
  return { org, lookups }
}

export type ZoghbyFixture = {
  personId: string
  jobNumber: string
  contractId: string
  identifierIds: {
    internalReference: string
    clientBadge: string
    biotimeId: string
    statementSerial: string
  }
  /** The Attarat device the client badge is scoped to. */
  attaratDeviceSerial: string
  clientBadge: string
  biotimeId: string
  /** The second site, which the BioTime id is scoped to rather than to a device. */
  maintenanceSiteId: string
  siteId: string
}

/**
 * **A1 — حسام الزغبي, four parallel ID chains, one man.**
 *
 * 82308 internally, TB121 on the Attarat device, BioTime 12 at Maintenance, and a
 * statement serial. The BioTime space (8–68) is disjoint from job numbers and nothing
 * stops it colliding with a client's badge series, which is why every chain is scoped
 * and why `resolve()` must quarantine rather than guess.
 *
 * The Maintenance site is `seedOrgFixture({ n: 2 })`'s site: the second org exists
 * anyway for A4, and reusing it keeps the estate small enough that a spec counting
 * sites still knows the answer.
 */
export async function witnessZoghby(options: WitnessOptions = {}): Promise<ZoghbyFixture> {
  const { org, lookups } = await witnessWorld(options)
  const maintenance = await seedOrgFixture({ n: 2 })
  const key = WITNESS_KEYS.a1_zoghby
  const personId = witnessPersonId(key)

  await seedPersonFixture({
    id: personId,
    nameAr: 'حسام الزغبي',
    nameEn: 'Hussam Al-Zoghby',
    masterJobNumber: A1_JOB_NUMBER,
    nationalId: '9990000001',
    nationalityId: lookups.nationalityIds[0],
    status: 'active',
  })

  const contract = await seedContractFixture({
    id: witnessContractId(key, 1),
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    isPrimary: true,
  })

  // seedPersonFixture already wrote the internal_reference chain; the other three are
  // the ones A1 turns on, each in its own scope.
  const internalReference = witnessIdentifierId(key, 'internal_reference')
  await ownerPool().query(
    'UPDATE person_identifier SET id = $2 WHERE person_id = $1 AND kind = $3',
    [personId, internalReference, 'internal_reference'],
  )

  const clientBadge = await seedIdentifierFixture({
    id: witnessIdentifierId(key, 'client_badge'),
    personId,
    kind: 'client_badge',
    value: A1_CLIENT_BADGE,
    scopeDeviceSerial: A1_ATTARAT_DEVICE,
  })

  const biotime = await seedIdentifierFixture({
    id: witnessIdentifierId(key, 'biotime_id'),
    personId,
    kind: 'biotime_id',
    value: A1_BIOTIME_ID,
    scopeDeviceSerial: null,
    scopeSiteId: maintenance.siteId,
  })

  const statement = await seedIdentifierFixture({
    id: witnessIdentifierId(key, 'statement_serial'),
    personId,
    kind: 'statement_serial',
    value: `ST-${A1_JOB_NUMBER}`,
    scopeDeviceSerial: null,
  })

  return {
    personId,
    jobNumber: A1_JOB_NUMBER,
    contractId: contract.id,
    identifierIds: {
      internalReference,
      clientBadge: clientBadge.id,
      biotimeId: biotime.id,
      statementSerial: statement.id,
    },
    attaratDeviceSerial: A1_ATTARAT_DEVICE,
    clientBadge: A1_CLIENT_BADGE,
    biotimeId: A1_BIOTIME_ID,
    maintenanceSiteId: maintenance.siteId,
    siteId: org.siteId,
  }
}

export type AtwilFixture = {
  personId: string
  siteId: string
  departmentId: string
  jobTitleIds: readonly [string, string]
  /** Live in May: `[1.2500, 2.2500]` against `jobTitleIds` in the same order. */
  mayContractIds: readonly [string, string]
  /** The successors from `A2_SWAP_ON`, carrying the SWAPPED rates. */
  julyContractIds: readonly [string, string]
  mayRates: typeof A2_MAY_RATES
  julyRates: typeof A2_JULY_RATES
  swapOn: string
}

/**
 * **A2 — عتويل علي سالم, two live contracts and the July rate swap (س53).**
 *
 * Two contracts at one site with DIFFERENT titles, which is legal and normal: the
 * exclusion constraint rejects only a same-(site, department, title) overlap. The
 * rates swap between May and July as SUCCESSOR ROWS — the May pair closed at
 * `A2_SWAP_ON`, the July pair opened there, half-open so the two share zero days —
 * because the source sheet claimed 2.25 for both and only the dated rows can say
 * which rate applied when.
 */
export async function witnessAtwil(options: WitnessOptions = {}): Promise<AtwilFixture> {
  const { org, lookups } = await witnessWorld(options)
  const key = WITNESS_KEYS.a2_atwil
  const personId = witnessPersonId(key)

  await seedPersonFixture({
    id: personId,
    nameAr: 'عتويل علي سالم',
    masterJobNumber: '82401',
    nationalId: '9990000002',
    nationalityId: lookups.nationalityIds[0],
  })

  const mayContractIds = [witnessContractId(key, 1), witnessContractId(key, 2)] as const
  const julyContractIds = [witnessContractId(key, 3), witnessContractId(key, 4)] as const

  for (const [index, contractId] of mayContractIds.entries()) {
    await seedContractFixture({
      id: contractId,
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[index] ?? lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[index] ?? lookups.gradeIds[0],
      attendanceType: 'شفتات',
      payRateKind: 'hourly',
      payRate: A2_MAY_RATES[index] ?? A2_MAY_RATES[0],
      effectiveFrom: A2_EFFECTIVE_FROM,
      effectiveTo: A2_SWAP_ON,
      status: 'ended',
      isPrimary: false,
    })
  }

  for (const [index, contractId] of julyContractIds.entries()) {
    await seedContractFixture({
      id: contractId,
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[index] ?? lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[index] ?? lookups.gradeIds[0],
      attendanceType: 'شفتات',
      payRateKind: 'hourly',
      payRate: A2_JULY_RATES[index] ?? A2_JULY_RATES[0],
      effectiveFrom: A2_SWAP_ON,
      supersedesContractId: mayContractIds[index] ?? mayContractIds[0],
    })
  }

  return {
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleIds: lookups.jobTitleIds,
    mayContractIds,
    julyContractIds,
    mayRates: A2_MAY_RATES,
    julyRates: A2_JULY_RATES,
    swapOn: A2_SWAP_ON,
  }
}

export type MashaqbehFixture = {
  personId: string
  siteId: string
  /** «التعبئة» — the org's open department, where the monthly contract lives. */
  packingDepartmentId: string
  /** «الشافطة» — a second OPEN department this builder adds, for the daily contract. */
  suctionDepartmentId: string
  monthlyContractId: string
  dailyContractId: string
}

/**
 * **A3 — زيد المشاقبة, monthly and daily at one client, simultaneously.**
 *
 * Mixed attendance types on one person, in two departments of one site, both live on
 * the same day. `ContractCohortSource` must yield two vectors with the same
 * `person_id`; a schema that forced one contract per person would have made the
 * customer's two files impossible to reconcile, which is what actually happened.
 */
export async function witnessMashaqbeh(options: WitnessOptions = {}): Promise<MashaqbehFixture> {
  const { org, lookups } = await witnessWorld(options)
  const key = WITNESS_KEYS.a3_mashaqbeh
  const personId = witnessPersonId(key)
  const suctionDepartmentId = fixtureId('DEPTS', 1)

  await ownerPool().query(
    `INSERT INTO department
       (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, $4, 'الشافطة', $5::date, $6)
     ON CONFLICT DO NOTHING`,
    [
      suctionDepartmentId,
      org.legalEntityId,
      org.siteId,
      `DEP-${org.siteCode.slice(-2)}-S`,
      org.validFrom,
      FIXTURE_ACTOR,
    ],
  )

  await seedPersonFixture({
    id: personId,
    nameAr: 'زيد المشاقبة',
    masterJobNumber: '82402',
    nationalId: '9990000003',
    nationalityId: lookups.nationalityIds[0],
  })

  const monthly = await seedContractFixture({
    id: witnessContractId(key, 1),
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: DEFAULT_MONTHLY_RATE,
    isPrimary: true,
  })

  const daily = await seedContractFixture({
    id: witnessContractId(key, 2),
    personId,
    siteId: org.siteId,
    departmentId: suctionDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: DEFAULT_DAILY_RATE,
  })

  return {
    personId,
    siteId: org.siteId,
    packingDepartmentId: org.openDepartmentId,
    suctionDepartmentId,
    monthlyContractId: monthly.id,
    dailyContractId: daily.id,
  }
}

export type CrossSiteFixture = {
  personIds: readonly string[]
  /** The site the four are BILLED at. */
  billedSiteId: string
  /** Another client's site entirely — where they are PAID from. */
  paidSiteId: string
  billedClientId: string
  paidClientId: string
  billedContractIds: readonly string[]
  paidContractIds: readonly string[]
}

/**
 * **A4 — four «M» persons, billed here and paid there.**
 *
 * Each holds a live contract at the first client's site AND a live contract at a
 * second client's site. Nothing in the schema forces one site per person, and this is
 * the fixture that proves it: the July Cementra sheet listed four men who were simply
 * absent from that payroll because their money came from somewhere else.
 */
export async function witnessCrossSite(
  options: WitnessOptions & { otherOrg?: OrgFixture } = {},
): Promise<CrossSiteFixture> {
  const { org, lookups } = await witnessWorld(options)
  const otherOrg = options.otherOrg ?? (await seedOrgFixture({ n: 2 }))
  const personIds: string[] = []
  const billedContractIds: string[] = []
  const paidContractIds: string[] = []

  for (let index = 1; index <= 4; index += 1) {
    const key = `${WITNESS_KEYS.a4_cross_site}:${index}`
    const personId = witnessPersonId(key)
    personIds.push(personId)

    await seedPersonFixture({
      id: personId,
      nameAr: `م. عامل ${index}`,
      masterJobNumber: String(82409 + index),
      nationalId: `99900000${String(9 + index).padStart(2, '0')}`,
      nationalityId: lookups.nationalityIds[0],
    })

    const billed = await seedContractFixture({
      id: witnessContractId(key, 1),
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      billingTitleId: lookups.billingTitleId,
      billingRate: DEFAULT_BILLING_RATE,
      isPrimary: true,
    })
    billedContractIds.push(billed.id)

    const paid = await seedContractFixture({
      id: witnessContractId(key, 2),
      personId,
      siteId: otherOrg.siteId,
      departmentId: otherOrg.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: DEFAULT_DAILY_RATE,
    })
    paidContractIds.push(paid.id)
  }

  return {
    personIds,
    billedSiteId: org.siteId,
    paidSiteId: otherOrg.siteId,
    billedClientId: org.clientId,
    paidClientId: otherOrg.clientId,
    billedContractIds,
    paidContractIds,
  }
}

export type AmmoushPairFixture = {
  personIds: readonly [string, string]
  contractIds: readonly [string, string]
  /** ONE string, two men. */
  nameAr: string
  nationalIds: readonly [string, string]
  jobNumbers: readonly [string, string]
}

/**
 * **A5 — سامي العموش twice: the identical name string on two different men.**
 *
 * Distinct job numbers, distinct national ids, one name. The merge scanner must
 * propose NOTHING for this pair: `merge_candidate.matched_on` has no `name` member and
 * the database refuses to record one, so a scorer that used name similarity could not
 * even write down its reason (INV-8). The other half of the case is that a name-keyed
 * join made the second row invisible to the totals — hence both men hold a live
 * contract, so `GET /persons?q=` has two rows to count.
 */
export async function witnessAmmoushPair(
  options: WitnessOptions = {},
): Promise<AmmoushPairFixture> {
  const { org, lookups } = await witnessWorld(options)
  const keys = [`${WITNESS_KEYS.a5_ammoush}:1`, `${WITNESS_KEYS.a5_ammoush}:2`] as const
  const personIds = [witnessPersonId(keys[0]), witnessPersonId(keys[1])] as const
  const jobNumbers = ['82420', '82421'] as const
  const nationalIds = ['9990000020', '9990000021'] as const
  const contractIds = [witnessContractId(keys[0], 1), witnessContractId(keys[1], 1)] as const

  for (const [index, personId] of personIds.entries()) {
    await seedPersonFixture({
      id: personId,
      nameAr: A5_NAME_AR,
      masterJobNumber: jobNumbers[index] ?? jobNumbers[0],
      nationalId: nationalIds[index] ?? nationalIds[0],
      nationalityId: lookups.nationalityIds[0],
    })
    await seedContractFixture({
      id: contractIds[index] ?? contractIds[0],
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      isPrimary: true,
    })
  }

  return { personIds, contractIds, nameAr: A5_NAME_AR, nationalIds, jobNumbers }
}

export type ScaffolderFixture = {
  personId: string
  /** The row live before the memo, at the OLD rate. */
  contractId: string
  /** Present only when `withSuccessor` was asked for; `amend` is what normally creates it. */
  successorContractId: string | null
  scaffolderTitleId: string
  /** «فني سقايل من 29-4» — the memo date. */
  memoDate: string
  /** `memo_date + 1 day`: DD-9 pays the memo day at the OLD rate. */
  effectiveFrom: string
}

/**
 * **A8 — «فني سقايل من 29-4», the effective-dated title change.**
 *
 * Seeds the ORIGINAL row only by default, because the gate's assertion is that `amend`
 * produces the split: memo 29-4 ⇒ old rate through 04-29, new rate from 04-30, and the
 * two rows share zero days under `[from, to)`. A spec about the as-of WALK rather than
 * about amending passes `withSuccessor: true` and gets both rows already split.
 */
export async function witnessScaffolder(
  options: WitnessOptions & { withSuccessor?: boolean } = {},
): Promise<ScaffolderFixture> {
  const { org, lookups } = await witnessWorld(options)
  const key = WITNESS_KEYS.a8_scaffolder
  const personId = witnessPersonId(key)
  const scaffolderTitleId = fixtureId('JBTT', 3)
  const contractId = witnessContractId(key, 1)

  await ownerPool().query(
    `INSERT INTO job_title (id, legal_entity_id, code, name_ar, is_billing_title, created_by)
     VALUES ($1, $2, 'JT-SCF', $3, false, $4)
     ON CONFLICT DO NOTHING`,
    [scaffolderTitleId, org.legalEntityId, A8_JOB_TITLE_NAME, FIXTURE_ACTOR],
  )

  await seedPersonFixture({
    id: personId,
    nameAr: 'عامل السقالات',
    masterJobNumber: '82440',
    nationalId: '9990000040',
    nationalityId: lookups.nationalityIds[0],
  })

  await seedContractFixture({
    id: contractId,
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '30.0000',
    effectiveTo: options.withSuccessor ? A8_EFFECTIVE_FROM : null,
    status: options.withSuccessor ? 'ended' : 'active',
    isPrimary: !options.withSuccessor,
  })

  let successorContractId: string | null = null
  if (options.withSuccessor) {
    successorContractId = witnessContractId(key, 2)
    await seedContractFixture({
      id: successorContractId,
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: scaffolderTitleId,
      gradeId: null,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      effectiveFrom: A8_EFFECTIVE_FROM,
      supersedesContractId: contractId,
      isPrimary: true,
    })
  }

  return {
    personId,
    contractId,
    successorContractId,
    scaffolderTitleId,
    memoDate: A8_MEMO_DATE,
    effectiveFrom: A8_EFFECTIVE_FROM,
  }
}

export type NooreddinFixture = {
  personId: string
  contractId: string
  overrideId: string
  reasonCodeId: string
  /** What the contract says: `'40.0000'` a day. */
  contractRate: string
  /** What the hand-written sheet paid: `'20.0000'`. */
  appliedRate: string
}

/**
 * **A9 — نورالدين احمد (r418): contract rate 40, hand-paid 20 (س59).**
 *
 * The deviation is an OVERRIDE against the contract, never an edit of it. The contract
 * row is left untouched on purpose — `PUT /contracts/{id}` with `pay_rate = 20` and no
 * effective date must be REFUSED, and that assertion needs an unchanged row to be
 * about. `money_effect` stays NULL: the −313.33 is phase 5's arithmetic, not this
 * phase's (gate.md row A9).
 *
 * `status` defaults to `approved` rather than `applied` because the 0009 trigger writes
 * an `exception_ledger_entry` on the transition INTO `applied`, and a fixture that
 * silently produced ledger rows would corrupt every count taken over that table.
 */
export async function witnessNooreddin(
  options: WitnessOptions & { overrideStatus?: 'proposed' | 'approved' } = {},
): Promise<NooreddinFixture> {
  const { org, lookups } = await witnessWorld(options)
  const key = WITNESS_KEYS.a9_nooreddin
  const personId = witnessPersonId(key)
  const overrideId = fixtureId('DEVN', 1)
  const status = options.overrideStatus ?? 'approved'
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'RATE_DEVIATION' })

  await seedPersonFixture({
    id: personId,
    nameAr: 'نورالدين احمد',
    masterJobNumber: '82450',
    nationalId: '9990000050',
    nationalityId: lookups.nationalityIds[0],
  })

  const contract = await seedContractFixture({
    id: witnessContractId(key, 1),
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: A9_CONTRACT_RATE,
    isPrimary: true,
  })

  await ownerPool().query(
    `INSERT INTO "override"
       (id, legal_entity_id, subject_ref, computed_value, applied_value, reason_code_id, note,
        status, proposed_by, approved_by, approved_at)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, $8, $9,
             CASE WHEN $8 = 'approved' THEN $10 ELSE NULL END,
             CASE WHEN $8 = 'approved' THEN now() ELSE NULL END)`,
    [
      overrideId,
      org.legalEntityId,
      JSON.stringify({ entity: 'employment_contract', id: contract.id, field: 'pay_rate' }),
      JSON.stringify({ pay_rate: A9_CONTRACT_RATE }),
      JSON.stringify({ pay_rate: A9_APPLIED_RATE }),
      reasonCodeId,
      'الكشف اليدوي دفع 20 بدل 40',
      status,
      'fixture-proposer',
      'fixture-approver',
    ],
  )

  return {
    personId,
    contractId: contract.id,
    overrideId,
    reasonCodeId,
    contractRate: A9_CONTRACT_RATE,
    appliedRate: A9_APPLIED_RATE,
  }
}

export type RajabFixture = {
  personId: string
  contractId: string
  tagId: string
  tagMembershipId: string | null
  hireDate: string
  /** The Tadamon sheet's string, with the date living inside the name. */
  rawName: string
  tagNameAr: string
}

/**
 * **A10 — رجب عبد الحميد: a hire date that lived inside the name string.**
 *
 * The person is seeded with the CLEAN name and `hire_date = 2026-06-10`; `rawName` is
 * the sheet's original, exported so the 422 test can post it and assert the error
 * points at `hire_date` — the field the value belongs in. «يوجد بصمة» is a CONTRACT
 * tag, because a person with two contracts is annotated differently on each.
 */
export async function witnessRajab(options: WitnessOptions = {}): Promise<RajabFixture> {
  const { org, lookups } = await witnessWorld(options)
  const key = WITNESS_KEYS.a10_rajab
  const personId = witnessPersonId(key)

  await seedPersonFixture({
    id: personId,
    nameAr: 'رجب عبد الحميد سليمان',
    masterJobNumber: '82460',
    nationalId: '9990000060',
    nationalityId: lookups.nationalityIds[0],
    hireDate: A10_HIRE_DATE,
  })

  const contract = await seedContractFixture({
    id: witnessContractId(key, 1),
    personId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    effectiveFrom: A10_HIRE_DATE,
    isPrimary: true,
  })

  const tag = await seedTagFixture({
    n: 1,
    code: 'HAS_FINGERPRINT',
    nameAr: A10_CONTRACT_TAG_NAME,
    appliesTo: ['contract'],
    subjectKind: 'contract',
    subjectRef: contract.id,
    validFrom: A10_HIRE_DATE,
  })

  return {
    personId,
    contractId: contract.id,
    tagId: tag.tagId,
    tagMembershipId: tag.membershipId,
    hireDate: A10_HIRE_DATE,
    rawName: A10_RAW_NAME,
    tagNameAr: A10_CONTRACT_TAG_NAME,
  }
}

export type TraineesFixture = {
  personIds: readonly [string, string]
  contractIds: readonly [string, string]
  disbursementIds: readonly [string, string]
  trainingTitleId: string
  /** Half-open: the first day NOT covered. See the note on `A7_EFFECTIVE_TO`. */
  effectiveTo: string
}

/**
 * **A7 — سامر and علاء فواز on «تدريب التعبئة» (س47).**
 *
 * A trainee is a man with an ordinary contract on a job title, and that is the whole
 * of it: `information_schema` must contain nothing matching `trainee%` (FR-EMP-14). So
 * they carry `attendance_type = شهري`, `ss_enrolled = false`, cash disbursement, and a
 * closed contract — no entity, no flag, no special table.
 */
export async function witnessTrainees(
  options: WitnessOptions & { effectiveTo?: string } = {},
): Promise<TraineesFixture> {
  const { org, lookups } = await witnessWorld(options)
  const keys = [WITNESS_KEYS.a7_samer, WITNESS_KEYS.a7_alaa] as const
  const personIds = [witnessPersonId(keys[0]), witnessPersonId(keys[1])] as const
  const contractIds = [witnessContractId(keys[0], 1), witnessContractId(keys[1], 1)] as const
  const names = ['سامر فواز', 'علاء فواز'] as const
  const effectiveTo = options.effectiveTo ?? A7_EFFECTIVE_TO
  const disbursementIds: string[] = []

  for (const [index, personId] of personIds.entries()) {
    await seedPersonFixture({
      id: personId,
      nameAr: names[index] ?? names[0],
      masterJobNumber: String(82430 + index),
      nationalId: `99900000${String(30 + index)}`,
      nationalityId: lookups.nationalityIds[0],
      ssEnrolled: false,
    })

    await seedContractFixture({
      id: contractIds[index] ?? contractIds[0],
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.trainingTitleId,
      gradeId: null,
      contractTypeId: lookups.contractTypeIds[1],
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '300.0000',
      effectiveTo,
      status: 'ended',
    })

    const disbursement = await seedDisbursementFixture({
      id: fixtureId('DSBM', 30 + index),
      personId,
      channel: 'cash',
      bankId: null,
    })
    disbursementIds.push(disbursement.id)
  }

  return {
    personIds,
    contractIds,
    disbursementIds: [
      given(disbursementIds[0], undefined, 'trainee disbursement'),
      given(disbursementIds[1], undefined, 'trainee disbursement'),
    ],
    trainingTitleId: lookups.trainingTitleId,
    effectiveTo,
  }
}

// -------------------------------------------------------- A6, at bulk scale

export type MobilizationBatchFixture = {
  batchId: string
  siteId: string
  workPackageId: string
  departmentId: string
  rowCount: number
  /** Rows the preview calls `new_person`. */
  newPersonCount: number
  /** Rows the preview calls `duplicate_candidate` — a shared national id, a new spelling. */
  duplicateCount: number
  /** The hash `POST …/commit` must echo; a different one is a 409 `PreviewStale`. */
  previewHash: string
  /** The men already in the population whose national ids the variant rows repeat. */
  existingPersonIds: readonly string[]
}

export type MobilizationBatchOptions = WitnessOptions & {
  rows?: number
  duplicates?: number
  siteId?: string
  workPackageId?: string
  departmentId?: string
  jobTitleId?: string
  gradeId?: string | null
  submittedBy?: string
  status?: MobilizationBatchStatus
}

/**
 * **A6 — the 456-row shutdown batch: 452 real men and four spellings.**
 *
 * The whole batch goes in as ONE `INSERT … SELECT unnest(...)`, because this builder
 * runs in a `beforeEach` and 456 round trips there would dominate the suite.
 *
 * The four duplicates are not near-misses of each other: each shares a NATIONAL ID
 * with a man already in the population and differs only in spelling. That is what
 * makes the case a test of matching-by-id — name similarity may ANNOTATE a
 * `duplicate_candidate` row and may never decide one (INV-8), and the four extras in
 * the real shutdown were found by hand, months later, in an advances aggregation.
 */
export async function mobilizationBatchFixture(
  options: MobilizationBatchOptions = {},
): Promise<MobilizationBatchFixture> {
  const { org, lookups } = await witnessWorld(options)
  const batchId = fixtureId('MBAT', 1)
  const rowCount = options.rows ?? A6_BATCH_ROWS
  const duplicateCount = options.duplicates ?? A6_DUPLICATE_VARIANTS
  const newPersonCount = rowCount - duplicateCount
  const siteId = options.siteId ?? org.siteId
  const workPackageId = options.workPackageId ?? org.workPackageId
  const departmentId = options.departmentId ?? org.openDepartmentId
  const jobTitleId = options.jobTitleId ?? lookups.jobTitleIds[0]
  const gradeId = options.gradeId === undefined ? lookups.gradeIds[0] : options.gradeId

  // The corpus arithmetic, asserted rather than assumed: a caller who changes `rows`
  // and forgets `duplicates` gets a named failure instead of a batch that is quietly
  // no longer case A6.
  if (rowCount === A6_BATCH_ROWS && newPersonCount !== A6_TRUE_PERSONS) {
    throw new Error(`A6 is ${A6_TRUE_PERSONS} men in ${A6_BATCH_ROWS} rows, not ${newPersonCount}`)
  }

  const existingPersonIds: string[] = []
  const duplicateNationalIds: string[] = []
  for (let index = 1; index <= duplicateCount; index += 1) {
    const nationalId = `997000000${index}`
    const person = await seedPersonFixture({
      id: fixtureId('MVAR', index),
      nameAr: `محمد العبد الله ${index}`,
      masterJobNumber: String(84000 + index),
      nationalId,
      nationalityId: lookups.nationalityIds[0],
    })
    existingPersonIds.push(person.id)
    duplicateNationalIds.push(nationalId)
  }

  const rowNumbers: number[] = []
  const namesAr: string[] = []
  const nationalIds: string[] = []
  const outcomes: MobilizationOutcome[] = []
  const candidatePersonIds: Array<string | null> = []

  for (let rowNo = 1; rowNo <= rowCount; rowNo += 1) {
    const duplicateIndex = rowNo - newPersonCount
    const isDuplicate = duplicateIndex > 0
    rowNumbers.push(rowNo)
    namesAr.push(
      isDuplicate
        ? `محمد عبدالله ${duplicateIndex}` // the same man, spelled without the space
        : `عامل مباشرة ${String(rowNo).padStart(3, '0')}`,
    )
    nationalIds.push(
      isDuplicate
        ? (duplicateNationalIds[duplicateIndex - 1] ?? '')
        : `996${String(rowNo).padStart(7, '0')}`,
    )
    outcomes.push(isDuplicate ? 'duplicate_candidate' : 'new_person')
    candidatePersonIds.push(isDuplicate ? (existingPersonIds[duplicateIndex - 1] ?? null) : null)
  }

  const preview = {
    counts: {
      new_person: newPersonCount,
      matched_existing: 0,
      duplicate_candidate: duplicateCount,
      invalid: 0,
    },
    duplicate_rows: rowNumbers.slice(newPersonCount),
  }
  const previewHash = createHash('sha256').update(JSON.stringify(preview)).digest('hex')

  await ownerPool().query(
    `INSERT INTO mobilization_batch
       (id, site_id, work_package_id, department_id, submitted_by, status, preview, preview_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      batchId,
      siteId,
      workPackageId,
      departmentId,
      options.submittedBy ?? FIXTURE_ACTOR,
      options.status ?? 'previewed',
      JSON.stringify(preview),
      previewHash,
    ],
  )

  await ownerPool().query(
    `INSERT INTO mobilization_row
       (batch_id, row_no, name_ar, national_id, job_title_id, grade_id, daily_rate, start_date,
        outcome, candidate_person_id)
     SELECT $1, r.row_no, r.name_ar, r.national_id, $2, $3, $4::numeric, $5::date, r.outcome,
            r.candidate_person_id
       FROM unnest($6::int[], $7::text[], $8::text[], $9::text[], $10::text[])
            AS r(row_no, name_ar, national_id, outcome, candidate_person_id)`,
    [
      batchId,
      jobTitleId,
      gradeId,
      DEFAULT_DAILY_RATE,
      org.validFrom,
      rowNumbers,
      namesAr,
      nationalIds,
      outcomes,
      candidatePersonIds,
    ],
  )

  return {
    batchId,
    siteId,
    workPackageId,
    departmentId,
    rowCount,
    newPersonCount,
    duplicateCount,
    previewHash,
    existingPersonIds,
  }
}
