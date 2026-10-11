import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ALLOWANCE_TYPES,
  BANKS,
  CLIENTS,
  DUPLICATE_CANDIDATES,
  EMPLOYEES,
  EXCHANGE_HOUSES,
  JOB_TITLES,
  NATIONALITIES,
  PRICE_LISTS,
  SITES,
  TAGS,
  UNRESOLVED_BADGES,
  USERS,
  WORK_PACKAGES,
} from '@tajwal/seed-data'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { seedPhase1 } from '../../../db/seed/p1/index.js'
import { clientId, tagId } from '../../../db/seed/p1/keys.js'
import { A1_JOB_NUMBER } from '../../../db/seed/p1/witnesses.js'
import { searchPersons } from '../../../src/kernel/identity/search.js'
import { buildScopeContext, type ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedSession } from '../../fixtures/p0/index.js'
import { TRAINING_JOB_TITLE_NAME } from '../../fixtures/p1/index.js'
import { businessTables, ownerPool, truncateAll } from '../../setup.js'

/**
 * Phase-1 exit gate, gate.md §2 — `api/test/gates/p1/seed-idempotent.spec.ts`,
 * "`pnpm db:seed` twice → identical counts".
 *
 * Red until P1-T11 implements `api/db/seed/p1/*`: `seedPhase1()` throws
 * "P1-T11 has not run" today, and every scenario here starts by calling it.
 *
 * **P1-T11 must also wire `seedPhase1()` into `seedAll()`** (`api/db/seed/index.ts`,
 * after step 11 — every phase-1 table points at `legal_entity`, `role` or
 * `site_profile`). It is deliberately NOT wired yet: a throwing seed inside `seedAll()`
 * would break `pnpm db:seed` for phase 0 and turn `gates/p0/seed-idempotent.spec.ts` red
 * for a reason that has nothing to do with phase 0. So this file composes the two halves
 * itself (`runSeed()` below) and the wiring lands with the implementation.
 *
 * This is the phase-1 SIBLING of `gates/p0/seed-idempotent.spec.ts`, not a copy of it.
 * That file owns the phase-0 reference load — roles, permissions, templates, the system
 * rule set, the four profiles — and its own reasoning about why identity matters
 * (a completeness report's `fix_link` carries a rule id; a developer's bookmark has to
 * survive a re-seed). Everything below is about the phase-1 half only, and it adds the
 * property phase 0 could not state:
 *
 *   1. re-seeding an already-seeded database  leaves identical counts and identical ids.
 *   2. seeding an EMPTY database twice        produces identical ids.
 *
 * (2) is not implied by (1), and it is the one that proves «nothing here calls `ulid()`»
 * (`api/db/seed/p1/index.ts`'s header). A seed that generates a random id and inserts it
 * `ON CONFLICT DO NOTHING` passes (1) forever: the second run's random id is thrown away
 * by the conflict, so the row keeps whatever the FIRST run happened to write. Only a
 * from-scratch re-run can tell a derived `seedId(namespace, key)` from a `ulid()` — and
 * a from-scratch re-run is what every developer does after `pnpm db:reset`, what CI does
 * on every branch, and what the demo machine did the week before the customer saw it.
 *
 * Asserting that property rather than grepping the source for `ulid` is deliberate: a
 * grep proves nobody has typed the word yet. `Math.random()`, `crypto.randomUUID()`,
 * `Date.now()` and an id read back from a `RETURNING` clause all defeat a grep and all
 * fail scenario (2).
 *
 * The last describe exists because a seed that inserts NOTHING satisfies every sentence
 * above perfectly. Its golden quantities come from `packages/seed-data` — the source the
 * seed reads — and from `api/db/seed/p1/index.ts`'s own §6 checklist, never from counting
 * what an implementation happened to insert. What each of those rows MEANS is asserted by
 * the case specs (`cases/a/*`); here they only keep the idempotency claim from being
 * vacuously true of an empty database.
 */

