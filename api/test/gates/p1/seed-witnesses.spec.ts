import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { seedPhase1 } from '../../../db/seed/p1/index.js'
import {
  A1_ATTARAT_DEVICE,
  A1_BIOTIME_ID,
  A1_CLIENT_BADGE,
  A1_JOB_NUMBER,
  A2_JULY_RATES,
  A2_MAY_RATES,
  WITNESS_KEYS,
  witnessPersonId,
} from '../../../db/seed/p1/witnesses.js'
import {
  A2_SWAP_ON,
  witnessAmmoushPair,
  witnessAtwil,
  witnessCrossSite,
  witnessMashaqbeh,
  witnessNooreddin,
  witnessRajab,
  witnessScaffolder,
  witnessTrainees,
  witnessZoghby,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate, gate.md §2 — `api/test/gates/p1/seed-witnesses.spec.ts`,
 * "every witness person resolves by job number and its case fixture loads".
 *
 * Red until P1-T11 implements `api/db/seed/p1/*`: `seedPhase1()` throws
 * "P1-T11 has not run" today, and step 5 of its §6 list is «the group-A people
 * (`witnesses.ts`), on stable ids». P1-T11 must also wire `seedPhase1()` into `seedAll()`
 * (`api/db/seed/index.ts`); it is deliberately NOT wired yet, because a throwing seed
 * inside `seedAll()` would break phase 0's own `pnpm db:seed` and turn
 * `gates/p0/seed-idempotent.spec.ts` red for a phase-1 reason.
 *
 * The witnesses are the ten men of `docs/requirements.md` §10 group A — the records that
 * BROKE, and the breakage is the specification. They are seeded into the real database,
 * not built only as fixtures, for two reasons `db/seed/p1/witnesses.ts` states: E-1, E-2
 * and E-3 must open on the exact records the acceptance cases argue about, and a
 * demonstration to the customer must show their own data rather than a synthetic
 * approximation of it. Manual gate §3.1 is literally «press F3, type `82308` → حسام's
 * file opens»; §3.2 opens E-2 on عتويل's two rates; §3.3 opens E-3 on زيد's two contracts.
 * None of that is possible unless the seed carries these men.
 *
 * Two properties, and the file is deliberately shaped so the second cannot rot:
 *
 *   **resolves by job number.** The master job number is a `person_identifier` of kind
 *   `internal_reference` as well as a column on `person` (spec §2.2 — the four chains are
 *   uniform, so a job number that is a column but not a chain is one `resolve()` cannot
 *   follow). "Resolves" therefore means: the chain lookup for that number returns exactly
 *   ONE person, and it is the right one. A5 is why «exactly one» is the assertion and not
 *   «at least one»: two men with one name string, and الدوام read the wrong man's hours
 *   for a year.
 *
 *   **its case fixture loads.** The builders in `api/test/fixtures/p1` reconstruct the
 *   same men independently, on the same ids from `witnesses.ts` — that shared identity is
 *   the whole point of the module («the fixture and `pnpm db:seed` name the same man by
 *   the same id»), and nothing enforces it but this file.
 *
 * The walk is over `WITNESS_KEYS` rather than over a list written here, so a witness added
 * to `witnesses.ts` later and forgotten by the seed FAILS this spec instead of being
 * quietly absent from the demo database. `CASE_FIXTURES` is checked back against
 * `WITNESS_KEYS` for the same reason in the other direction.
 *
 * The HTTP surface of the same lookup (`GET /persons/by-job-number/{n}`, the merged-number
 * redirect, the F3 palette) belongs to `gates/p1/merge.spec.ts` and the E-1 page specs.
 * This file stays at the database, so its red says "P1-T11 has not run" and never "the
 * persons controller does not exist yet".
 */

/**
 * How many men a witness key names.
 *
 * A4 and A5 are FAMILIES rather than individuals (`witnesses.ts`): four «M» persons billed
 * at Cementra and paid elsewhere, and سامي العموش twice on one name string. Both numbers
 * are the corpus's (requirements §10, lines 462–477), not an implementation's. Their
 * person keys are `${key}:${index}`, 1-based — the convention `fixtures/p1`'s
 * `witnessCrossSite()` and `witnessAmmoushPair()` already use, and the seed must use the
 * same one or the two halves name the same man by two different ids.
 */
const FAMILY_SIZE: Readonly<Record<string, number>> = {
  [WITNESS_KEYS.a4_cross_site]: 4,
  [WITNESS_KEYS.a5_ammoush]: 2,
}

/** The person keys a witness key expands to — itself, or its indexed family. */
function personKeysOf(key: string): string[] {
  const size = FAMILY_SIZE[key] ?? 1
  return size === 1 ? [key] : Array.from({ length: size }, (_, index) => `${key}:${index + 1}`)
}

/** Every man the seed owes, derived from `WITNESS_KEYS` and nothing else. */
const WITNESS_PERSON_KEYS = Object.values(WITNESS_KEYS).flatMap(personKeysOf)

/** `a4-cross-site-m:3` → `a4-cross-site-m`, for checking coverage against `WITNESS_KEYS`. */
function baseKeyOf(personKey: string): string {
  return personKey.split(':')[0] ?? personKey
}

type SeededPerson = {
  id: string
  nameAr: string
  jobNumber: string | null
  status: string
}

async function seededPerson(personKey: string): Promise<SeededPerson | undefined> {
  const { rows } = await ownerPool().query<SeededPerson>(
    `SELECT id, name_ar AS "nameAr", master_job_number AS "jobNumber", status
       FROM person WHERE id = $1`,
    [witnessPersonId(personKey)],
  )
  return rows[0]
}

/** The F3 lookup, at the database: a job number → the person its chain names. */
async function resolveByJobNumber(jobNumber: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ personId: string }>(
    `SELECT DISTINCT i.person_id AS "personId"
       FROM person_identifier i
      WHERE i.kind = 'internal_reference' AND i.value = $1`,
    [jobNumber],
  )
  return rows.map((row) => row.personId)
}

