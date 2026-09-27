import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import {
  moverRegistry,
  type Mover,
  type MoverRegistry,
} from '../../../src/kernel/identity/index.js'
import { ownerPool } from '../../setup.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { defaultLegalEntityId, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedUser } from '../../fixtures/p0/index.js'

/**
 * Phase-1 exit gate, `gate.md` §2, row `gates/p1/movers-registered.spec.ts` —
 * `FR-EMP-5`, forward compatibility:
 *
 *   > every table with a `person_id` column has a registered `Mover`
 *   > (fails when a later phase adds a table without one)
 *
 * A merge moves a man's whole history onto the survivor in ONE transaction and archives
 * the row he was merged out of (`kernel/identity/index.ts`, `MergeService.execute`). Every
 * table that keys on him needs a `Mover`, and the day a phase adds a table and forgets one
 * is the day the merge silently stops being complete: the rows stay pointing at an
 * archived person, they disappear from every list that filters on `status`, and nothing
 * anywhere raises. The corpus already contains that shape twice — A6's four shutdown ghost
 * rows were found by hand months later in an advances aggregation, and A5's second سامي
 * العموش sat live outside the totals for a month — which is why this is a GATE and not a
 * code-review note. Migration 0103 names this file in `COMMENT ON COLUMN person_merge.moved`
 * for the same reason.
 *
 * **The tables are discovered from the catalog, never listed here.** A hard-coded list is
 * precisely what fails to catch the phase that adds a table and forgets a mover: whoever
 * adds `attendance_record(person_id)` in phase 3 has no reason to open this file, and a
 * list they never edit stays green forever. The discovery is modelled on
 * `test/setup.ts`'s `businessTables()` — `pg_class` in `public`, ordinary and partitioned
 * relations, partition children excluded (a partition is covered by its parent), the
 * runner's own `schema_migration` excluded.
 *
 * **This file is RED until P1-T08.** `moverRegistry()` throws
 * "P1-T08 has not run: the mover registry is declared but not implemented". A registry
 * that cannot be built covers nothing, so the assertions below treat the throw as an empty
 * registry AND carry its message — which makes the failure say both what is missing and
 * why, and names every uncovered table by name rather than reporting one constructor
 * throw. `moverRegistry()` is called for real, never wrapped in
 * `expect(...).toThrow()`: a test that asserts the throw is a test that passes forever
 * without the feature.
 *
 * Anchors: PRD §3.2.2, phase-1 spec §2.3, migration `0103_identity.sql`.
 */

/**
 * Person-keyed columns that must NOT move, with the reason each one stays put.
 *
 * `person_merge` and `merge_candidate` are the record OF the merge. Repointing them at the
 * survivor would rewrite the history of the very operation being performed: `person_merge`
 * would claim the survivor was merged into himself, and the candidate row that justified
 * the merge would stop naming the two files a human actually compared. `person`'s own
 * `merged_into_person_id` is the redirect itself — `PersonService.byJobNumber` follows it,
 * however many merges deep — and `MergeService.execute` sets it directly rather than
 * through a mover.
 *
 * Everything else that points at a person is a claim about him and follows him. A column
 * that is neither covered nor listed here has not been decided about, and an undecided
 * pointer at an archived man is the defect FR-EMP-5 exists to prevent.
 */
const NOT_MOVED: Readonly<Record<string, string>> = {
  'person.merged_into_person_id': 'the redirect itself; execute() sets it, no mover does',
  'person_merge.surviving_person_id': 'the record of the merge, not a claim about a person',
  'person_merge.merged_person_id': 'the record of the merge, not a claim about a person',
  'merge_candidate.person_a_id': 'the evidence a human compared; it names the two files',
  'merge_candidate.person_b_id': 'the evidence a human compared; it names the two files',
}

/**
 * A floor on the DISCOVERY, not a definition of the covered set.
 *
 * The assertion that matters is dynamic; this list exists so that a catalog query which
 * silently returned nothing — a typo in `relkind`, a schema rename, a connection to the
 * wrong database — cannot turn "every table is covered" into a statement about the empty
 * set. These seven are phase 1's own, from migrations 0005, 0103 and 0104. A later phase
 * ADDS to what discovery finds; it never subtracts, because INV-10 keeps every table.
 */