const MIGRATIONS = path.resolve(import.meta.dirname, '../../../db/migrations')

/** `CREATE TABLE <name>` at the start of a line — the DDL, never the prose around it. */
const CREATE_TABLE = /^CREATE TABLE (?:IF NOT EXISTS )?"?([a-z_]+)"?/gm

/**
 * The tables the phase-1 seed is responsible for filling, from the seed's own §6 list.
 * Named here rather than derived, because "the seed populated every table it scanned"
 * is satisfied by a seed that populates nothing at all.
 */
const REQUIRED_PHASE1_TABLES = [
  'client',
  'commercial_contract',
  'site',
  'department',
  'work_package',
  'nationality',
  'contract_type',
  'bank',
  'allowance_type',
  'settlement_category',
  'non_labor_kind',
  'job_title',
  'grade',
  'job_title_grade_rate',
  'price_list',
  'price_list_item',
  'person',
  'person_identifier',
  'employment_contract',
  'person_disbursement_profile',
  'merge_candidate',
  'unresolved_badge_sighting',
  'external_user_link',
]

/** The four contract types §6 names: «دائم · موسمي · مؤقت · تدريب». */
const CONTRACT_TYPES = ['دائم', 'موسمي', 'مؤقت', 'تدريب']

/**
 * Golden quantities, all derived from `packages/seed-data` rather than written down.
 * A literal would drift the day somebody adds a client; an expression cannot.
 */
const CORPUS = {
  clients: CLIENTS.length,
  sites: SITES.length,
  departments: SITES.reduce((total, site) => total + site.departments.length, 0),
  workPackages: WORK_PACKAGES.length,
  persons: EMPLOYEES.length,
  contracts: EMPLOYEES.reduce((total, employee) => total + employee.contracts.length, 0),
  badges: EMPLOYEES.reduce((total, employee) => total + employee.badges.length, 0),
  /** The 28 % with no national id — the population the merge scanner actually faces. */
  blankNationalIds: EMPLOYEES.filter((employee) => employee.nationalId === '').length,
  /** U-171, م. زياد حدادين — the one «ممثل العميل» in the phase-0 account list. */
  externalReps: USERS.filter((user) => user.role === 'ممثل العميل').length,
}

/**
 * The two accounts the scope assertion below turns on, named by the string a person
 * TYPES at the login box: `accounts.ts` writes the corpus user id into
 * `user_account.login`, so these are handles anybody can look up in `USERS` rather
 * than ids derived from a hash.
 *
 *   U-133  ريم الشوابكة, مدير الموارد البشرية — «كل المواقع», the account manual gate
 *          §3.1 logs in as.
 *   U-140  فادي النسور, محاسب فوترة — «العملاء 1–4», the one scope §6 spells out as a
 *          SET of clients, and so the one that can show a grant still narrowing.
 */
const HR_LOGIN = 'U-133'
const BILLING_LOGIN = 'U-140'

/**
 * The business date the register is read on: the corpus's own «today». `EMPLOYEES` is
 * generated from a 2026-08-26 seed and the account list's `lastSeen` stamps land that
 * same week, so every seeded contract is live here and every seeded grant has opened.
 * Fixed rather than `today()` on purpose — a `data_scope` row and an
 * `employment_contract` are both DATED, and an assertion that drifts with the wall
 * clock is one that starts failing on a morning when nobody changed anything.
 */
const REGISTER_AS_OF = '2026-08-26'

/**
 * One `pnpm db:seed`: phase 0's reference load, then phase 1's.
 *
 * Once P1-T11 wires `seedPhase1()` into `seedAll()` this runs the phase-1 half twice per
 * call — which an idempotent seed does not notice, and if it does, this file is exactly
 * where that has to be caught.
 */