/** One `pnpm db:seed`, phase 0 then phase 1 — see the note about the wiring above. */
async function runSeed(): Promise<void> {
  // Phase 1 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
  // this file reads no phase-2 or -3 table. `seedThrough` runs the same seed in the same order and
  // stops after the phase this gate is responsible for.
  await seedThrough('p1')
  await seedPhase1()
}

describe('phase-1 gate · every corpus witness is in the seeded database', () => {
  beforeEach(async () => {
    await runSeed()
  })

  it('seeds a person at the stable id of every witness key', async () => {
    const { rows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM person WHERE id = ANY($1::text[])',
      [WITNESS_PERSON_KEYS.map(witnessPersonId)],
    )
    const seeded = new Set(rows.map((row) => row.id))

    // The failure names the KEY, not the hash: "a9-nooreddin-ahmad has no person row" is
    // actionable, a missing 26-character digest is not.
    expect(
      WITNESS_PERSON_KEYS.filter((key) => !seeded.has(witnessPersonId(key))),
      'witness keys with no seeded person',
    ).toEqual([])
  })

  it('gives every witness a job number that is also an internal_reference chain', async () => {
    const missingNumber: string[] = []
    const missingChain: string[] = []

    for (const key of WITNESS_PERSON_KEYS) {
      const person = await seededPerson(key)
      expect(person, `${key} has no person row`).toBeDefined()
      // A draft person has no job number yet and cannot hold a contract (FR-EMP-8, the
      // 0106 trigger). A witness who arrived as a draft would be a man E-1 cannot list.
      expect(person?.status, `${key} should not be seeded as a draft`).not.toBe('draft')

      const jobNumber = person?.jobNumber ?? ''
      if (jobNumber === '') {
        missingNumber.push(key)
        continue
      }
      // Spec §2.2: the four chains are uniform. The column alone is not a chain, and
      // `resolve()` walks chains.
      const resolved = await resolveByJobNumber(jobNumber)
      if (resolved.length !== 1 || resolved[0] !== witnessPersonId(key)) missingChain.push(key)
    }

    expect(missingNumber, 'witnesses with no master job number').toEqual([])
    expect(missingChain, 'witnesses whose job number is a column but not a chain').toEqual([])
  })

  it('resolves each witness by job number to exactly one man, and never to another', async () => {
    // Manual gate §3.1: «press F3, type 82308 → حسام's file opens». The number has to be
    // unique across the WHOLE seeded population — 240 synthetic people and the witnesses —
    // or F3 opens somebody. A5 is the case where that went wrong in the customer's own
    // files, so «exactly one» is the assertion and «found» is not.
    const numbers = new Map<string, string>()

    for (const key of WITNESS_PERSON_KEYS) {
      const person = await seededPerson(key)
      const jobNumber = person?.jobNumber ?? ''
      expect(jobNumber, `${key} needs a job number to be found by`).not.toBe('')

      const resolved = await resolveByJobNumber(jobNumber)
      expect(resolved, `${jobNumber} (${key}) must name exactly one man`).toHaveLength(1)
      expect(resolved[0], `${jobNumber} (${key}) resolves to the wrong person`).toBe(
        witnessPersonId(key),
      )

      const alreadyTaken = numbers.get(jobNumber)
      expect(alreadyTaken, `${key} shares job number ${jobNumber} with ${alreadyTaken}`).toBe(
        undefined,
      )
      numbers.set(jobNumber, key)
    }
  })

  it('gives every witness the contract their case is about', async () => {
    // A witness with a name and nothing else is a row, not a case. E-2 opens on عتويل's
    // contracts (§3.2) and E-3 on زيد's (§3.3); A7's trainees are ENDED contracts and A8's
    // scaffolder has a superseded one, so the assertion is «has a contract row», not «has
    // a live one».
    const withoutContract: string[] = []
    for (const key of WITNESS_PERSON_KEYS) {
      const { rows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM employment_contract WHERE person_id = $1',
        [witnessPersonId(key)],
      )
      if (Number(rows[0]?.n ?? -1) === 0) withoutContract.push(key)
    }
    expect(withoutContract, 'witnesses seeded without the contract their case turns on').toEqual([])
  })

  it('A1 · حسام is 82308 internally, TB121 on Attarat, BioTime 12 at Maintenance', async () => {
    // The four parallel chains, on the constants `witnesses.ts` exports for exactly this
    // purpose. The BioTime space (8–68) is DISJOINT from job numbers and nothing stops it
    // colliding with a client's badge series, which is why each chain carries its own
    // scope and why a badge is scoped to the DEVICE that read it (the BioTime export
    // carries the serial and no site identity at all).
    const person = await seededPerson(WITNESS_KEYS.a1_zoghby)
    expect(person?.jobNumber, 'the master job number of case A1').toBe(A1_JOB_NUMBER)

    const { rows } = await ownerPool().query<{
      kind: string
      value: string
      device: string | null
      site: string | null
    }>(
      `SELECT kind, value, scope_device_serial AS device, scope_site_id AS site
         FROM person_identifier WHERE person_id = $1`,
      [witnessPersonId(WITNESS_KEYS.a1_zoghby)],
    )

    expect(
      rows.map((row) => row.kind).toSorted(),
      'four parallel ID chains, one man ⇒ a mapping table',
    ).toEqual(['biotime_id', 'client_badge', 'internal_reference', 'statement_serial'])

    const badge = rows.find((row) => row.kind === 'client_badge')
    expect(badge?.value).toBe(A1_CLIENT_BADGE)
    expect(badge?.device, 'TB121 belongs to the Attarat device, not to the estate').toBe(
      A1_ATTARAT_DEVICE,
    )

    const biotime = rows.find((row) => row.kind === 'biotime_id')
    expect(biotime?.value).toBe(A1_BIOTIME_ID)
    expect(biotime?.site, 'the BioTime id is scoped to the Maintenance SITE').not.toBeNull()

    const internal = rows.find((row) => row.kind === 'internal_reference')
    expect(internal?.value, 'the job number is a chain too, not only a column').toBe(A1_JOB_NUMBER)
  })

  it('A2 · عتويل holds both rates in May and the swapped pair from July, as new rows', async () => {
    // س53: the source sheet claimed 2.25 for BOTH contracts, and the rates had in fact
    // swapped between the two months. Only dated rows can say which rate applied when, so
    // the July pair must be SUCCESSOR ROWS — the May pair closed, two new rows opened —
    // and not an edit of the May pair. The as-of dates are gate.md's own
    // (`?as_of=2026-05-15`, `?as_of=2026-07-15`); the rates are the corpus's, as decimal
    // STRINGS (INV-5: money is never a JS number).
    const personId = witnessPersonId(WITNESS_KEYS.a2_atwil)

    async function liveOn(date: string): Promise<Array<{ id: string; payRate: string }>> {
      const { rows } = await ownerPool().query<{ id: string; payRate: string }>(
        `SELECT id, pay_rate::text AS "payRate"
           FROM employment_contract
          WHERE person_id = $1
            AND effective_from <= $2::date
            AND (effective_to IS NULL OR effective_to > $2::date)
          ORDER BY 2`,
        [personId, date],
      )
      return rows
    }

    const may = await liveOn('2026-05-15')
    expect(may.map((row) => row.payRate), 'two live contracts in May').toEqual(
      [...A2_MAY_RATES].toSorted(),
    )

    const july = await liveOn('2026-07-15')
    expect(july.map((row) => row.payRate), 'two live contracts in July').toEqual(
      [...A2_JULY_RATES].toSorted(),
    )

    // The rows themselves differ. An implementation that UPDATED the May rows in place
    // would satisfy both assertions above and lose the fact the case is about: what عتويل
    // was owed in May.
    const mayIds = new Set(may.map((row) => row.id))
    expect(
      july.filter((row) => mayIds.has(row.id)),
      `the ${A2_SWAP_ON} rates are successor rows, never an edit of the May pair`,
    ).toEqual([])
  })
})

