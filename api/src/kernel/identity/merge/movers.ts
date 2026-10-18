import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter } from '../../audit/index.js'
import type { ScopeContext } from '../../iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { buildPersonDayClassificationService } from '../../../operations/classification/person-day.js'
import { recomputeReattributionShell } from '../../../operations/attendance/records/reattribution-shell.js'
import {
  liveCrossContractOverlap,
  liveCrossContractOverlapEvidence,
} from '../../../operations/attendance/cross-contract-overlap-live.js'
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
 * on one badge. After the merge they are one man's. The resolver now prefers a device row
 * over a site default, so different scope tuples alone no longer make a punch ambiguous.
 * This merge preview still reports different-scope pairs conservatively and leaves them
 * open; it does not check whether the scopes overlap or apply the resolver's precedence.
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

/** Two active primaries are valid on separate people and violate the partial unique
 * index after the contract mover repoints one person to the other (BD-B23). */
async function contractPrimaryConflicts(
  mergedPersonId: string,
  survivorPersonId: string,
): Promise<MoverPreview['conflicts']> {
  const { rows } = await appPool().query<{ id: string; person_id: string }>(
    `SELECT id, person_id FROM employment_contract
      WHERE person_id = ANY($1::text[]) AND is_primary AND status = 'active'
      ORDER BY CASE WHEN person_id = $2 THEN 0 ELSE 1 END, id`,
    [[mergedPersonId, survivorPersonId], survivorPersonId],
  )
  if (!rows.some((row) => row.person_id === mergedPersonId) ||
      !rows.some((row) => row.person_id === survivorPersonId)) return []
  return [{ reason: 'عقدان أساسيان نشطان', sample: rows.map((row) => row.id) }]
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
  tableMover({ entity: 'contracts', table: 'employment_contract', personColumn: 'person_id', conflicts: contractPrimaryConflicts }),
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
  // W3-14 / FR-EMP-5: the temporary coverage exception (0745) names the covering man
  // (`person_id`) and the absent colleague whose shift was covered (`absent_person_id`);
  // both are claims about a person and both follow him on merge. `roster_coverage_exception_day`
  // keys on the exception and the contract, never a person, so it needs no mover. The header's
  // 0745 trigger refuses a plain repoint; 0851 widens it to a merge only.
  tableMover({
    entity: 'coverage_exceptions',
    table: 'roster_coverage_exception',
    personColumn: 'person_id',
    alsoColumn: 'absent_person_id',
  }),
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
  // Keyed by (import_id, row_no) — no `id` column, the same shape as `mobilization_row`.
  tableMover({
    entity: 'timesheet_import_rows',
    table: 'timesheet_import_row',
    personColumn: 'person_id',
    idExpression: "import_id || ':' || row_no",
  }),
  tableMover({ entity: 'punch_events', table: 'punch_event', personColumn: 'person_id' }),
  tableMover({ entity: 'punch_pairs', table: 'punch_pair', personColumn: 'person_id' }),
  reviewQueueItemMover(),
]

/**
 * Queue rows have a denormalized `person_id` for reads AND a person id in their stable
 * `subject_ref`. Cross-contract overlap items are keyed by that subject, so moving only the
 * column strands the item. This mover rewrites both and folds any survivor-day duplicate into
 * the surviving open item; that item remains open, so the merge never releases a money gate.
 */
