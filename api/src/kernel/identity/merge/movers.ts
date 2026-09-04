import { appPool } from '../../../platform/db/pool.js'
import type { Mover, MoverPreview, MoverRegistry } from '../index.js'

/**
 * The `Mover` registry and phase 1's own movers (P1-T08, spec §2.3, FR-EMP-5).
 *
 * A merge moves a man's whole history onto the survivor and archives the row he was
 * merged out of. Every table that keys on him therefore needs a `Mover`, and the day a
 * phase adds a table and forgets one is the day the merge silently stops being complete:
 * the rows keep pointing at an archived person, they drop out of every list that filters
 * on `status`, and nothing raises. A6 is that failure with dates on it — four ghost rows
 * found by hand, months later, inside an advances aggregation.
 *
 * Two decisions in here are structural rather than stylistic:
 *
 *   **`table` and `personColumns` are DATA.** `gates/p1/movers-registered.spec.ts` diffs
 *   `covered()` against `information_schema`, so the registry IS the list of covered
 *   tables. A second, hand-written list beside it could only ever drift.
 *
 *   **Registration happens at import time, in this one file.** «Is it registered?» is
 *   answered by reading one file rather than by tracing a bootstrap order, and a mover
 *   that only registers when some controller is constructed is a mover that is missing
 *   from every test that does not construct one.
 *
 * The table and column names below are interpolated into SQL. They are this file's own
 * constants and never input — the same rule `scoped()` states for its column names — and
 * the person ids always travel as parameters.
 */

/** How many row ids a preview shows. E-5's reviewer decides by looking at rows. */
const SAMPLE_LIMIT = 20

type MoverSpec = {
  entity: string
  table: string
  personColumn: string
  /** How a row of this table names itself in a sample. `id` everywhere but `mobilization_row`. */
  idExpression?: string
  /** A second person-keyed column on the same table, moved with the first (see below). */
  alsoColumn?: string
  /** `tag_membership` is polymorphic: only the person-scoped memberships are his. */
  filter?: string
  conflicts?: (mergedPersonId: string, survivorPersonId: string) => Promise<MoverPreview['conflicts']>
}

/**
 * One table's worth of "history moves, nothing is lost".
 *
 * `move()` takes the transaction as a parameter (the interface's own choice) so a mover
 * cannot run outside the merge's one transaction; `preview()` reads through the pool,
 * because a preview is a read and must be callable with no transaction open at all.
 */
function tableMover(spec: MoverSpec): Mover {
  const idExpression = spec.idExpression ?? 'id'
  const filter = spec.filter ? ` AND ${spec.filter}` : ''
  // The OR is what lets one mover cover a table that points at a person twice
  // (`mobilization_row`: the person the row became, and the person it was flagged as a
  // duplicate of). Both are claims about the same man and both follow him.
  const owns = spec.alsoColumn
    ? `(${spec.personColumn} = $1 OR ${spec.alsoColumn} = $1)`
    : `${spec.personColumn} = $1`

  return {
    entity: spec.entity,
    table: spec.table,
    // PLURAL: the gate diffs `covered()` against every column in the catalog that points at
    // a person, and `mobilization_row` has two of them. One mover per TABLE, one entry per
    // COLUMN (P1-FIX-10).
    personColumns: spec.alsoColumn ? [spec.personColumn, spec.alsoColumn] : [spec.personColumn],

    async preview(mergedPersonId, survivorPersonId): Promise<MoverPreview> {
      const { rows } = await appPool().query<{ row_id: string }>(
        `SELECT ${idExpression} AS row_id FROM "${spec.table}" WHERE ${owns}${filter} ORDER BY 1`,
        [mergedPersonId],
      )
      return {
        entity: spec.entity,
        count: rows.length,
        sample: rows.slice(0, SAMPLE_LIMIT).map((row) => row.row_id),
        conflicts: spec.conflicts ? await spec.conflicts(mergedPersonId, survivorPersonId) : [],
      }
    },

    async move(mergedPersonId, survivorPersonId, tx): Promise<number> {
      // One statement per table, so `rowCount` is the number of ROWS that moved even when
      // the table names the man twice — two statements would count one row as two and the
      // `person_merge.moved` record would over-report what the merge did.
      const assignments = [
        `${spec.personColumn} = CASE WHEN ${spec.personColumn} = $1 THEN $2 ELSE ${spec.personColumn} END`,
        ...(spec.alsoColumn
          ? [`${spec.alsoColumn} = CASE WHEN ${spec.alsoColumn} = $1 THEN $2 ELSE ${spec.alsoColumn} END`]
          : []),
      ]
      const result = await tx.query(
        `UPDATE "${spec.table}" SET ${assignments.join(', ')} WHERE ${owns}${filter}`,
        [mergedPersonId, survivorPersonId],
      )
      return result.rowCount ?? 0
    },
  }
}