type CaseFixture = {
  /** The case id, as `docs/requirements.md` §10 numbers it. */
  case: string
  /** The witness person keys this fixture is responsible for. */
  personKeys: readonly string[]
  /** Builds the case's world and returns the person ids it created. */
  load: () => Promise<readonly string[]>
}

/**
 * One entry per case fixture in `api/test/fixtures/p1`. A6 has no entry because it is a
 * BATCH rather than a witness (`mobilizationBatchFixture()`), which is also why
 * `WITNESS_KEYS` has no `a6`.
 */
const CASE_FIXTURES: readonly CaseFixture[] = [
  {
    case: 'A1 · four parallel ID chains',
    personKeys: [WITNESS_KEYS.a1_zoghby],
    load: async () => [(await witnessZoghby()).personId],
  },
  {
    case: 'A2 · two contracts and the July rate swap',
    personKeys: [WITNESS_KEYS.a2_atwil],
    load: async () => [(await witnessAtwil()).personId],
  },
  {
    case: 'A3 · monthly and daily at once',
    personKeys: [WITNESS_KEYS.a3_mashaqbeh],
    load: async () => [(await witnessMashaqbeh()).personId],
  },
  {
    case: 'A4 · billed here, paid there',
    personKeys: personKeysOf(WITNESS_KEYS.a4_cross_site),
    load: async () => (await witnessCrossSite()).personIds,
  },
  {
    case: 'A5 · one name string, two men',
    personKeys: personKeysOf(WITNESS_KEYS.a5_ammoush),
    load: async () => (await witnessAmmoushPair()).personIds,
  },
  {
    case: 'A7 · trainees on an ordinary title',
    personKeys: [WITNESS_KEYS.a7_samer, WITNESS_KEYS.a7_alaa],
    load: async () => (await witnessTrainees()).personIds,
  },
  {
    case: 'A8 · the effective-dated title change',
    personKeys: [WITNESS_KEYS.a8_scaffolder],
    load: async () => [(await witnessScaffolder()).personId],
  },
  {
    case: 'A9 · the hand rate override',
    personKeys: [WITNESS_KEYS.a9_nooreddin],
    load: async () => [(await witnessNooreddin()).personId],
  },
  {
    case: 'A10 · the hire date inside the name',
    personKeys: [WITNESS_KEYS.a10_rajab],
    load: async () => [(await witnessRajab()).personId],
  },
]