function reviewQueueItemMover(): Mover {
  return {
  entity: 'review_queue_items',
  table: 'review_queue_item',
  personColumns: ['person_id'],

  async preview(mergedPersonId): Promise<MoverPreview> {
    const { rows } = await appPool().query<{ id: string }>(
      'SELECT id FROM review_queue_item WHERE person_id = $1 ORDER BY id',
      [mergedPersonId],
    )
    return { entity: 'review_queue_items', count: rows.length, sample: rows.slice(0, SAMPLE_LIMIT).map((row) => row.id), conflicts: [] }
  },

  async move(mergedPersonId, survivorPersonId, tx, ctx): Promise<number> {
    const { rows: overlapItems } = await tx.query<{
      id: string
      legal_entity_id: string
      person_id: string | null
      subject_ref: Record<string, unknown>
      status: string
      evidence: Record<string, unknown>
    }>(
      `SELECT id, legal_entity_id, person_id, subject_ref, status, evidence
         FROM review_queue_item
        WHERE kind = 'cross_contract_overlap' AND status <> 'resolved'
          AND person_id = ANY($1::text[])
        ORDER BY legal_entity_id, subject_ref->>'entry_date',
                 (person_id = $2) DESC, id
        FOR UPDATE`,
      [[mergedPersonId, survivorPersonId], survivorPersonId],
    )
    const byPersonDay = new Map<string, typeof overlapItems>()
    for (const item of overlapItems) {
      const date = item.subject_ref['entry_date']
      if (typeof date !== 'string') continue
      const key = `${item.legal_entity_id}|${date}`
      byPersonDay.set(key, [...(byPersonDay.get(key) ?? []), item])
    }
    for (const items of byPersonDay.values()) {
      if (items.length < 2) continue
      const winner = items.find((item) => item.person_id === survivorPersonId) ?? items[0]!
      for (const duplicate of items) {
        if (duplicate.id === winner.id) continue
        if (!ctx) throw new Error('reviewQueueItemMover requires merge context to audit duplicate overlap supersession')
        const after = {
          status: 'resolved',
          resolution_kind: 'corrected',
          resolution_ref: { superseded_by_queue_item_id: winner.id },
          resolution_note: 'Superseded as a duplicate during person merge; the surviving overlap item remains open and money stays blocked.',
          resolved_by: ctx.principal.userAccountId,
        }
        await tx.query(
          `UPDATE review_queue_item
              SET status = 'resolved', resolution_kind = 'corrected',
                  resolution_ref = $2::jsonb, resolution_note = $3,
                  resolved_by = $4, resolved_at = now(), blocks_close = true
            WHERE id = $1`,
          [duplicate.id, JSON.stringify(after.resolution_ref), after.resolution_note, ctx.principal.userAccountId],
        )
        await createAuditWriter().write({
          actorId: ctx.principal.userAccountId,
          actorRole: ctx.principal.roles[0] ?? null,
          realm: ctx.principal.realm,
          legalEntityId: duplicate.legal_entity_id,
          entityType: 'review_queue_item',
          entityId: duplicate.id,
          action: 'update',
          before: duplicate,
          after,
          reason: after.resolution_note,
          reasonCodeId: null,
          ip: null,
          station: null,
          requestId: null,
        })
      }
    }
    const moved = await tx.query(
      `UPDATE review_queue_item
          SET person_id = $2,
              subject_ref = CASE WHEN kind = 'cross_contract_overlap'
                THEN jsonb_set(subject_ref, '{person_id}', to_jsonb($2::text), true)
                ELSE subject_ref END
        WHERE person_id = $1`,
      [mergedPersonId, survivorPersonId],
    )
    // Resolved overlap history also carries the canonical survivor subject after a merge.
    await tx.query(
      `UPDATE review_queue_item
          SET subject_ref = jsonb_set(subject_ref, '{person_id}', to_jsonb($2::text), true)
        WHERE kind = 'cross_contract_overlap' AND subject_ref->>'person_id' = $1
          AND person_id IS DISTINCT FROM $2`,
      [mergedPersonId, survivorPersonId],
    )
    for (const items of byPersonDay.values()) {
      const openItems = items.filter((item) => item.status !== 'resolved')
      if (openItems.length === 0) continue
      const winner = openItems.find((item) => item.person_id === survivorPersonId) ?? openItems[0]!
      const entryDate = winner.subject_ref['entry_date']
      if (typeof entryDate !== 'string') continue
      const live = await liveCrossContractOverlap(tx, winner.legal_entity_id, survivorPersonId, entryDate)
      const evidence = liveCrossContractOverlapEvidence(live)
      if (JSON.stringify(winner.evidence) === JSON.stringify(evidence)) continue
      await tx.query('UPDATE review_queue_item SET evidence = $2::jsonb, updated_at = now() WHERE id = $1', [
        winner.id,
        JSON.stringify(evidence),
      ])
      if (!ctx) throw new Error('reviewQueueItemMover requires merge context to audit overlap evidence refresh')
      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        legalEntityId: winner.legal_entity_id,
        entityType: 'review_queue_item',
        entityId: winner.id,
        action: 'update',
        before: { evidence: winner.evidence },
        after: { evidence, overlap_evidence_refreshed_after_person_merge: true },
        reason: 'PD-661 live overlap evidence refreshed during person merge',
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })
    }
    return moved.rowCount ?? 0
  },
  }
}

/**
 * The merged man's CURRENT person-day rows the survivor already holds for the same legal
 * entity and day — the collisions the mover must COMBINE rather than repoint. Everything
 * needed to build the replacement travels with them, BOTH statutory bounds included: a
 * differing bound is the one collision this layer cannot reconcile (PD-347).
 */
const PERSON_DAY_COLLISION_SQL = `
  SELECT m.id AS merged_id, s.id AS survivor_id,
         m.entry_date,
         s.legal_entity_id,
         s.total_actual_seconds        AS survivor_total,
         m.total_actual_seconds        AS merged_total,
         s.summed_contract_seconds    AS survivor_summed_contract_seconds,
         m.summed_contract_seconds    AS merged_summed_contract_seconds,
         s.statutory_day_seconds       AS survivor_bound,
         m.statutory_day_seconds       AS merged_bound,
         s.contract_count              AS survivor_contracts,
         m.contract_count              AS merged_contracts,
         s.contributing_contract_ids   AS survivor_contract_ids,
         m.contributing_contract_ids   AS merged_contract_ids
    FROM person_day_classification m
    JOIN person_day_classification s
      ON s.legal_entity_id = m.legal_entity_id
     AND s.person_id = $2
     AND s.entry_date = m.entry_date
     AND s.superseded_at IS NULL
   WHERE m.person_id = $1
     AND m.superseded_at IS NULL
     AND m.id <> ALL($3::text[])
     AND s.id <> ALL($3::text[])
   ORDER BY m.entry_date
`

const FROZEN_PERSON_DAY_IDS_SQL = `
  SELECT DISTINCT pdc.id
    FROM person_day_classification pdc
    CROSS JOIN LATERAL unnest(pdc.contributing_contract_ids) AS contribution(contract_id)
    JOIN employment_contract ec
      ON ec.id = contribution.contract_id AND ec.legal_entity_id = pdc.legal_entity_id
    JOIN accounting_period ap
      ON ap.department_id = ec.department_id AND ap.legal_entity_id = ec.legal_entity_id
     AND trim(ap.year_month) = to_char(pdc.entry_date, 'YYYY-MM')
   WHERE pdc.person_id = ANY($1::text[]) AND pdc.superseded_at IS NULL
     AND ap.status IN ('proposed', 'closed')
`