/**
 * The identifier chains, and the one conflict a merge cannot simply repoint.
 *
 * Two live rows carrying the same `(kind, value)` over overlapping periods are two claims
 * on one badge. After the merge they are one man's, and `resolve()` matches on
 * `(device OR site)`: a pair whose scopes differ — one row scoped to the reader, the other
 * to the site it stands in — becomes an `ambiguous_badge` quarantine for a man whose badge
 * worked yesterday. That pair is REPORTED rather than closed, because only phase 3's
 * `device` table can say whether the two scopes ever meet, and closing a badge that
 * belongs to another client's reader would stop a punch that is perfectly good.
 *
 * A pair on the SAME scope is the one §2.3 names: the merged man's row is CLOSED at the
 * merge date, never dropped, because a dropped identifier is a punch that stops resolving.
 * Note that `person_identifier_one_live_owner` (0103) already refuses that pair
 * ESTATE-WIDE — the exclusion has no `person_id` in it — so today the branch is a floor
 * under a constraint rather than a path with traffic on it. It is written because the
 * exclusion is the thing that could reasonably be narrowed to one person later, and on the
 * day it is, this is the code that keeps the merge from failing on a duplicate badge.
 */
const IDENTIFIER_COLLISIONS_SQL = `
  SELECT m.id AS merged_identifier_id,
         (COALESCE(m.scope_device_serial, '') = COALESCE(s.scope_device_serial, '')
          AND COALESCE(m.scope_site_id, '') = COALESCE(s.scope_site_id, '')) AS same_scope
    FROM person_identifier m
    JOIN person_identifier s
      ON s.person_id = $2
     AND s.kind = m.kind
     AND s.value = m.value
     AND daterange(m.valid_from, m.valid_to, '[)') && daterange(s.valid_from, s.valid_to, '[)')
   WHERE m.person_id = $1
   ORDER BY 1
`

type IdentifierCollision = { merged_identifier_id: string; same_scope: boolean }

export async function identifierCollisions(
  mergedPersonId: string,
  survivorPersonId: string,
): Promise<IdentifierCollision[]> {
  const { rows } = await appPool().query<IdentifierCollision>(IDENTIFIER_COLLISIONS_SQL, [
    mergedPersonId,
    survivorPersonId,
  ])
  return rows
}

async function identifierConflicts(
  mergedPersonId: string,
  survivorPersonId: string,
): Promise<MoverPreview['conflicts']> {
  const collisions = await identifierCollisions(mergedPersonId, survivorPersonId)
  const sameScope = collisions.filter((row) => row.same_scope)
  const otherScope = collisions.filter((row) => !row.same_scope)

  const conflicts: Array<{ reason: string; sample: readonly string[] }> = []
  if (sameScope.length > 0) {
    conflicts.push({
      reason:
        'the survivor already holds this (kind, value, scope) over the same period; the ' +
        'merged row is closed at the merge date, never dropped',
      sample: sameScope.slice(0, SAMPLE_LIMIT).map((row) => row.merged_identifier_id),
    })
  }
  if (otherScope.length > 0) {
    conflicts.push({
      reason:
        'the same badge digits are live on both men in different scopes; after the merge ' +
        'one reader may match both rows and resolve() would quarantine the punch as ' +
        'ambiguous_badge — close one of them by hand before merging',
      sample: otherScope.slice(0, SAMPLE_LIMIT).map((row) => row.merged_identifier_id),
    })
  }
  return conflicts
}