async function runSeed(): Promise<void> {
  // **Seeded through phase 1 only (P3-FIX-03).** `seedAll()` grew a phase-3 step that loads a
  // full generated month; nine gate specs call the seed in a `beforeEach`, so each of them was
  // paying for every later phase once per case. This file reads phase-0 and phase-1 tables
  // exclusively. The narrowing DOES reach one assertion: the `businessTables()` comparison
  // below now sees `0 === 0` for phases 2 and 3, whose idempotency is owned by
  // `gates/p2/seed-idempotent.spec.ts` and `gates/p3/seed-idempotent.spec.ts`. Every
  // `REQUIRED_PHASE1_TABLES` floor still applies, so this file's own half cannot go vacuous.
  await seedThrough('p1')
  await seedPhase1()
}

/** Every table a phase-1 migration creates, read from the migrations themselves. */
async function phase1Tables(): Promise<string[]> {
  const files = (await readdir(MIGRATIONS)).filter((name) => /^01\d\d_.*\.sql$/.test(name))
  const tables: string[] = []
  for (const file of files.toSorted()) {
    const sql = await readFile(path.join(MIGRATIONS, file), 'utf8')
    for (const match of sql.matchAll(CREATE_TABLE)) {
      const table = match[1]
      if (table !== undefined) tables.push(table)
    }
  }
  return tables.toSorted()
}

/**
 * A table's primary key, read from the catalog rather than listed here — so
 * `price_list_item` (four columns), `mobilization_row` (two) and `external_user_link`
 * (`user_account_id`) are fingerprinted on their real identity and not skipped for not
 * having a column called `id`.
 */
async function primaryKeyColumns(table: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ name: string }>(
    `SELECT a.attname AS name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY a.attnum`,
    [table],
  )
  if (rows.length === 0) throw new Error(`${table} has no primary key — nothing to fingerprint`)
  return rows.map((row) => row.name)
}

async function rowCounts(tables: readonly string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of tables) {
    // `count(*)` is int8 and comes back from pg as a STRING; `-1` for a missing row so a
    // broken read can never coincide with a real count.
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${table}"`,
    )
    counts[table] = Number(rows[0]?.n ?? -1)
  }
  return counts
}

/** Every row's primary key, per table, ordered — the identity of the seeded world. */
async function keyFingerprint(tables: readonly string[]): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {}
  for (const table of tables) {
    const columns = await primaryKeyColumns(table)
    const projection = columns.map((column) => `"${column}"`).join(', ')
    const { rows } = await ownerPool().query<{ key: string }>(
      `SELECT concat_ws('|', ${projection}) AS key FROM "${table}" ORDER BY 1`,
    )
    fingerprint[table] = rows.map((row) => row.key)
  }
  return fingerprint
}

/** How many rows the fingerprint saw in total — the guard against a vacuous comparison. */
function fingerprintSize(fingerprint: Record<string, string[]>): number {
  return Object.values(fingerprint).reduce((total, keys) => total + keys.length, 0)
}

async function count(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, [...values])
  return Number(rows[0]?.n ?? -1)
}

/**
 * What a seeded login is, at the moment it asks a question: a real `session` row for
 * the account, then `buildScopeContext()` over it — the same two steps
 * `platform/http/session.guard.ts` performs on every request, reading the dated
 * `data_scope` rows that are live on `asOf` and nothing else.
 *
 * Deliberately NOT a hand-built `ScopeContext`. A literal `{scopes: [...]}` in a spec
 * is a statement about what the author believed the seed had granted, and believing it
 * is precisely how a database that granted nothing stayed green for a whole wave.
 */
async function contextOf(login: string): Promise<ScopeContext> {
  const { rows } = await ownerPool().query<{ id: string; realm: 'staff' | 'external' }>(
    'SELECT id, realm FROM user_account WHERE login = $1',
    [login],
  )
  const account = rows[0]
  if (!account) throw new Error(`the seed loaded no account with login ${login}`)
  return buildScopeContext(await seedSession(account.id, { realm: account.realm }), REGISTER_AS_OF)
}