type PersonDayCollision = {
  merged_id: string
  survivor_id: string
  entry_date: string
  legal_entity_id: string
  survivor_total: number
  merged_total: number
  survivor_summed_contract_seconds: number
  merged_summed_contract_seconds: number
  survivor_bound: number
  merged_bound: number
  survivor_contracts: number
  merged_contracts: number
  survivor_contract_ids: string[]
  merged_contract_ids: string[]
}

const SIXTEEN_HOURS = 16 * 3600
const TWENTY_FOUR_HOURS = 24 * 3600

/** A collision is irreconcilable when the two rows were judged against different bounds. */
const differingBound = (collision: PersonDayCollision): boolean =>
  collision.survivor_bound !== collision.merged_bound

function irreconcilableBoundConflict(
  collisions: readonly PersonDayCollision[],
  mergedPersonId: string,
  survivorPersonId: string,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.MergeConflict,
    status: 409,
    messageAr:
      'لا يمكن دمج الملفّين: الرجلان يحملان سجلّ يوم-الشخص نفسه بحدّ يوم نظامي مختلف — ' +
      'الحدّ معامل امتثال لا يختاره الدمج؛ صحّح أحدهما ثم أعد الدمج',
    messageEn:
      'these two files cannot be merged: for the same person-day they carry different ' +
      'statutory_day_seconds values. The statutory bound is a compliance parameter, not a ' +
      'merge decision — reconcile one side, then merge',
    details: {
      survivor: survivorPersonId,
      merged: mergedPersonId,
      constraint: 'person_day_classification_statutory_bound',
      entries: collisions.map((collision) => ({
        entry_date: collision.entry_date,
        survivor_bound: collision.survivor_bound,
        merged_bound: collision.merged_bound,
      })),
    },
  })
}

/**
 * `person_day_classification`'s mover is NOT a plain `tableMover`, and the reason is its
 * lifecycle. The table is APPEND-ONLY SUPERSESSION (0401, PD-347): a surrogate `id` key,
 * `superseded_at`/`superseded_by`, and a partial unique index that admits exactly one
 * CURRENT row per `(legal_entity, person, date)` while superseded rows stay as evidence.
 *
 * A same-day duplicate-person merge routinely collides — both files hold a current row for
 * the same day — and the generic repoint would hit that partial index (a raw 23505, a 500
 * on the most dangerous write in the module). The rows cannot be merged by deleting one:
 * INV-10 gives the application role no DELETE and `inv-10.spec.ts` forbids the
 * SECURITY DEFINER that could reach past it. So the mover does what the lifecycle was
 * built for:
 *
 *   - a merged current row the survivor does not hold for that day is repointed (there is
 *     no collision, so the row simply follows him);
 *   - a true same-day collision with the SAME `statutory_day_seconds` is COMBINED into ONE
 *     new current row for the survivor — the sum of the two `total_actual_seconds`, the
 *     statutory split re-derived from that shared bound, the contract counts summed and the
 *     contract ids unioned — and BOTH originals are stamped `superseded_at`/`superseded_by`
 *     at the replacement. The partial unique index never sees two current rows: the
 *     originals are stamped before the replacement is inserted, in the merge's one
 *     transaction, and `superseded_by`'s self-FK is deferred to commit.
 *   - a collision whose two rows were judged against DIFFERENT bounds is IRRECONCILABLE at
 *     this layer: `statutory_day_seconds` is a compliance parameter (Art. 57/59, spec §3),
 *     not something a merge may pick between. `preview` reports it and `move` refuses with
 *     `MergeConflict` BEFORE any write, so nothing is repointed or superseded.
 *
 * Frozen current rows are left untouched. Mutable collisions are combined and reclassified
 * through the shared writer before commit, so only those rows stage a `time_overlap` result.
 */
