/**
 * `pnpm db:seed`, phase-1 half — the business the phase-0 seed left empty.
 *
 * Signatures fixed in P1-T01 so the gate specs had something to import and so a red
 * test said "P1-T11 has not run" rather than "module not found"; the bodies landed in
 * P1-T11 and live in the modules beside this one, one per loader.
 *
 * What it must load, in dependency order (phase-1 spec §6, read alongside
 * `packages/seed-data`):
 *
 *   1. org           — `CLIENTS` → `client` + one `commercial_contract` each; `SITES` →
 *                      `site` (SHD is a site of CL-01) + `department` rows from
 *                      `site.departments`, opened at the contract's `valid_from`, with
 *                      TWO Cementra departments seeded CLOSED so the dated entity is
 *                      exercised by the seed and not only by a test; `WORK_PACKAGES`.
 *   2. lookups       — nationalities, contract types (دائم · موسمي · مؤقت · تدريب),
 *                      banks WITH swift, allowance types, settlement categories,
 *                      non-labor kinds; `JOB_TITLES` → `job_title` + `grade` +
 *                      `job_title_grade_rate` (costRate/saleRate as hourly defaults);
 *                      the job title «تدريب التعبئة» that case A7 turns on.
 *   3. price lists   — `PRICE_LISTS` + `PRICE_ROWS` → `price_list` + `price_list_item`.
 *   4. persons       — `EMPLOYEES` (240) → `person`, `person_identifier`
 *                      (`internal_reference` = job number; each badge → `client_badge`
 *                      scoped to its device serial), `employment_contract` per contract
 *                      row, `person_disbursement_profile` from bank/iban/channel.
 *                      National ids stay blank for the 28 % the seed leaves blank — the
 *                      merge scanner has to work on a population where its strongest
 *                      signal is often missing, because that is the real one.
 *   5. witnesses     — the group-A people (`witnesses.ts`), on stable ids.
 *   6. duplicates    — `DUPLICATE_CANDIDATES` → `merge_candidate`, with any `matchedOn`
 *                      that is a NAME dropped rather than translated: the column has a
 *                      CHECK that would reject it, and that is the point (INV-8, A5).
 *   7. sightings     — `UNRESOLVED_BADGES` → `unresolved_badge_sighting`, status `open`.
 *   8. users         — the phase-0 accounts gain their `person_id` / `client_id` links;
 *                      U-171 (ممثل العميل) gains its `external_user_link` to CL-02 with
 *                      `reverify_due_at` 30 days out, which is also what makes the realm
 *                      law true of the seeded data (see 0105's header).
 *
 * Idempotent means IDENTICAL, not merely non-duplicating: `pnpm db:seed` twice leaves
 * the same rows with the same ids (`gates/p1/seed-idempotent.spec.ts`). Nothing here
 * calls `ulid()`; every id comes from `seedId(namespace, key)`.
 *
 * No parameter seeded in phase 1 is tagged `unconfirmed` — every DD that ships a default
 * belongs to a later phase's rule parameters, not to this reference data.
 */

import { loadDevices } from '../p3/devices.js'
import { loadLookups } from './lookups.js'
import { loadMergeCandidates, loadBadgeSightings } from './merge-and-sightings.js'
import { loadOrg } from './org.js'
import { loadPersons } from './persons.js'
import { loadPriceLists } from './price-lists.js'
import { loadPhase1ReasonCodes } from './reason-codes.js'
import { loadUserLinks } from './users.js'
import { loadWitnesses } from './witness-persons.js'

/** 1. `client`, `commercial_contract`, `site`, `department`, `work_package`. */
export async function seedOrg(): Promise<void> {
  await loadOrg()
}

/** 2. The six A-6 lookups plus job titles, grades and their effective-dated defaults. */
export async function seedLookups(): Promise<void> {
  await loadLookups()
}

/** 3. `price_list` and the billing title × grade × hour class matrix. */
export async function seedPriceLists(): Promise<void> {
  await loadPriceLists()
}

/** 4. The 240 synthetic persons with their identifiers, contracts and disbursement. */
export async function seedPersons(): Promise<void> {
  await loadPersons()
}

/** 5. The corpus witness persons of case group A (`witnesses.ts`). */
export async function seedWitnesses(): Promise<void> {
  await loadWitnesses()
}

/** 6. `merge_candidate` rows — never scored on a name. */
export async function seedMergeCandidates(): Promise<void> {
  await loadMergeCandidates()
}

/** 7. `unresolved_badge_sighting` rows for E-4, status `open`. */
export async function seedBadgeSightings(): Promise<void> {
  await loadBadgeSightings()
}

/** 8. Person and client links on the existing accounts, and the external rep's link row. */
export async function seedUserLinks(): Promise<void> {
  await loadUserLinks()
}

/**
 * 9. The reason codes phase 1's own sensitive actions need (P1-FIX-21). Not in
 * `packages/seed-data`, because they are not the customer's data: `person_merge.
 * reason_code_id` is NOT NULL and no seeded domain is a merge, so E-5's execute was wired
 * to a picker with nothing in it.
 */
export async function seedPhase1ReasonCodes(): Promise<void> {
  await loadPhase1ReasonCodes()
}

/**
 * The phase-1 seed, in dependency order. Called by `seedAll()` after the phase-0
 * reference load, because every table here points at `legal_entity`, `role` or
 * `site_profile`.
 *
 * Called TWICE per `runSeed()` in `gates/p1/seed-idempotent.spec.ts` (once inside
 * `seedAll()`, once by the spec itself) — which an idempotent seed does not notice.
 * Every statement below is `ON CONFLICT DO NOTHING` on a derived id, and every UPDATE
 * is guarded on the column still being NULL, so the second pass writes nothing and the
 * ids of the first survive.
 */
export async function seedPhase1(): Promise<void> {
  await seedOrg()
  // `device` (phase 3, migration 0304) sits HERE and not in phase 3's own loader, because
  // `person_identifier.scope_device_serial` gained its foreign key in 0304 (PD-115) and
  // `seedPersons()` below writes identifiers scoped to `ATR-DEV-01` and its siblings. The
  // devices point at sites, so they cannot come before `seedOrg()`; the identifiers point
  // at the devices, so they cannot come after `seedPersons()`. On a fresh database, any
  // other order fails the seed outright — which is how this line came to exist.
  await loadDevices()
  await seedLookups()
  await seedPriceLists()
  await seedPersons()
  await seedWitnesses()
  await seedMergeCandidates()
  await seedBadgeSightings()
  await seedUserLinks()
  await seedPhase1ReasonCodes()
}