const PHASE_1_PERSON_ID_TABLES = [
  'employment_contract',
  'mobilization_row',
  'onboarding_draft',
  'person_disbursement_profile',
  'person_document',
  'person_identifier',
  'user_account',
] as const

type CatalogColumn = { table: string; column: string }

/**
 * Every table carrying a column named exactly `person_id`, from the catalog.
 *
 * `relispartition = false` for `businessTables()`'s reason: a partition child is covered
 * by its parent, and phase 3's `punch_event` will be partitioned by month — a mover per
 * monthly partition is not a thing anybody should be able to fail to register.
 */
async function personIdTables(): Promise<string[]> {
  const { rows } = await ownerPool().query<{ tablename: string }>(
    `SELECT c.relname AS tablename
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p')
        AND c.relispartition = false
        AND c.relname <> 'schema_migration'
        AND a.attname = 'person_id'
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY 1`,
  )
  return rows.map((r) => r.tablename)
}

/**
 * Every column anywhere in the schema whose foreign key points at `person(id)`, whatever
 * it is called.
 *
 * The clause above reads the column NAME, which is the gate's wording and catches the
 * ordinary case. This one reads the RELATIONSHIP, and catches the case the wording cannot:
 * a phase that adds `subject_person_id`, `employee_id` or `resolved_person_id` has added a
 * pointer at a person that a name-based scan walks straight past.
 */
async function personForeignKeys(): Promise<CatalogColumn[]> {
  const { rows } = await ownerPool().query<{ tablename: string; columnname: string }>(
    `SELECT c.relname AS tablename, a.attname AS columnname
       FROM pg_constraint fk
       JOIN pg_class c ON c.oid = fk.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_class target ON target.oid = fk.confrelid
       JOIN unnest(fk.conkey) AS k(attnum) ON true
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
      WHERE fk.contype = 'f'
        AND n.nspname = 'public'
        AND target.relname = 'person'
        AND c.relispartition = false
      ORDER BY 1, 2`,
  )
  return rows.map((r) => ({ table: r.tablename, column: r.columnname }))
}

type RegistryProbe = {
  registry: MoverRegistry | null
  /** What `moverRegistry()` threw, if it threw — carried into every failure message. */
  unavailable: string | null
  covered: readonly CatalogColumn[]
  movers: readonly Mover[]
}

/**
 * Builds the registry, or records why it could not be built.
 *
 * A registry that throws covers nothing, which is the honest reading and the one that
 * produces a useful failure: every person-keyed table is reported missing, by name, with
 * the constructor's own message attached. That is a strictly better red than a single
 * "P1-T08 has not run" stack trace, and it degrades correctly — once P1-T08 lands, the
 * same code reports whichever tables the implementer actually forgot.
 */
function probeRegistry(): RegistryProbe {
  let registry: MoverRegistry | null = null
  let unavailable: string | null = null
  try {
    registry = moverRegistry()
  } catch (error) {
    unavailable = error instanceof Error ? error.message : String(error)
  }

  if (!registry) return { registry: null, unavailable, covered: [], movers: [] }

  return {
    registry,
    unavailable: null,
    covered: registry.covered().map((entry) => ({ table: entry.table, column: entry.column })),
    movers: registry.all(),
  }
}

/** `unavailable`, phrased for the end of an assertion message. */
function because(probe: RegistryProbe): string {
  return probe.unavailable === null
    ? ''
    : ` — the registry could not be built at all: ${probe.unavailable}`
}

const key = (entry: CatalogColumn): string => `${entry.table}.${entry.column}`