const personDayMover: Mover = {
  entity: 'person_day_classifications',
  table: 'person_day_classification',
  personColumns: ['person_id'],

  async preview(mergedPersonId, survivorPersonId): Promise<MoverPreview> {
    const { rows: frozenRows } = await appPool().query<{ id: string }>(FROZEN_PERSON_DAY_IDS_SQL, [
      [mergedPersonId, survivorPersonId],
    ])
    const frozenIds = frozenRows.map((row) => row.id)
    const [{ rows: mergedRows }, { rows: collisions }] = await Promise.all([
      appPool().query<{ entry_date: string }>(
        `SELECT entry_date FROM person_day_classification
          WHERE person_id = $1 AND superseded_at IS NULL AND id <> ALL($2::text[])
          ORDER BY entry_date`,
        [mergedPersonId, frozenIds],
      ),
      appPool().query<PersonDayCollision>(PERSON_DAY_COLLISION_SQL, [
        mergedPersonId,
        survivorPersonId,
        frozenIds,
      ]),
    ])

    const irreconcilable = collisions.filter(differingBound)
    return {
      entity: 'person_day_classifications',
      count: mergedRows.length,
      sample: mergedRows.slice(0, SAMPLE_LIMIT).map((row) => row.entry_date),
      // Only the differing-bound collisions are a conflict; a same-bound collision is
      // reconciled by the move itself and is not something the operator has to settle.
      conflicts: irreconcilable.length
        ? [
            {
              reason:
                'both files carry a current person-day row for the same legal entity and date ' +
                'with DIFFERENT statutory_day_seconds; the statutory bound is a compliance ' +
                'parameter the merge cannot choose, so the merge will be refused until one ' +
                'side is reconciled',
              sample: irreconcilable.slice(0, SAMPLE_LIMIT).map((collision) => collision.entry_date),
            },
          ]
        : [],
    }

  },

  async move(mergedPersonId, survivorPersonId, tx, ctx): Promise<number> {
    const { rows: frozenRows } = await tx.query<{ id: string }>(FROZEN_PERSON_DAY_IDS_SQL, [
      [mergedPersonId, survivorPersonId],
    ])
    const frozenIds = frozenRows.map((row) => row.id)
    // 0. Read the collisions FIRST and refuse an irreconcilable one before any write, so a
    //    refusal leaves every row exactly where it was. The read is stable: the repoint in
    //    step 1 only affects rows with no survivor counterpart, and this query is filtered
    //    to the merged man's current rows.
    const { rows: collisions } = await tx.query<PersonDayCollision>(PERSON_DAY_COLLISION_SQL, [
      mergedPersonId,
      survivorPersonId,
      frozenIds,
    ])
    const irreconcilable = collisions.filter(differingBound)
    if (irreconcilable.length > 0) {
      throw irreconcilableBoundConflict(irreconcilable, mergedPersonId, survivorPersonId)
    }

    const { rows: movedDayKeys } = await tx.query<{ legal_entity_id: string; entry_date: string }>(
      `SELECT legal_entity_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date
         FROM person_day_classification
        WHERE person_id = ANY($1::text[]) AND superseded_at IS NULL
          AND id <> ALL($2::text[])
        ORDER BY legal_entity_id, entry_date`,
      [[mergedPersonId, survivorPersonId], frozenIds],
    )

    // 1. Repoint every current merged row the survivor does not already hold for that day.
    const repointed = await tx.query(
      `UPDATE person_day_classification m
          SET person_id = $2
        WHERE m.person_id = $1
          AND m.superseded_at IS NULL
          AND m.id <> ALL($3::text[])
          AND NOT EXISTS (
            SELECT 1 FROM person_day_classification s
             WHERE s.legal_entity_id = m.legal_entity_id
               AND s.person_id = $2
               AND s.entry_date = m.entry_date
               AND s.superseded_at IS NULL)`,
      [mergedPersonId, survivorPersonId, frozenIds],
    )

    // 2. Combine each same-bound collision into one current row and supersede both originals.
    for (const collision of collisions) {
      const replacementId = ulid()
      const total = collision.survivor_total + collision.merged_total
      const summedContractSeconds =
        collision.survivor_summed_contract_seconds + collision.merged_summed_contract_seconds
      const basic = Math.min(total, collision.survivor_bound)
      const overtime = Math.max(total - collision.survivor_bound, 0)
      const contributing = [...collision.survivor_contract_ids, ...collision.merged_contract_ids]

      // Stamp BOTH originals first — this frees the survivor's key for the partial unique
      // index. `superseded_by`'s self-FK is DEFERRABLE INITIALLY DEFERRED (0401), so naming
      // the replacement before it exists is checked at COMMIT.
      await tx.query(
        `UPDATE person_day_classification
            SET superseded_at = now(), superseded_by = $2
          WHERE id = ANY($1::text[])`,
        [[collision.merged_id, collision.survivor_id], replacementId],
      )
      await tx.query(
        `INSERT INTO person_day_classification
           (id, legal_entity_id, person_id, entry_date, total_actual_seconds,
            summed_contract_seconds, interval_union_seconds, overlap_seconds,
            statutory_basic_seconds, statutory_overtime_seconds, contract_count,
            contributing_contract_ids, trace_id, concurrency_check_kind, over_16h, over_24h,
            statutory_day_seconds, computed_at)
         VALUES ($1, $2, $3, $4::date, $5, $6, NULL, NULL, $7, $8, $9, $10::text[], NULL, $11, $12, $13,
                 $14, now())`,
        [
          replacementId,
          collision.legal_entity_id,
          survivorPersonId,
          collision.entry_date,
          total,
          summedContractSeconds,
          basic,
          overtime,
          collision.survivor_contracts + collision.merged_contracts,
          contributing,
          // Frozen rows were excluded before writes; mutable days are reclassified below before commit.
          'time_overlap',
          total > SIXTEEN_HOURS,
          total > TWENTY_FOUR_HOURS,
          collision.survivor_bound,
        ],
      )
    }

    await reclassifyMergedPersonDays(tx, survivorPersonId, movedDayKeys, ctx)

    // Each collision moved exactly one merged row, into the combined replacement.
    return (repointed.rowCount ?? 0) + collisions.length
  },
}

/** Reclassify merge-affected open person-days through PD-661's normal person-day service.
 * This recomputes physical intervals, the over-16h/24h alerts, and the dedicated overlap queue
 * through the shared writer (SLA, due date, idempotency, audit). Nearby dates are included so
 * cross-midnight overlap created by the identity merge is also reconciled. */