/**
 * Phase 1's movers, in one array so the covered set is readable in one screen.
 *
 * Spec §2.3 names identifiers, contracts, tag memberships, documents, disbursement
 * profiles, onboarding drafts and `user_account.person_id`. Two more are here because the
 * catalogue says so and the gate reads the catalogue: `mobilization_row` (the sheet a man
 * arrived on, and the row he was flagged as a duplicate of) and
 * `unresolved_badge_sighting.resolved_person_id` (a badge a human already mapped to him —
 * a sighting still naming an archived man is a duplicate the system has been told about
 * and is still showing).
 */
const PHASE_1_MOVERS: readonly Mover[] = [
  tableMover({
    entity: 'identifiers',
    table: 'person_identifier',
    personColumn: 'person_id',
    conflicts: identifierConflicts,
  }),
  tableMover({ entity: 'contracts', table: 'employment_contract', personColumn: 'person_id' }),
  // Keyed on `subject_ref` under a `subject_kind`, not on a `person_id` column. A CONTRACT
  // membership is deliberately NOT moved: its subject is the contract, the contract itself
  // moves, and a man with two concurrent contracts is tagged differently on each (third
  // meeting §5.4) — rewriting the subject to a person would collapse two annotations
  // into one.
  tableMover({
    entity: 'tag_memberships',
    table: 'tag_membership',
    personColumn: 'subject_ref',
    filter: "subject_kind = 'person'",
  }),
  tableMover({ entity: 'documents', table: 'person_document', personColumn: 'person_id' }),
  tableMover({
    entity: 'disbursement_profiles',
    table: 'person_disbursement_profile',
    personColumn: 'person_id',
  }),
  tableMover({ entity: 'onboarding_drafts', table: 'onboarding_draft', personColumn: 'person_id' }),
  tableMover({ entity: 'user_accounts', table: 'user_account', personColumn: 'person_id' }),
  tableMover({
    entity: 'mobilization_rows',
    table: 'mobilization_row',
    personColumn: 'person_id',
    alsoColumn: 'candidate_person_id',
    // `(batch_id, row_no)` is the primary key; a sample id has to name one row.
    idExpression: "batch_id || ':' || row_no",
  }),
  tableMover({
    entity: 'badge_sightings',
    table: 'unresolved_badge_sighting',
    personColumn: 'resolved_person_id',
  }),
]

/**
 * Phase 2's movers (P2-T01). Two rostering tables key on a person and both must follow him.
 *
 * They are declared HERE rather than in `operations/rostering` for two reasons that pull the
 * same way. The arrow: `operations` depends on `identity`, never the reverse, so this file
 * importing a rostering module would invert the one dependency rule CONVENTIONS §1 states
 * outright. And the property this file's own docstring is protecting — «is it registered?» is
 * answered by reading one file — survives only while the answer is in one file; a registry
 * assembled from imports scattered across nine phases is a registry whose gaps are invisible
 * until `movers-registered.spec.ts` finds them, which is a year of merges too late (PD-68).
 *
 * `pattern_assignment.person_id` is a segment of somebody's roster; `roster_pattern.person_id`
 * is a pattern NAMED AFTER HIM — Phosphate's «KK/ناجح» and «F/طاعي» (case B4). A merge that
 * left either behind would archive the man while his roster went on pointing at the archived
 * file, which is A6 again with different tables.
 *
 * `rostering_projection` is deliberately absent, and absent by DESIGN rather than by omission:
 * it carries no person column at all (0201, PD-67). It is a cache of a pure function of the
 * two tables above, so moving the man moves the inputs and the next refresh is simply right.
 */
const PHASE_2_MOVERS: readonly Mover[] = [
  tableMover({ entity: 'roster_assignments', table: 'pattern_assignment', personColumn: 'person_id' }),
  tableMover({ entity: 'personal_patterns', table: 'roster_pattern', personColumn: 'person_id' }),
]