describe('FR-EMP-5 gate · every person-keyed table has a registered Mover', () => {
  it('covers every table with a person_id column', async () => {
    const tables = await personIdTables()
    const probe = probeRegistry()
    const covered = new Set(probe.covered.map((entry) => entry.table))
    const missing = tables.filter((table) => !covered.has(table))

    // The message NAMES the tables, because "the registry is incomplete" sends the reader
    // to diff two lists by hand and this sends them to the seven files that owe a mover.
    expect(
      missing,
      'these tables carry a person_id and no registered Mover, so a merge would leave ' +
        'their rows pointing at an archived person and nothing would raise' +
        because(probe),
    ).toEqual([])
  })

  it('discovers the tables from the catalog rather than from a list', async () => {
    // The anti-tautology guard. A hard-coded list is what fails to catch the phase that
    // adds a table; a catalog query that returns nothing is what fails to catch anything
    // at all. This asserts the DISCOVERY sees at least phase 1's own seven — a superset
    // check, never an equality, so phase 3 adding `attendance_record` strengthens the gate
    // instead of breaking this line.
    const tables = await personIdTables()

    expect(
      tables.length,
      'the catalog scan found no person_id column at all',
    ).toBeGreaterThanOrEqual(PHASE_1_PERSON_ID_TABLES.length)
    for (const table of PHASE_1_PERSON_ID_TABLES) {
      expect(tables, `${table}.person_id is in the schema — migrations 0005, 0103, 0104`).toContain(
        table,
      )
    }
  })

  it('decides every column that points at a person, not only person_id', async () => {
    // The hole the gate's own wording leaves. `mobilization_row.candidate_person_id` and
    // `unresolved_badge_sighting.resolved_person_id` are pointers at a live man under
    // another name: if he is merged away, a row that still names him is a duplicate the
    // system has already been told about and is still showing. Either register a Mover for
    // it, or add it to NOT_MOVED above with the reason it stays — what is not allowed is
    // for nobody to have decided.
    const foreignKeys = await personForeignKeys()
    expect(foreignKeys.length, 'person is referenced by foreign keys').toBeGreaterThanOrEqual(10)

    const probe = probeRegistry()
    const covered = new Set(probe.covered.map(key))
    const undecided = foreignKeys
      .map(key)
      .filter((entry) => !covered.has(entry) && !(entry in NOT_MOVED))

    expect(
      undecided,
      'these columns point at a person and are neither moved by a registered Mover nor ' +
        'listed in NOT_MOVED with a reason. A pointer at an archived man that nobody ' +
        'decided about is exactly the row A6 found by hand, months later' +
        because(probe),
    ).toEqual([])
  })

  it('claims only columns the catalog actually has', async () => {
    // The other direction, and the quieter failure. A mover registered for a table that
    // was renamed, or for a column that was, moves nothing and reports `0` — and `0` reads
    // as "nothing to move" in E-5's preview rather than as "this mover is broken". The
    // count and the truth part company without either ever looking wrong.
    const probe = probeRegistry()
    // A registry that does not exist claims nothing, and "nothing is phantom" is not a
    // fact about movers. Asserted rather than skipped, so this reads as red until P1-T08
    // rather than as a check that quietly proves nothing.
    expect(probe.registry, 'the mover registry must exist' + because(probe)).not.toBeNull()

    const { rows } = await ownerPool().query<{ tablename: string; columnname: string }>(
      `SELECT c.relname AS tablename, a.attname AS columnname
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND a.attnum > 0
          AND NOT a.attisdropped`,
    )
    const real = new Set(rows.map((r) => `${r.tablename}.${r.columnname}`))
    const phantom = probe.covered.map(key).filter((entry) => !real.has(entry))

    expect(phantom, 'a Mover registered on a table or column that does not exist').toEqual([])
  })

  it('registers one Mover per table, under a distinct entity name', () => {
    // `MoverRegistry.register` refuses a second mover for a table it already covers, and
    // this is that refusal observed from the outside: two movers over one table move its
    // rows twice and record two different counts for the same move. Two movers sharing an
    // `entity` collide in `person_merge.moved`, which is a JSONB object keyed by entity —
    // one of the two counts survives, and the merge's own record under-reports what it
    // did. E-5 renders the same key.
    const probe = probeRegistry()
    // Same reason as above: an empty registry has no duplicates, and that is not the
    // property being claimed.
    expect(probe.registry, 'the mover registry must exist' + because(probe)).not.toBeNull()

    const tables = probe.movers.map((mover) => mover.table)
    expect(
      tables.filter((table, index) => tables.indexOf(table) !== index),
      'a table with two Movers is moved twice' + because(probe),
    ).toEqual([])

    const entities = probe.movers.map((mover) => mover.entity)
    expect(
      entities.filter((entity, index) => entities.indexOf(entity) !== index),
      'two Movers under one entity name collide in person_merge.moved' + because(probe),
    ).toEqual([])

    // `covered()` is what this gate diffs against the catalog, so it has to be the same
    // set `all()` returns and not a second, hand-written list beside it — the module's own
    // reason for declaring `table` and `personColumns` as DATA. One mover per TABLE and one
    // entry per person-shaped COLUMN: `mobilization_row` has two of the latter and moves
    // them in one statement, and until P1-FIX-10 this assertion and «decides every column
    // that points at a person» could not both pass, because `Mover.personColumn` was
    // singular and nine columns cannot come out of eight tables.
    expect(probe.covered.map(key).toSorted()).toEqual(
      probe.movers
        .flatMap((mover) => mover.personColumns.map((column) => `${mover.table}.${column}`))
        .toSorted(),
    )
  })

  it('rechecks opening-plan conflicts inside the move transaction and moves all statuses when clear', async () => {
    const probe = probeRegistry()
    const mover = probe.movers.find((candidate) => candidate.table === 'opening_balance_plan')
    expect(mover, 'opening_balance_plan must be registered as a Mover').toBeDefined()
    if (!mover) throw new Error('opening_balance_plan mover is missing')

    const legalEntityId = await defaultLegalEntityId()
    const [survivor, merged, actor] = await Promise.all([
      seedPersonFixture({ n: 981, nameAr: 'شخص باق اصطناعي', masterJobNumber: 'SYN-MOVE-981', nationalId: null }),
      seedPersonFixture({ n: 982, nameAr: 'شخص مدمج اصطناعي', masterJobNumber: 'SYN-MOVE-982', nationalId: null }),
      seedUser({ login: 'p8-opening-plan-mover-actor' }),
    ])
    const batchId = ulid()
    await ownerPool().query(
      `INSERT INTO opening_balance_batch
         (id, legal_entity_id, as_of_date, label_ar, status, opened_by, control_source)
       VALUES ($1, $2, '2026-09-01', 'دفعة اختبار نقل خطط اصطناعية', 'open', $3, 'customer')`,
      [batchId, legalEntityId, actor.id],
    )
    const mergedPlanId = ulid()
    const survivorPlanId = ulid()
    const voidPlanId = ulid()
    const insertPlan = async (id: string, personId: string, status: string) => ownerPool().query(
      `INSERT INTO opening_balance_plan
         (id, batch_id, legal_entity_id, person_id, kind, status, hire_date, source_ref, entered_by)
       VALUES ($1, $2, $3, $4, 'hire_date', $5, '2025-01-01', $6, $7)`,
      [id, batchId, legalEntityId, personId, status, `SYNTHETIC/MOVER/${id}`, actor.id],
    )
    await insertPlan(mergedPlanId, merged.id, 'entered')
    await insertPlan(survivorPlanId, survivor.id, 'verified')
    await insertPlan(voidPlanId, merged.id, 'void')

    await expect(
      inTransaction((tx) => mover.move(merged.id, survivor.id, tx)),
    ).rejects.toMatchObject({
      code: 'MergeConflict',
      status: 409,
      details: {
        constraint: 'opening_balance_plan_batch_person_kind_unique',
        plan_ids: [{ merged: mergedPlanId, survivor: survivorPlanId }],
      },
    })
    const beforeClear = await ownerPool().query<{ id: string; person_id: string }>(
      `SELECT id, person_id FROM opening_balance_plan WHERE id = ANY($1::text[]) ORDER BY id`,
      [[mergedPlanId, survivorPlanId, voidPlanId]],
    )
    expect(beforeClear.rows).toEqual([
      { id: mergedPlanId, person_id: merged.id },
      { id: survivorPlanId, person_id: survivor.id },
      { id: voidPlanId, person_id: merged.id },
    ].toSorted((a, b) => a.id.localeCompare(b.id)))

    await ownerPool().query('DELETE FROM opening_balance_plan WHERE id = $1', [survivorPlanId])
    await expect(inTransaction((tx) => mover.move(merged.id, survivor.id, tx))).resolves.toBe(2)
    const afterClear = await ownerPool().query<{ id: string; person_id: string; status: string }>(
      `SELECT id, person_id, status FROM opening_balance_plan WHERE id = ANY($1::text[]) ORDER BY id`,
      [[mergedPlanId, voidPlanId]],
    )
    expect(afterClear.rows).toEqual([
      { id: mergedPlanId, person_id: survivor.id, status: 'entered' },
      { id: voidPlanId, person_id: survivor.id, status: 'void' },
    ].toSorted((a, b) => a.id.localeCompare(b.id)))
  })
})