async function reclassifyMergedPersonDays(
  tx: import('../../../platform/db/tx.js').Tx,
  survivorPersonId: string,
  affectedDays: readonly { legal_entity_id: string; entry_date: string }[],
  ctx: ScopeContext | undefined,
): Promise<void> {
  const candidateDatesByEntity = new Map<string, Set<string>>()
  for (const affected of affectedDays) {
    const dates = candidateDatesByEntity.get(affected.legal_entity_id) ?? new Set<string>()
    const center = Date.parse(`${affected.entry_date}T00:00:00.000Z`)
    for (const offset of [-1, 0, 1]) {
      dates.add(new Date(center + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
    }
    candidateDatesByEntity.set(affected.legal_entity_id, dates)
  }

  // Phase 3 has already moved both attendance_record and punch_pair. Refresh the retained-shell
  // flag on the final identity so a merge cannot leave a stale flag after those two movers.
  for (const [legalEntityId, dates] of candidateDatesByEntity) {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM attendance_record
        WHERE legal_entity_id = $1 AND person_id = $2 AND entry_date = ANY($3::date[])
        ORDER BY entry_date, id`,
      [legalEntityId, survivorPersonId, [...dates]],
    )
    for (const row of rows) await recomputeReattributionShell(tx, row.id)
  }

  const classifier = buildPersonDayClassificationService()
  for (const [legalEntityId, dates] of candidateDatesByEntity) {
    const { rows } = await tx.query<{
      entry_date: string
      statutory_day_seconds: number
    }>(
      `SELECT pdc.entry_date::text AS entry_date, pdc.statutory_day_seconds
         FROM person_day_classification pdc
        WHERE pdc.legal_entity_id = $1 AND pdc.person_id = $2
          AND pdc.superseded_at IS NULL AND pdc.entry_date = ANY($3::date[])
          AND EXISTS (
            SELECT 1 FROM day_classification dc
            JOIN attendance_record ar ON ar.id = dc.attendance_record_id
            WHERE dc.legal_entity_id = pdc.legal_entity_id
              AND dc.person_id = pdc.person_id AND dc.entry_date = pdc.entry_date
              AND ar.legal_entity_id = pdc.legal_entity_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM day_classification dc
            JOIN attendance_record ar ON ar.id = dc.attendance_record_id
            JOIN employment_contract ec ON ec.id = ar.employment_contract_id
            JOIN accounting_period ap ON ap.department_id = ec.department_id
              AND trim(ap.year_month) = to_char(ar.entry_date, 'YYYY-MM')
            WHERE dc.legal_entity_id = pdc.legal_entity_id
              AND dc.person_id = pdc.person_id AND dc.entry_date = pdc.entry_date
              AND ap.status IN ('proposed', 'closed')
          )
        ORDER BY pdc.entry_date`,
      [legalEntityId, survivorPersonId, [...dates]],
    )
    if (rows.length === 0) continue
    await classifier.classifyMany(
      rows.map((row) => ({
        personId: survivorPersonId,
        entryDate: row.entry_date,
        statutoryDaySeconds: Number(row.statutory_day_seconds),
      })),
      {
        actorId: ctx?.principal.userAccountId ?? `merge:${survivorPersonId}`,
        actorRole: ctx?.principal.roles[0] ?? 'system',
        realm: ctx?.principal.realm ?? 'staff',
        requestId: `merge-person-day:${survivorPersonId}:${legalEntityId}`,
        reason: 'PD-661 reclassification after person merge',
        legalEntityId,
      },
    )
    await collapseMergedPersonDayAlerts(
      tx,
      survivorPersonId,
      legalEntityId,
      rows.map((row) => row.entry_date),
      ctx,
    )
  }
}

/** Reconcile threshold alerts against the merged classifier result: keep one current alert
 * when required, close every stale alert otherwise, and audit duplicate history. */
async function collapseMergedPersonDayAlerts(
  tx: import('../../../platform/db/tx.js').Tx,
  personId: string,
  legalEntityId: string,
  dates: readonly string[],
  ctx: ScopeContext | undefined,
): Promise<void> {
  if (dates.length === 0) return
  const { rows: dayRows } = await tx.query<{
    entry_date: string
    over_16h: boolean
    over_24h: boolean
  }>(
    `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, over_16h, over_24h
       FROM person_day_classification
      WHERE legal_entity_id = $1 AND person_id = $2 AND entry_date = ANY($3::date[])
        AND superseded_at IS NULL`,
    [legalEntityId, personId, dates],
  )
  const dayStatus = new Map(dayRows.map((row) => [row.entry_date, row]))
  const { rows } = await tx.query<{
    id: string
    kind: string
    entry_date: string
    subject_ref: Record<string, unknown>
    evidence: Record<string, unknown>
    detected_at: Date
  }>(
    `SELECT id, kind, subject_ref, evidence, detected_at,
            subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item
      WHERE legal_entity_id = $1 AND person_id = $2
        AND kind = ANY($3::text[]) AND status <> 'resolved'
        AND subject_ref->>'entry_date' = ANY($4::text[])
      ORDER BY kind, subject_ref->>'entry_date', detected_at, id
      FOR UPDATE`,
    [legalEntityId, personId, ['over_16h_person_day', 'over_24h_person_day'], dates],
  )
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = `${row.kind}|${row.entry_date}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  for (const [key, alerts] of groups) {
    const separator = key.indexOf('|')
    const kind = key.slice(0, separator)
    const entryDate = key.slice(separator + 1)
    const expected = dayStatus.get(entryDate)
    const shouldRemainOpen = kind === 'over_16h_person_day'
      ? (expected?.over_16h ?? false)
      : (expected?.over_24h ?? false)
    const winner = shouldRemainOpen ? alerts[0] : undefined
    const toResolve = winner ? alerts.slice(1) : alerts
    if (toResolve.length === 0) continue
    if (!ctx) throw new Error('person-day alert reconciliation after merge requires audit context')
    for (const duplicate of toResolve) {
      const resolutionRef = winner
        ? { superseded_by_queue_item_id: winner.id }
        : { reclassified_after_merge: true }
      const resolutionNote = winner
        ? 'Duplicate person-day alert superseded during person merge; the live classification result remains authoritative.'
        : 'Person-day alert resolved after merge reclassification showed the threshold is no longer exceeded.'
      await tx.query(
        `UPDATE review_queue_item
            SET status = 'resolved', resolution_kind = 'acknowledged',
                resolution_ref = $2::jsonb, resolution_note = $3,
                resolved_by = $4, resolved_at = now()
          WHERE id = $1`,
        [duplicate.id, JSON.stringify(resolutionRef), resolutionNote, ctx.principal.userAccountId],
      )
      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        legalEntityId,
        entityType: 'review_queue_item',
        entityId: duplicate.id,
        action: 'update',
        before: duplicate,
        after: {
          status: 'resolved',
          resolution_kind: 'acknowledged',
          resolution_ref: resolutionRef,
          resolution_note: resolutionNote,
        },
        reason: 'PD-661 person-day alerts reconciled after merge reclassification',
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })
    }
  }
}

/**
 * Phase 4's movers (P4-T02). Two classification tables key on a person and both must
 * follow him; declared here for the same two reasons the phase-2/3 blocks give (the
 * `operations → identity` arrow, and «is it registered?» staying one file long).
 *
 * `day_classification` takes the ordinary `tableMover` and that is correct rather than
 * lazy: its unique key is `attendance_record_id` (0400), which is NOT person-keyed, so
 * repointing `person_id` can never collide. It is assessed independently of its
 * person-day sibling for exactly this reason — the PK that makes the sibling collide
 * is absent here.
 *
 * `person_day_classification` needs the bespoke mover above. `midnight_ph_decision`
 * and `classification_run` carry no person column and need no mover; the classification
 * trace lives in the partitioned `resolution_trace`, which has none either.
 */
const PHASE_4_MOVERS: readonly Mover[] = [
  tableMover({
    entity: 'day_classifications',
    table: 'day_classification',
    personColumn: 'person_id',
  }),
  personDayMover,
]

/**
 * Phase 5's movers (P5-T03, PD-378). Twelve payroll tables key on a person; ten take the
 * ordinary `tableMover` because nothing on them is unique per person, and the money they
 * carry is HISTORY that follows the man (a slip, a settlement, an instruction, an advance,
 * a leave balance, a transfer, a suspense balance, a cycle participation, an EOS accrual).
 *
 * Two are keyed per PERSON-MONTH — `ss_assessment (person_id, year_month)` (BR-9c: ONE
 * subscription per person) and `person_month_deduction (person_id, year_month, line_type)`
 * (INV-20) — and a merge of two files that BOTH carry a row for one month would either
 * violate the key or silently keep two subscriptions. Neither is a merge decision: those
 * rows are the evidence of money already deducted, and reconciling them is a payroll
 * correction (فروقات, spec §2.13), not a repoint. Both movers therefore REFUSE the merge
 * on a colliding month (409 MergeConflict, the identifier precedent above) and repoint
 * cleanly when no month collides. `pay_cycle_participation` is keyed per (cycle, contract)
 * — the contract already moved with phase 1's mover, so its `person_id` simply follows.
 */
const PERSON_MONTH_COLLISION_SQL = (table: string, extra: string): string => `
  SELECT m.year_month${extra ? `, m.${extra}` : ''}
    FROM ${table} m
    JOIN ${table} s
      ON s.person_id = $2
     AND s.year_month = m.year_month${extra ? ` AND s.${extra} = m.${extra}` : ''}
   WHERE m.person_id = $1
   ORDER BY 1
`

function personMonthConflicts(table: string, extra: string, what: string) {
  return async (
    mergedPersonId: string,
    survivorPersonId: string,
  ): Promise<MoverPreview['conflicts']> => {
    const { rows } = await appPool().query<{ year_month: string }>(
      PERSON_MONTH_COLLISION_SQL(table, extra),
      [mergedPersonId, survivorPersonId],
    )
    if (rows.length === 0) return []
    return [
      {
        reason:
          `${what}: both files carry a row for the same month — a person has ONE ` +
          '(BR-9c / INV-20); reconcile one side as فروقات, then merge',
        sample: rows.slice(0, SAMPLE_LIMIT).map((row) => row.year_month),
      },
    ]
  }
}

function personMonthMover(spec: {
  entity: string
  table: string
  extra: string
  what: string
  /** The row key for the preview sample when the table has no `id` (ss_assessment is keyed by person-month). */
  idExpression?: string
}): Mover {
  const plain = tableMover({
    entity: spec.entity,
    table: spec.table,
    personColumn: 'person_id',
    conflicts: personMonthConflicts(spec.table, spec.extra, spec.what),
    ...(spec.idExpression ? { idExpression: spec.idExpression } : {}),
  })
  return {
    ...plain,
    async move(mergedPersonId, survivorPersonId, tx): Promise<number> {
      const { rows } = await tx.query<{ year_month: string }>(
        PERSON_MONTH_COLLISION_SQL(spec.table, spec.extra),
        [mergedPersonId, survivorPersonId],
      )
      if (rows.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.MergeConflict,
          status: 409,
          messageAr:
            'لا يمكن دمج الملفّين: الرجلان يحملان صفّ الشهر نفسه في ' +
            `${spec.table} — للشخص اشتراك واحد؛ سوِّ أحدهما كفروقات ثم أعد الدمج`,
          messageEn:
            `these two files cannot be merged: both carry a ${spec.table} row for the same ` +
            'month, and a person has ONE (BR-9c / INV-20). Reconcile one side as a settlement ' +
            'component, then merge',
          details: {
            survivor: survivorPersonId,
            merged: mergedPersonId,
            constraint: spec.table === 'ss_assessment'
              ? 'ss_assessment_person_month'
              : 'person_month_deduction_one_per_person_month_type',
            entries: rows.map((row) => row.year_month),
          },
        })
      }
      return plain.move(mergedPersonId, survivorPersonId, tx)
    },
  }
}

