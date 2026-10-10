import { Money } from '@tajwal/contracts'
import { seedId } from '../ids.js'

/**
 * The derivation rules every phase-1 loader shares.
 *
 * IDEMPOTENT MEANS IDENTICAL, not merely non-duplicating (`index.ts`'s header, and
 * `gates/p1/seed-idempotent.spec.ts`'s third scenario, which empties the database and
 * re-seeds it from scratch to prove it). Nothing in this directory may call `ulid()`,
 * `crypto.randomUUID()`, `Math.random()` or `Date.now()`, and nothing may read an id
 * back out of a `RETURNING` clause: every id is `seedId(namespace, key)` over a key
 * taken from `packages/seed-data` — the client's own code, job number or contract
 * number — so a bookmark, a screenshot or a bug report naming حسام's person id still
 * resolves after `pnpm db:reset && pnpm db:seed`.
 *
 * The one-line functions below exist so the KEY is written once. Two loaders deriving
 * «the CEM site's id» from two different strings would produce two sites and no error
 * anywhere: the failure would surface, months later, as a foreign key pointing at a
 * site that has no employees.
 */

// ------------------------------------------------------------------ money

/**
 * A magnitude from `packages/seed-data` as the exact decimal string its NUMERIC column
 * stores. The prototype's data is JavaScript numbers because it was drawn before this
 * schema existed; this is the ONE boundary where they are converted, and it converts by
 * PARSING (`String(value)` → `Money.of`), never by arithmetic — `Money.of` rejects a
 * number outright and rejects any string carrying more decimals than the stated scale,
 * so a source value the schema cannot hold exactly fails the seed instead of being
 * silently rounded into it (INV-5, INV-6).
 */
export function decimal(value: number, scale: 2 | 4 = 4): string {
  return Money.of(String(value), scale).toString()
}

// -------------------------------------------------------------------- org

export const clientId = (code: string): string => seedId('client', code)
export const commercialContractId = (contractNo: string): string =>
  seedId('commercial_contract', contractNo)
export const siteId = (code: string): string => seedId('site', code)
/** Departments are dated per site; the historic code string remains a seed-local key. */
export const departmentId = (site: string, code: string): string =>
  seedId('department', `${site}:${code}`)
export const workPackageId = (code: string): string => seedId('work_package', code)

// ---------------------------------------------------------------- lookups

export const nationalityId = (code: string): string => seedId('nationality', code)
export const contractTypeId = (code: string): string => seedId('contract_type', code)
export const bankId = (code: string): string => seedId('bank', code)
export const exchangeHouseId = (code: string): string => seedId('exchange_house', code)
export const allowanceTypeId = (code: string): string => seedId('allowance_type', code)
export const settlementCategoryId = (code: string): string => seedId('settlement_category', code)
export const nonLaborKindId = (code: string): string => seedId('non_labor_kind', code)
export const jobTitleId = (code: string): string => seedId('job_title', code)
/** A grade belongs to a title (0102): «A» under two titles is two rows. */
export const gradeId = (titleCode: string, grade: string): string =>
  seedId('grade', `${titleCode}:${grade}`)
export const jobTitleGradeRateId = (titleCode: string, grade: string): string =>
  seedId('job_title_grade_rate', `${titleCode}:${grade}`)
export const priceListId = (code: string): string => seedId('price_list', code)
export const priceListItemId = (list: string, key: string): string =>
  seedId('price_list_item', `${list}:${key}`)

// ------------------------------------------------------------------ people

export const personId = (jobNumber: string): string => seedId('person', jobNumber)
export const personIdentifierId = (key: string): string => seedId('person_identifier', key)
export const employmentContractId = (code: string): string => seedId('employment_contract', code)
export const disbursementProfileId = (jobNumber: string): string =>
  seedId('person_disbursement_profile', jobNumber)
export const mergeCandidateId = (code: string): string => seedId('merge_candidate', code)
export const sightingId = (badge: string, device: string): string =>
  seedId('unresolved_badge_sighting', `${badge}:${device}`)
export const tagMembershipId = (tagCode: string, kind: string, ref: string): string =>
  seedId('tag_membership', `${tagCode}:${kind}:${ref}`)
export const overrideId = (key: string): string => seedId('override', key)

// ----------------------------------------------------- phase-0 back-references

/** `catalog.ts` keys the tag catalogue by position: `TAGS[0]` is `TAG-01`. */
export const tagId = (index: number): string =>
  seedId('tag', `TAG-${String(index + 1).padStart(2, '0')}`)
/** `catalog.ts` keys reason codes by the corpus code (`RC-07`). */
export const reasonCodeId = (code: string): string => seedId('reason_code', code)
/** `accounts.ts` keys the phase-0 accounts by the corpus user id (`U-171`). */
export const userAccountId = (userId: string): string => seedId('user_account', userId)
/** `site-profiles.ts` keys the four ready-made profiles by their code. */
export const siteProfileId = (code: string): string => seedId('site_profile', code)

// ----------------------------------------------------------- shared constants

/** The actor every seeded row is attributed to (PD-28: `'seed'` is a reserved actor). */
export const SEED_ACTOR = 'seed'