describe('phase-1 gate · every witness case fixture loads, on the seed’s own ids', () => {
  /*
   * GREEN today, and it has to be: the fixtures landed with P1-T01 and the seed has not.
   * What it is guarding is the agreement between the two halves, which nothing else
   * checks. It fails when a builder throws (a column renamed under it, a constraint it no
   * longer satisfies), when a builder stops deriving its ids from `witnessPersonId()` and
   * invents its own, when `witnessPersonId()`'s derivation changes, and when a witness key
   * is added to `witnesses.ts` with no builder behind it.
   *
   * Verified by sabotage while writing: setting A4's `FAMILY_SIZE` to 5 fails the A4 row
   * with a missing id, and deleting the A9 entry fails the coverage test below.
   *
   * Each `it` gets a truncated database (setup.ts truncates per TEST, not per file), so
   * every builder stands up its own org and catalogue from nothing — which is the other
   * half of "loads": a fixture that silently depended on a previous test's rows would
   * pass here and fail in the case spec that actually uses it.
   */
  it.each(CASE_FIXTURES)('$case', async ({ personKeys, load }) => {
    const created = await load()
    expect([...created].toSorted(), 'the fixture must build on the witness ids').toEqual(
      personKeys.map(witnessPersonId).toSorted(),
    )

    // …and the rows are really in the database, with the contract the case is about.
    for (const key of personKeys) {
      const person = await seededPerson(key)
      expect(person?.id, `${key} was named but not written`).toBe(witnessPersonId(key))
      expect(person?.nameAr, `${key} needs the corpus name string`).toBeTruthy()

      const { rows } = await ownerPool().query<{ n: string }>(
        'SELECT count(*)::text AS n FROM employment_contract WHERE person_id = $1',
        [witnessPersonId(key)],
      )
      expect(Number(rows[0]?.n ?? -1), `${key} has no contract`).toBeGreaterThan(0)
    }
  })

  it('has a case fixture for every witness key', () => {
    // The direction the table above cannot cover: a witness added to `witnesses.ts` with
    // no builder is a case nobody can write a spec for, and it would otherwise show up as
    // nothing at all.
    const covered = new Set(
      CASE_FIXTURES.flatMap((fixture) => fixture.personKeys.map(baseKeyOf)),
    )
    expect(
      Object.values(WITNESS_KEYS).filter((key) => !covered.has(key)),
      'witness keys with no case fixture in api/test/fixtures/p1',
    ).toEqual([])
  })
})