const PHASE_5_MOVERS: readonly Mover[] = [
  tableMover({ entity: 'payslips', table: 'payslip', personColumn: 'person_id' }),
  tableMover({ entity: 'settlements', table: 'settlement', personColumn: 'person_id' }),
  // Transmitted differences are retained settlement history. Migration 1300 allows the
  // identity merge to change only this person key while preserving the money and decision.
  tableMover({
    entity: 'transmitted_differences',
    table: 'payroll_transmitted_difference',
    personColumn: 'person_id',
  }),
  tableMover({ entity: 'payment_instructions', table: 'payment_instruction', personColumn: 'person_id' }),
  tableMover({ entity: 'suspense_balances', table: 'suspense_balance', personColumn: 'person_id' }),
  tableMover({ entity: 'advances', table: 'advance', personColumn: 'person_id' }),
  // PD-578's negative-net decision records follow the man like his slips: a decision, an
  // open suspension and a carried debt are money history about HIS net, never re-decided by
  // a merge. The decision table is keyed by its override.
  tableMover({
    entity: 'negative_net_decisions',
    table: 'payroll_negative_net_decision',
    personColumn: 'person_id',
    idExpression: 'override_id',
  }),
  tableMover({ entity: 'negative_net_suspensions', table: 'payroll_negative_net_suspension', personColumn: 'person_id' }),
  tableMover({ entity: 'carried_negative_nets', table: 'payroll_carried_negative_net', personColumn: 'person_id' }),
  tableMover({ entity: 'leave_balances', table: 'leave_balance', personColumn: 'person_id' }),
  tableMover({ entity: 'leave_requests', table: 'leave_request', personColumn: 'person_id' }),
  tableMover({ entity: 'internal_transfers', table: 'internal_transfer', personColumn: 'person_id' }),
  tableMover({ entity: 'eos_accruals', table: 'eos_accrual', personColumn: 'person_id' }),
  tableMover({
    entity: 'pay_cycle_participations',
    table: 'pay_cycle_participation',
    personColumn: 'person_id',
    idExpression: "pay_cycle_id || ':' || employment_contract_id",
  }),
  personMonthMover({
    entity: 'ss_assessments',
    table: 'ss_assessment',
    extra: '',
    what: 'social-security assessment',
    idExpression: "person_id || ':' || year_month",
  }),
  personMonthMover({
    entity: 'person_month_deductions',
    table: 'person_month_deduction',
    extra: 'line_type',
    what: 'person-month deduction',
  }),
]