/**
 * E-1's own read — `GET /persons`, first page — and the number its footer prints.
 * `total_row_count` is the whole SCOPED set (§2.7), not the page, which is why it is
 * the honest measure of «how much of the register does this login hold».
 */
async function registerCount(ctx: ScopeContext): Promise<number> {
  return (await searchPersons({ limit: 50, offset: 0 }, ctx)).total_row_count
}

describe('phase-1 gate · pnpm db:seed is idempotent', () => {
  it('leaves identical row counts when it runs twice', async () => {
    // Over EVERY business table, not only phase 1's: step 8 of the phase-1 seed reaches
    // back into phase 0's `user_account` to attach the person and client links, and a
    // second run that inserted an account instead of updating one would show up here
    // and nowhere else.
    const tables = await businessTables()
    await runSeed()
    const first = await rowCounts(tables)
    await runSeed()
    const second = await rowCounts(tables)

    expect(second).toEqual(first)
    for (const table of REQUIRED_PHASE1_TABLES) {
      expect(first[table], `${table} should be seeded`).toBeGreaterThan(0)
    }
  })

  it('reuses every phase-1 id rather than deleting and re-inserting the rows', async () => {
    // The property counts cannot see. A seed that truncates and reloads keeps its counts
    // exactly and still breaks the world: every foreign key in the estate, every screen
    // deep link, every `fix_link` in a completeness report and every id in a bug report
    // is pointing at a row that no longer exists — and nothing fails, it just resolves to
    // nothing. `gates/p0/seed-idempotent.spec.ts` argues this at length for phase 0; the
    // phase-1 half has more to lose, because a person id is what a screenshot, an F3
    // lookup and a merge audit trail all quote.
    const tables = await phase1Tables()
    await runSeed()
    const before = await keyFingerprint(tables)
    await runSeed()
    const after = await keyFingerprint(tables)

    expect(fingerprintSize(before), 'the seed must actually have loaded something').toBeGreaterThan(
      CORPUS.persons,
    )
    expect(after).toEqual(before)
  })

  it('derives every id: seeding an EMPTY database twice produces the same ids', async () => {
    // The `ulid()` test, stated as a property rather than as a grep (see the header).
    // `truncateAll()` empties every business table and preserves `legal_entity`, which
    // migration 0003 owns — so the second pass is a genuine `pnpm db:reset && db:seed`,
    // the thing every developer and every CI branch does.
    //
    // The fingerprint is taken over PHASE-1 tables only, so a phase-0 id that was not
    // derived would fail phase 0's gate rather than confusing this one.
    const tables = await phase1Tables()
    await runSeed()
    const first = await keyFingerprint(tables)

    await truncateAll()
    expect(fingerprintSize(await keyFingerprint(tables)), 'truncation should empty them').toBe(0)

    await runSeed()
    const second = await keyFingerprint(tables)

    expect(fingerprintSize(first)).toBeGreaterThan(CORPUS.persons)
    expect(second).toEqual(first)
  })

  it('fingerprints every table a phase-1 migration created', async () => {
    // Green today, and it is what keeps the two scenarios above honest: they assert over
    // whatever `phase1Tables()` returns, so a scan that quietly returned nothing would
    // make both of them pass against an empty comparison. This is the scan's own test.
    //
    // It fails when: a 01xx migration adds a table the scan's regex cannot see (a
    // `CREATE TABLE` indented, or split across lines), when a table is renamed out from
    // under the required list, or when the glob stops matching the phase-1 migrations.
    // Verified by sabotage while writing: pointing the glob at `00xx` fails the first
    // assertion, and a required table that no migration creates fails the second.
    const scanned = await phase1Tables()
    const existing = new Set(await businessTables())

    expect(
      scanned.filter((table) => !existing.has(table)),
      'scanned out of the migrations but absent from the database',
    ).toEqual([])
    expect(
      REQUIRED_PHASE1_TABLES.filter((table) => !scanned.includes(table)),
      'tables the phase-1 seed must fill that the scan never found',
    ).toEqual([])
  })
})