/**
 * Phase 3's movers (P3-T02). Four attendance tables key on a person and all four follow him.
 *
 * Declared here for the two reasons the phase-2 block gives, which have not changed: the
 * arrow (`operations` depends on `identity`, never the reverse) and the property that «is it
 * registered?» is answered by reading one file. `movers-registered.spec.ts` found all four
 * within minutes of migration 0300 landing, which is exactly what it is for and the second
 * time it has done that job (phase 2's own handoff records the first).
 *
 * `punch_event` is APPEND-ONLY and still moves, and that is not a contradiction. PD-107's
 * column grant admits `person_id` precisely because resolution runs after the insert — the
 * punch's own facts (its instant, its badge, its device) are immutable and WHO IT BELONGS TO
 * is a conclusion, revisable when two files turn out to be one man. A punch left pointing at
 * an archived person is a day of work that disappears from his file, which is A6 with a
 * partition under it.
 *
 * `attendance_record` cannot collide on its `UNIQUE (person_id, employment_contract_id,
 * entry_date)` during a merge, and it is worth writing down why rather than discovering it:
 * a contract belongs to exactly one person, so the two men being merged hold DISJOINT
 * contracts, and after both contracts move to the survivor the records still differ in their
 * contract. The unique key would only bite if two persons could share a contract, which is
 * the thing `employment_contract.person_id` makes impossible.
 *
 * `attendance_adjustment`, `cleaning_action`, `import_batch`, `device_pull` and the sync
 * tables carry no person column at all — they key on a record, a batch or a device. And
 * `overtime_authorization.scope_ref` CAN hold a person id under `scope_kind = 'person_day'`
 * or `'person_period'`; it is NOT moved, deliberately, and is listed in the gate's own
 * NOT_MOVED with its reason: an authorisation is a signed document about a named man on a
 * named day, and rewriting whom it authorises would change what somebody signed.
 */
const PHASE_3_MOVERS: readonly Mover[] = [
  tableMover({ entity: 'attendance_records', table: 'attendance_record', personColumn: 'person_id' }),
  tableMover({ entity: 'punch_events', table: 'punch_event', personColumn: 'person_id' }),
  tableMover({ entity: 'punch_pairs', table: 'punch_pair', personColumn: 'person_id' }),
  tableMover({ entity: 'review_queue_items', table: 'review_queue_item', personColumn: 'person_id' }),
]

class InMemoryMoverRegistry implements MoverRegistry {
  /** Keyed by table, which is what makes the second registration for one table a throw. */
  private readonly movers = new Map<string, Mover>()

  register(mover: Mover): void {
    const existing = this.movers.get(mover.table)
    if (existing) {
      throw new Error(
        `a Mover for ${mover.table} is already registered as "${existing.entity}": two movers ` +
          'over one table move its rows twice and record two different counts for one move',
      )
    }
    for (const other of this.movers.values()) {
      if (other.entity === mover.entity) {
        throw new Error(
          `a Mover named "${mover.entity}" is already registered for ${other.table}: two movers ` +
            'under one entity collide in person_merge.moved, which is keyed by entity',
        )
      }
    }
    this.movers.set(mover.table, mover)
  }

  all(): readonly Mover[] {
    return [...this.movers.values()]
  }

  covered(): readonly { table: string; column: string }[] {
    return this.all().flatMap((mover) =>
      mover.personColumns.map((column) => ({ table: mover.table, column })),
    )
  }
}

/**
 * The process-wide registry. Phase 1's movers register HERE, at import time; a later phase
 * registers its own from its own module and this file imports that module, so the answer to
 * «is it registered?» stays one file long.
 */
const REGISTRY = new InMemoryMoverRegistry()
for (const mover of PHASE_1_MOVERS) REGISTRY.register(mover)
for (const mover of PHASE_2_MOVERS) REGISTRY.register(mover)
for (const mover of PHASE_3_MOVERS) REGISTRY.register(mover)

export function registry(): MoverRegistry {
  return REGISTRY
}