/**
 * Phase 7's movers (P7-T01). Four billing tables key on a person, and every one is a claim
 * about the man that must follow him through a merge — the classification output his record
 * produced (`billing_classification`), the line the invoice aggregated (`billing_line`), a
 * person-specific quoted rate (`price_list_item.person_id`, spec §1.3/§2.11) and a
 * person-specific quotation line (`quotation_line`). The gate
 * (`gates/p1/movers-registered.spec.ts`, FR-EMP-5) discovers these four from the catalog,
 * and registering them here is what keeps a merge from silently leaving billing rows
 * pointing at an archived person.
 *
 * Three take the ordinary `tableMover`. `price_list_item` does not: its LIVE cell is UNIQUE
 * per (list, title, grade, hour_class, person) NULLS NOT DISTINCT (0707), so a merge whose
 * two files each hold a PERSON price for the SAME cell would violate it. Which of the two
 * quoted rates is the man's is a real merge decision, so it is REFUSED with 409
 * `MergeConflict` (PD-55, the person-month precedent above) — never a silent repoint and
 * never a raw constraint failure.
 */
const PRICE_LIST_PERSON_COLLISION_SQL = `
  SELECT m.price_list_id || ':' || m.billing_title_id || ':' || m.grade_id || ':' || m.hour_class AS cell
    FROM price_list_item m
    JOIN price_list_item s
      ON s.person_id = $2
     AND s.price_list_id = m.price_list_id
     AND s.billing_title_id = m.billing_title_id
     AND s.grade_id = m.grade_id
     AND s.hour_class = m.hour_class
     AND s.archived_at IS NULL
   WHERE m.person_id = $1
     AND m.archived_at IS NULL
   ORDER BY 1
`