describe('phase-1 gate · what the phase-1 seed loads (spec §6)', () => {
  beforeEach(async () => {
    await runSeed()
  })

  it('loads the org skeleton — clients, contracts, sites, dated departments, packages', async () => {
    expect(await count('SELECT count(*)::text AS n FROM client')).toBe(CORPUS.clients)
    expect(await count('SELECT count(*)::text AS n FROM site')).toBe(CORPUS.sites)
    expect(await count('SELECT count(*)::text AS n FROM work_package')).toBe(CORPUS.workPackages)

    // At least one contract per client (§6: «`CLIENTS` → `client` + one
    // `commercial_contract` each»). More is legitimate — a renewal is a SUCCESSOR row
    // (0101), and two of the corpus clients are «قيد التجديد».
    expect(
      await count('SELECT count(*)::text AS n FROM commercial_contract'),
    ).toBeGreaterThanOrEqual(CORPUS.clients)

    // Every department the corpus lists, including the closed ones: a closed department
    // KEEPS its row (`closed_on`, never a DELETE — INV-10, A-2).
    expect(await count('SELECT count(*)::text AS n FROM department')).toBeGreaterThanOrEqual(
      CORPUS.departments,
    )
    expect(
      await count('SELECT count(*)::text AS n FROM department WHERE closed_on IS NOT NULL'),
      '§6 seeds two Cementra departments closed, so the dated entity is exercised by the ' +
        'seed and not only by a test',
    ).toBeGreaterThanOrEqual(2)
  })

  it('loads the catalogue: the six lookups, the titles, the grades and their rates', async () => {
    expect(await count('SELECT count(*)::text AS n FROM nationality')).toBeGreaterThanOrEqual(
      NATIONALITIES.length,
    )
    expect(await count('SELECT count(*)::text AS n FROM allowance_type')).toBeGreaterThanOrEqual(
      ALLOWANCE_TYPES.length,
    )
    expect(await count('SELECT count(*)::text AS n FROM settlement_category')).toBeGreaterThan(0)
    expect(await count('SELECT count(*)::text AS n FROM non_labor_kind')).toBeGreaterThan(0)

    const { rows: tags } = await ownerPool().query<{ id: string; name_ar: string }>(
      'SELECT id, name_ar FROM tag ORDER BY id',
    )
    expect(tags).toEqual(
      TAGS.map((tag, index) => ({ id: tagId(index), name_ar: tag.name })).toSorted((a, b) => a.id.localeCompare(b.id)),
    )

    // §7-7 and FR-EMP-6: a bank is a LOOKUP WITH A SWIFT, never free text. A name typed
    // twice, two ways, is a payment file that bounces.
    expect(await count('SELECT count(*)::text AS n FROM bank')).toBe(BANKS.length)
    expect(
      await count("SELECT count(*)::text AS n FROM bank WHERE swift IS NULL OR swift = ''"),
      'a bank row with no SWIFT is the free-text bank name wearing a lookup’s clothes',
    ).toBe(0)

    const { rows: types } = await ownerPool().query<{ name_ar: string }>(
      'SELECT name_ar FROM contract_type',
    )
    const seededTypes = types.map((row) => row.name_ar)
    expect(
      CONTRACT_TYPES.filter((name) => !seededTypes.includes(name)),
      'the four contract types §6 names',
    ).toEqual([])

    // JOB_TITLES plus «تدريب التعبئة», which case A7 turns on: a trainee is a man with an
    // ordinary contract on an ordinary title, so the title has to EXIST (FR-EMP-14, س47).
    expect(await count('SELECT count(*)::text AS n FROM job_title')).toBeGreaterThanOrEqual(
      JOB_TITLES.length + 1,
    )
    expect(
      await count('SELECT count(*)::text AS n FROM job_title WHERE name_ar = $1', [
        TRAINING_JOB_TITLE_NAME,
      ]),
    ).toBe(1)

    // A grade belongs to a title (0102: an LP welder at 40 and an HP welder at 80 are one
    // title at two grades), and the dated default rate is prefill only — never the number
    // a payslip reads (`title-rate-not-in-money-path.spec.ts`).
    expect(await count('SELECT count(*)::text AS n FROM grade')).toBeGreaterThanOrEqual(
      JOB_TITLES.length,
    )
    expect(
      await count('SELECT count(*)::text AS n FROM job_title_grade_rate'),
    ).toBeGreaterThanOrEqual(JOB_TITLES.length)
    expect(await count('SELECT count(*)::text AS n FROM price_list')).toBeGreaterThanOrEqual(
      PRICE_LISTS.length,
    )
    expect(await count('SELECT count(*)::text AS n FROM price_list_item')).toBeGreaterThan(0)
  })

  it('loads the population with its chains, contracts, disbursement and blank ids', async () => {
    // The 240 of `EMPLOYEES`, plus the corpus witnesses `seed-witnesses.spec.ts` counts.
    expect(await count('SELECT count(*)::text AS n FROM person')).toBeGreaterThanOrEqual(
      CORPUS.persons,
    )
    expect(
      await count('SELECT count(*)::text AS n FROM employment_contract'),
    ).toBeGreaterThanOrEqual(CORPUS.contracts)
    expect(
      await count('SELECT count(*)::text AS n FROM person_disbursement_profile'),
    ).toBeGreaterThanOrEqual(CORPUS.persons)

    // 0611: every exchange-house profile names a catalogue row, not a string. The seed
    // writes the id with the name; `linkSeededExchangeHouses()` is what repairs a
    // database seeded before the column existed, and a re-seed that skipped it would
    // leave the count at zero here while the names still read correctly on screen.
    expect(await count('SELECT count(*)::text AS n FROM exchange_house')).toBe(
      EXCHANGE_HOUSES.length,
    )
    expect(
      await count(
        'SELECT count(*)::text AS n FROM person_disbursement_profile ' +
          "WHERE channel = 'exchange_house' AND exchange_house_id IS NULL",
      ),
      'an exchange-house profile names its house in prose only',
    ).toBe(0)

    // §6: the job number is a `person_identifier(internal_reference)` as well as a column,
    // and every badge is a `client_badge` scoped to its device serial — so all four chains
    // are uniform and `resolve()` can follow any of them (spec §2.2, A1).
    expect(await count('SELECT count(*)::text AS n FROM person_identifier')).toBeGreaterThanOrEqual(
      CORPUS.persons + CORPUS.badges,
    )
    expect(
      await count(
        "SELECT count(*)::text AS n FROM person_identifier WHERE kind = 'client_badge' " +
          'AND scope_device_serial IS NULL',
      ),
      'a client badge with no device scope is the collision A1 is about, seeded in',
    ).toBe(0)

    // The 28 % with no national id, kept blank on purpose: the merge scanner has to work
    // on a population where its strongest signal is usually missing, because that is the
    // real one. A seed that invented an id for everybody would make E-5 and A6 look easy.
    expect(
      await count("SELECT count(*)::text AS n FROM person WHERE national_id IS NULL OR national_id = ''"),
    ).toBeGreaterThanOrEqual(CORPUS.blankNationalIds)
  })

  it('loads the merge candidates and the open badge sightings', async () => {
    // Never MORE than the corpus offers: a seed that invents candidates is a seed that
    // invents work for E-5. Possibly fewer — `matched_on` is closed at the schema
    // (`merge_candidate_matched_on_is_evidence`), and §6 says a `matchedOn` that is a NAME
    // is DROPPED rather than translated (INV-8, A5).
    const candidates = await count('SELECT count(*)::text AS n FROM merge_candidate')
    expect(candidates).toBeGreaterThan(0)
    expect(candidates).toBeLessThanOrEqual(DUPLICATE_CANDIDATES.length)

    // E-4's five, all `open`: phase 3's importer writes these from quarantined punches,
    // and phase 1 owns the screen that maps them — which needs something real to open on.
    expect(await count('SELECT count(*)::text AS n FROM unresolved_badge_sighting')).toBe(
      UNRESOLVED_BADGES.length,
    )
    expect(
      await count("SELECT count(*)::text AS n FROM unresolved_badge_sighting WHERE status <> 'open'"),
      'a sighting the seed already resolved is one nobody has to map (§7-13: a badge is ' +
        'never turned into a person by a machine)',
    ).toBe(0)
  })

  it('links the phase-0 accounts and makes the realm law true of the seeded data', async () => {
    // §6 step 8. The realm law — "external requires a client, staff never accepts one"
    // (spec §2.5) — is NOT a CHECK, and 0105's header says why: phase 0 seeded U-171 at a
    // time when `client` did not exist, so a CHECK added in 0105 would have failed against
    // every already-seeded database. The law is enforced in the invite path and made true
    // of the seeded data HERE. That makes this assertion the only thing standing between
    // «the law holds» and «the law holds except for the one account that predates it».
    expect(
      await count(
        "SELECT count(*)::text AS n FROM user_account WHERE realm = 'external' AND client_id IS NULL",
      ),
      'an external account with no client is a rep scoped to everybody',
    ).toBe(0)
    expect(
      await count(
        "SELECT count(*)::text AS n FROM user_account WHERE realm = 'staff' AND client_id IS NOT NULL",
      ),
      'a staff account carrying a client is a staff session that looks external',
    ).toBe(0)
    expect(
      await count('SELECT count(*)::text AS n FROM user_account WHERE person_id IS NOT NULL'),
      '§6 step 8: the phase-0 accounts gain their person links',
    ).toBeGreaterThan(0)

    // U-171 (م. زياد حدادين, ممثل العميل) gains the `external_user_link` §6 names, to
    // CL-02 — the client `scoped-external-rep.spec.ts` and manual step 11 both work
    // against — with the re-verification clock already running. `verified_at` without
    // `reverify_due_at` is refused by 0105's CHECK; an account with neither is one that
    // never lapses, which is the exact hole the table was created to close.
    const { rows } = await ownerPool().query<{
      clientId: string | null
      daysOut: string | null
      verified: boolean
    }>(
      `SELECT c.id                                                        AS "clientId",
              round(extract(epoch FROM (l.reverify_due_at - now())) / 86400)::text AS "daysOut",
              (l.verified_at IS NOT NULL)                                 AS verified
         FROM external_user_link l
         JOIN user_account u ON u.id = l.user_account_id
         LEFT JOIN client c ON c.id = l.client_id`,
    )
    expect(rows, 'one link per «ممثل العميل» in the phase-0 account list').toHaveLength(
      CORPUS.externalReps,
    )
    expect(rows[0]?.clientId).toBe(clientId('CL-02'))
    expect(rows[0]?.verified).toBe(true)
    // §6: «`reverify_due_at` 30 days out». A day either side, because the seed's clock is
    // `now()` and the assertion must not depend on the second it ran in.
    expect(Number(rows[0]?.daysOut ?? -1)).toBeGreaterThanOrEqual(29)
    expect(Number(rows[0]?.daysOut ?? -1)).toBeLessThanOrEqual(31)
  })

  it('scopes those accounts, so every seeded login can read the register and the narrow ones read less of it', async () => {
    // §6 step 8's OTHER half — «Scopes from `scope` strings mapped to sites/clients» —
    // and the half this suite had no way to notice was missing (P1-FIX-08).
    //
    // `scoped()` FAILS CLOSED by design (kernel/iam): an account holding no `data_scope`
    // row for a dimension the entity carries is ANDed with FALSE, never waved through.
    // The first pass of the phase-1 loader wrote the `person_id` and `client_id` links
    // the assertion above checks and NO scope rows at all — so a clean
    // `db:migrate && db:seed` left a database holding 261 people in which every seeded
    // login saw none of them: `GET /persons` answered `{rows: [], total_row_count: 0}`,
    // `GET /persons/{id}` 404'd, every contract read was ANDed with FALSE, and manual
    // gate §3.1 — «log in as HR, press F3, type 82308 → حسام's file opens» — could not
    // pass for a single account in the seed. Nothing went red, because every FIXTURE in
    // this suite writes its own `data_scope` rows: the seed was the one caller that had
    // none, and «the accounts gain their person links» is a sentence that stays true of
    // a database nobody can read.
    //
    // So this asserts the SENTENCE and not the rows. Counting `data_scope` would be
    // counting the implementation, and a control that measures something adjacent to
    // what the rule means is the shape this repo has already been bitten by five times.
    // The context is built the way a REQUEST builds it (`contextOf()`) and the read is
    // the one E-1 makes (`searchPersons`), so what fails when the fix is lost is «HR
    // cannot open the register» — the sentence the customer would have used.
    //
    // Reverting looks like: deleting the `for (const user of USERS) await grantScopes(user)`
    // line from `loadUserLinks()` in `api/db/seed/p1/users.ts`, emptying `grantScopes()`,
    // or dropping its `legal_entity` row (the dimension `person` itself carries) and
    // keeping only the narrower client/site rows. Under the first two every count below
    // is 0 and the F3 lookup finds nobody; under the third the three estate-wide accounts
    // go to 0 while فادي survives, which the loop catches.
    const contexts = new Map<string, ScopeContext>()
    for (const user of USERS) contexts.set(user.id, await contextOf(user.id))

    const hr = contexts.get(HR_LOGIN)!
    const hrTotal = await registerCount(hr)
    expect(
      hrTotal,
      'gate §3.1: HR opens E-1 and it lists the 240 and the witnesses, with a footer count',
    ).toBeGreaterThanOrEqual(CORPUS.persons)

    // The F3 box itself. A footer count is a number; this is the man's file opening —
    // the job number typed off a sheet, matched by PREFIX, resolving to exactly حسام
    // (case A1). A seed that granted the WRONG legal entity would satisfy nothing here.
    const f3 = await searchPersons({ q: A1_JOB_NUMBER, limit: 5, offset: 0 }, hr)
    expect(f3.total_row_count, 'F3 · 82308 finds one man, not none and not a page').toBe(1)
    expect(f3.rows[0]?.master_job_number, 'and the file that opens is حسام’s').toBe(A1_JOB_NUMBER)

    // Every OTHER seeded login too, the external rep included. The defect was never «HR
    // has no scope», it was «nobody does», and an assertion about the one account
    // somebody remembered is exactly how the next loader quietly loses the other seven.
    for (const user of USERS) {
      expect(
        await registerCount(contexts.get(user.id)!),
        `${user.id} (${user.name}) is scoped «${user.scope}» and must see somebody`,
      ).toBeGreaterThan(0)
    }

    // And a narrow scope must still NARROW. «العملاء 1–4» is four of the seven clients,
    // so فادي reads a register that is neither empty nor the estate — the property that
    // separates this fix from «grant everybody everything», which would have satisfied
    // every sentence above and given a billing accountant the whole payroll.
    const billing = await registerCount(contexts.get(BILLING_LOGIN)!)
    expect(billing, '«العملاء 1–4» is not «no clients»').toBeGreaterThan(0)
    expect(billing, '«العملاء 1–4» is not «the whole estate»').toBeLessThan(hrTotal)
  })
})