const priceListItemMover: Mover = (() => {
  const plain = tableMover({
    entity: 'price_list_items',
    table: 'price_list_item',
    personColumn: 'person_id',
    conflicts: async (mergedPersonId, survivorPersonId) => {
      const { rows } = await appPool().query<{ cell: string }>(
        PRICE_LIST_PERSON_COLLISION_SQL,
        [mergedPersonId, survivorPersonId],
      )
      if (rows.length === 0) return []
      return [
        {
          reason:
            'person-specific price: both files hold a rate for the same price-list cell — ' +
            'reconcile the two rates, then merge',
          sample: rows.slice(0, SAMPLE_LIMIT).map((row) => row.cell),
        },
      ]
    },
  })
  return {
    ...plain,
    async move(mergedPersonId, survivorPersonId, tx): Promise<number> {
      const { rows } = await tx.query<{ cell: string }>(PRICE_LIST_PERSON_COLLISION_SQL, [
        mergedPersonId,
        survivorPersonId,
      ])
      if (rows.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.MergeConflict,
          status: 409,
          messageAr:
            'لا يمكن دمج الملفّين: الرجلان يحملان سعراً شخصياً للخلية نفسها في قائمة الأسعار — ' +
            'سوِّ السعرين ثم أعد الدمج',
          messageEn:
            'these two files cannot be merged: both carry a person-specific rate for the same ' +
            'price-list cell. Reconcile the two rates, then merge',
          details: {
            survivor: survivorPersonId,
            merged: mergedPersonId,
            constraint: 'price_list_item_live',
            entries: rows.map((row) => row.cell),
          },
        })
      }
      return plain.move(mergedPersonId, survivorPersonId, tx)
    },
  }
})()

const PHASE_7_MOVERS: readonly Mover[] = [
  tableMover({
    entity: 'billing_classifications',
    table: 'billing_classification',
    personColumn: 'person_id',
  }),
  tableMover({ entity: 'billing_lines', table: 'billing_line', personColumn: 'person_id' }),
  priceListItemMover,
  tableMover({ entity: 'quotation_lines', table: 'quotation_line', personColumn: 'person_id' }),
]

/** A-16/W1-1 — one live opening plan per batch/key cannot be combined during a merge. */
const OPENING_BALANCE_PLAN_CONFLICTS_SQL = `
  SELECT m.id AS merged_plan_id, s.id AS survivor_plan_id
    FROM opening_balance_plan m
    JOIN opening_balance_plan s
      ON s.legal_entity_id = m.legal_entity_id
     AND s.batch_id = m.batch_id
     AND s.person_id = $2
     AND s.kind = m.kind
     AND s.status <> 'void'
   WHERE m.person_id = $1
     AND m.status <> 'void'
     AND (
       (m.kind = 'advance_plan' AND m.voucher_no = s.voucher_no)
       OR (m.kind = 'leave_balance' AND m.leave_type_id = s.leave_type_id)
       OR m.kind IN ('ss_registered_wage', 'hire_date', 'withheld_unvouchered')
     )
   ORDER BY m.batch_id, m.kind, m.id
`

async function openingBalancePlanConflicts(
  mergedPersonId: string,
  survivorPersonId: string,
): Promise<Array<{ merged_plan_id: string; survivor_plan_id: string }>> {
  const { rows } = await appPool().query<{ merged_plan_id: string; survivor_plan_id: string }>(
    OPENING_BALANCE_PLAN_CONFLICTS_SQL,
    [mergedPersonId, survivorPersonId],
  )
  return rows
}

const openingBalancePlanMover: Mover = (() => {
  const plain = tableMover({
    entity: 'opening_balance_plans',
    table: 'opening_balance_plan',
    personColumn: 'person_id',
    conflicts: async (mergedPersonId, survivorPersonId) => {
      const rows = await openingBalancePlanConflicts(mergedPersonId, survivorPersonId)
      return rows.length === 0 ? [] : [{
        reason:
          'both people hold a non-void opening plan in the same batch on a one-per-person key; ' +
          'void one plan explicitly before merging — plans are never combined automatically',
        sample: rows.slice(0, SAMPLE_LIMIT).flatMap((row) => [row.merged_plan_id, row.survivor_plan_id]),
      }]
    },
  })
  return {
    ...plain,
    async move(mergedPersonId, survivorPersonId, tx): Promise<number> {
      const { rows } = await tx.query<{ merged_plan_id: string; survivor_plan_id: string }>(
        OPENING_BALANCE_PLAN_CONFLICTS_SQL,
        [mergedPersonId, survivorPersonId],
      )
      if (rows.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.MergeConflict,
          status: 409,
          messageAr: 'لا يمكن دمج الملفّين: لكل منهما بند رصيد افتتاحي حي بالمفتاح نفسه — ألغِ أحد البندين ثم أعد الدمج',
          messageEn: 'these two files cannot be merged: both hold a live opening-balance plan on the same key; void one explicitly, then merge',
          details: {
            survivor: survivorPersonId,
            merged: mergedPersonId,
            constraint: 'opening_balance_plan_batch_person_kind_unique',
            plan_ids: rows.map((row) => ({ merged: row.merged_plan_id, survivor: row.survivor_plan_id })),
          },
        })
      }
      return plain.move(mergedPersonId, survivorPersonId, tx)
    },
  }
})()

const PHASE_8_MOVERS: readonly Mover[] = [openingBalancePlanMover]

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
for (const mover of PHASE_4_MOVERS) REGISTRY.register(mover)
for (const mover of PHASE_5_MOVERS) REGISTRY.register(mover)
for (const mover of PHASE_7_MOVERS) REGISTRY.register(mover)
for (const mover of PHASE_8_MOVERS) REGISTRY.register(mover)

export function registry(): MoverRegistry {
  return REGISTRY
}
