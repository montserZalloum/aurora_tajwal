import type { MergeCandidateRow, MergeCandidateStatus, MergeMatchSignal } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import { scoped, type ScopeContext } from '../../iam/index.js'
import type { MergeCandidateQuery } from '../index.js'
import { personInScopeClause, personScopeColumns, type Queryable } from '../person.repository.js'

/**
 * `merge_candidate` and `person_merge` — the SQL half of P1-T08, kept apart from
 * `merge.service.ts` for `search.ts`'s reason: the scanner is the one query case A5 is
 * about, and a reviewer should be able to read it start to finish in one file.
 *
 * **A name is not in here.** Not as a join key, not as a filter, not as a similarity
 * function — `merge_candidate_matched_on_is_evidence` (0103) refuses the value `name` at
 * the schema, and this file gives it nothing to refuse. سامي العموش is two men behind one
 * identical `name_ar`; the scanner must propose nothing for that pair while still proposing
 * the pair that shares a passport, and it manages both by never looking at the string.
 *
 * Every date column is cast to `::text` in a SELECT list for `person.repository.ts`'s
 * reason: pg's default parser turns a `DATE` into a JS `Date` at UTC midnight, and a
 * business date is a `yyyy-MM-dd` string here. `TIMESTAMPTZ` stays an instant.
 */

const CANDIDATE_COLUMNS = `
  mc.id, mc.person_a_id, mc.person_b_id, mc.score, mc.matched_on, mc.status,
  mc.detected_at, mc.reviewed_by, mc.reviewed_at, mc.merge_id
`

export type MergeCandidateDbRow = {
  id: string
  person_a_id: string
  person_b_id: string
  score: string
  matched_on: string[]
  status: MergeCandidateStatus
  detected_at: Date | string
  reviewed_by: string | null
  reviewed_at: Date | string | null
  merge_id: string | null
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

export function mapCandidateRow(row: MergeCandidateDbRow): MergeCandidateRow {
  return {
    id: row.id,
    person_a_id: row.person_a_id,
    person_b_id: row.person_b_id,
    // NUMERIC comes back as a STRING and stays one (platform/db's type-parser override):
    // `0.50` is the weight the module declares, and a float that has lost precision cannot
    // be recovered (INV-5).
    score: row.score,
    matched_on: row.matched_on as MergeMatchSignal[],
    status: row.status,
    detected_at: toIso(row.detected_at) as string,
    reviewed_by: row.reviewed_by,
    reviewed_at: toIso(row.reviewed_at),
    merge_id: row.merge_id,
  }
}

// ------------------------------------------------------------------- scoping

/**
 * The ids of every person the caller may see, as a subquery.
 *
 * The same predicate `PersonService.list` and `get` apply (§2.7): `scoped()`'s mandatory
 * legal-entity floor, plus the contract-level grant under which a person is visible when
 * ANY of his live contracts is in scope. A scoped list of people in front of an unscoped
 * merge queue is the same leak with one more click before it — and the queue names people
 * by id, which is the whole of what a duplicate scan discloses.
 */
export function scopedPersonIds(ctx: ScopeContext): { text: string; values: unknown[] } {
  const values: unknown[] = []
  const conditions: string[] = []
  const inScope = personInScopeClause(ctx, values)
  if (inScope) conditions.push(inScope)
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
  return scoped(
    { text: `SELECT p.id FROM person p${where}`, values },
    ctx,
    personScopeColumns(ctx),
  )
}

/**
 * The population a scan compares: everybody the caller may see who has not already been
 * merged away. An archived person stays in it on purpose — `person_national_id_live` is
 * unique over the NON-archived rows, so a shared national id (the strongest signal there
 * is, 0.60) can only ever be a live man against an archived one. Dropping the archived
 * side would leave that weight unreachable, which is A6's shape exactly: the duplicate
 * nobody could see was the one the strongest evidence pointed at.
 */
export function scannedPopulation(ctx: ScopeContext): { text: string; values: unknown[] } {
  const values: unknown[] = []
  const conditions = ['p.merged_into_person_id IS NULL']
  const inScope = personInScopeClause(ctx, values)
  if (inScope) conditions.push(inScope)
  return scoped(
    {
      text: `SELECT p.id, p.national_id, p.passport_no, p.birth_date, p.phone, p.status
               FROM person p
              WHERE ${conditions.join(' AND ')}`,
      values,
    },
    ctx,
    personScopeColumns(ctx),
  )
}

// --------------------------------------------------------------------- scan

/**
 * §2.3's four signals, as four JOINS ON IDS.
 *
 * `identifier_value` is «the same value on the same scope over overlapping periods» — the
 * one shape that means two files claim one badge at one moment. The same digits on ANOTHER
 * device belong to somebody else and are not a near miss (0103's header), and the same
 * digits on the same reader in a LATER period are a badge that was reassigned, which is a
 * new holder rather than a duplicate file.
 *
 * A pair is only proposed when at least one of the two is still live: two archived files
 * are a question nobody is being asked.
 */
const SCAN_PAIRS_SQL = (population: string) => `
  WITH pop AS (${population}),
  signal AS (
    SELECT a.id AS a_id, b.id AS b_id, 'national_id' AS signal
      FROM pop a JOIN pop b ON b.id > a.id AND b.national_id = a.national_id
     WHERE a.national_id IS NOT NULL
    UNION ALL
    SELECT a.id, b.id, 'passport_no'
      FROM pop a JOIN pop b ON b.id > a.id AND b.passport_no = a.passport_no
     WHERE a.passport_no IS NOT NULL
    UNION ALL
    SELECT a.id, b.id, 'birth_date_phone'
      FROM pop a JOIN pop b
        ON b.id > a.id AND b.birth_date = a.birth_date AND b.phone = a.phone
     WHERE a.birth_date IS NOT NULL AND a.phone IS NOT NULL
    UNION ALL
    SELECT DISTINCT a.id, b.id, 'identifier_value'
      FROM pop a
      JOIN person_identifier ia ON ia.person_id = a.id
      JOIN person_identifier ib
        ON ib.value = ia.value
       AND COALESCE(ib.scope_device_serial, '') = COALESCE(ia.scope_device_serial, '')
       AND COALESCE(ib.scope_site_id, '') = COALESCE(ia.scope_site_id, '')
       AND daterange(ia.valid_from, ia.valid_to, '[)') && daterange(ib.valid_from, ib.valid_to, '[)')
      JOIN pop b ON b.id = ib.person_id AND b.id > a.id
  )
  SELECT s.a_id, s.b_id, array_agg(DISTINCT s.signal ORDER BY s.signal) AS matched_on
    FROM signal s
    JOIN pop pa ON pa.id = s.a_id
    JOIN pop pb ON pb.id = s.b_id
   WHERE pa.status <> 'archived' OR pb.status <> 'archived'
   GROUP BY s.a_id, s.b_id
   ORDER BY s.a_id, s.b_id
`

export type ScannedPair = { a_id: string; b_id: string; matched_on: MergeMatchSignal[] }

export async function scanPairs(
  ctx: ScopeContext,
  queryable: Queryable = appPool(),
): Promise<ScannedPair[]> {
  const population = scannedPopulation(ctx)
  const { rows } = await queryable.query<ScannedPair>(
    SCAN_PAIRS_SQL(population.text),
    population.values,
  )
  return rows
}

export async function countPopulation(
  ctx: ScopeContext,
  queryable: Queryable = appPool(),
): Promise<number> {
  const population = scannedPopulation(ctx)
  const { rows } = await queryable.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM (${population.text}) pop`,
    population.values,
  )
  // `count(*)` arrives as a STRING (platform/db keeps INT8 unparsed); this is a row count,
  // not money, and parsing it is the only honest way to hand back a `number`.
  return Number(rows[0]?.count ?? '0')
}

/**
 * The score, summed BY POSTGRES over `NUMERIC`.
 *
 * `score` is `NUMERIC(5, 2)` at rest and a decimal string on the wire, and JavaScript
 * arithmetic on it is banned outright (INV-5, `pnpm lint:money`). Summing the weights in
 * the database keeps the arithmetic exact and keeps `MERGE_SIGNAL_WEIGHTS` the single
 * declaration of what a signal is worth: the weights arrive as parameters, so a weight
 * changed in the module changes the score with no SQL edit at all.
 */
const SCORE_CTE = `
  scored AS (
    SELECT COALESCE(SUM(w.weight), 0)::numeric AS score
      FROM unnest($2::text[], $3::numeric[]) AS w(signal, weight)
     WHERE w.signal = ANY($1::text[])
  )
`

/** `$1` matched_on, `$2` signal names, `$3` weights, `$4` the pending threshold. */
function scoreParams(args: ScoreParams): unknown[] {
  return [[...args.matchedOn], [...args.signalNames], [...args.signalWeights], args.threshold]
}

type ScoreParams = {
  matchedOn: readonly MergeMatchSignal[]
  signalNames: readonly string[]
  signalWeights: readonly string[]
  threshold: string
}

export async function findCandidateForPair(
  queryable: Queryable,
  a: string,
  b: string,
): Promise<MergeCandidateDbRow | undefined> {
  const { rows } = await queryable.query<MergeCandidateDbRow>(
    `SELECT ${CANDIDATE_COLUMNS}
       FROM merge_candidate mc
      WHERE LEAST(mc.person_a_id, mc.person_b_id) = LEAST($1, $2)
        AND GREATEST(mc.person_a_id, mc.person_b_id) = GREATEST($1, $2)`,
    [a, b],
  )
  return rows[0]
}

/** A pair nobody has proposed yet. `DO NOTHING` because two scans may race. */
export async function insertCandidate(
  queryable: Queryable,
  args: { id: string; a: string; b: string } & ScoreParams,
): Promise<MergeCandidateDbRow | undefined> {
  const { rows } = await queryable.query<MergeCandidateDbRow>(
    `WITH ${SCORE_CTE}
     INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
     SELECT $5, $6, $7, scored.score, $1::text[],
            CASE WHEN scored.score >= $4::numeric THEN 'pending' ELSE 'weak' END
       FROM scored
     ON CONFLICT DO NOTHING
     RETURNING id, person_a_id, person_b_id, score, matched_on, status, detected_at,
               reviewed_by, reviewed_at, merge_id`,
    [...scoreParams(args), args.id, args.a, args.b],
  )
  return rows[0]
}

/**
 * Rescoring an OPEN candidate. A `dismissed`, `confirmed` or `merged` row is a decision a
 * human already made about two people and is never rewritten by a machine (INV-10's
 * spirit: the row stays, and it keeps saying what it said).
 */
export async function rescoreCandidate(
  queryable: Queryable,
  args: { id: string } & ScoreParams,
): Promise<MergeCandidateDbRow | undefined> {
  const { rows } = await queryable.query<MergeCandidateDbRow>(
    `WITH ${SCORE_CTE}
     UPDATE merge_candidate mc
        SET score = scored.score,
            matched_on = $1::text[],
            status = CASE WHEN scored.score >= $4::numeric THEN 'pending' ELSE 'weak' END,
            detected_at = now()
       FROM scored
      WHERE mc.id = $5 AND mc.status IN ('pending', 'weak')
     RETURNING mc.id, mc.person_a_id, mc.person_b_id, mc.score, mc.matched_on, mc.status,
               mc.detected_at, mc.reviewed_by, mc.reviewed_at, mc.merge_id`,
    [...scoreParams(args), args.id],
  )
  return rows[0]
}

// --------------------------------------------------------------------- list

export async function listCandidates(
  query: MergeCandidateQuery,
  ctx: ScopeContext,
): Promise<{ rows: MergeCandidateDbRow[]; total_row_count: number }> {
  const visible = scopedPersonIds(ctx)
  const values = [...visible.values]
  const conditions = [
    'mc.person_a_id IN (SELECT id FROM visible)',
    'mc.person_b_id IN (SELECT id FROM visible)',
  ]
  if (query.status) {
    values.push(query.status)
    conditions.push(`mc.status = $${values.length}`)
  }

  values.push(query.limit, query.offset)
  const limitIdx = values.length - 1
  const offsetIdx = values.length

  const { rows } = await appPool().query<
    MergeCandidateDbRow & { total_row_count: number; __paged_list_row_present: boolean }
  >(
    `WITH visible AS (${visible.text}),
     filtered AS MATERIALIZED (
       SELECT ${CANDIDATE_COLUMNS}
         FROM merge_candidate mc
        WHERE ${conditions.join(' AND ')}
     ),
     aggregate AS (
       SELECT count(*)::int AS total_row_count FROM filtered
     ),
     page AS (
       SELECT filtered.*, true AS __paged_list_row_present
         FROM filtered
        ORDER BY score DESC, detected_at DESC, id ASC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
     )
     SELECT page.*, aggregate.total_row_count
       FROM aggregate
       LEFT JOIN page ON true
      ORDER BY page.score DESC NULLS LAST, page.detected_at DESC NULLS LAST, page.id ASC NULLS LAST`,
    values,
  )

  const pageRows = rows.filter((row) => row.__paged_list_row_present)
  return {
    rows: pageRows.map(({ total_row_count: _total, __paged_list_row_present: _present, ...row }) => row),
    total_row_count: Number(rows[0]?.total_row_count ?? 0),
  }
}

export async function readCandidateOrThrow(
  queryable: Queryable,
  id: string,
): Promise<MergeCandidateDbRow> {
  const { rows } = await queryable.query<MergeCandidateDbRow>(
    `SELECT ${CANDIDATE_COLUMNS} FROM merge_candidate mc WHERE mc.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`merge candidate ${id} does not exist`)
  return row
}

/** `dismissed` with the reviewer and the reason. The row is KEPT (INV-10). */
export async function dismissCandidate(
  tx: Tx,
  args: { id: string; by: string },
): Promise<MergeCandidateDbRow> {
  const { rows } = await tx.query<MergeCandidateDbRow>(
    `UPDATE merge_candidate mc
        SET status = 'dismissed', reviewed_by = $2, reviewed_at = now()
      WHERE mc.id = $1
     RETURNING mc.id, mc.person_a_id, mc.person_b_id, mc.score, mc.matched_on, mc.status,
               mc.detected_at, mc.reviewed_by, mc.reviewed_at, mc.merge_id`,
    [args.id, args.by],
  )
  const row = rows[0]
  if (!row) throw new Error(`merge candidate ${args.id} does not exist`)
  return row
}

// ------------------------------------------------------------------ execute

/**
 * The redirect, set together with the archival because `person_merged_is_archived` makes
 * the two inseparable at the schema — and because a merged man who stayed `active` would
 * go on appearing in every list while his history sat somewhere else.
 */
export async function archiveIntoSurvivor(
  tx: Tx,
  args: { mergedPersonId: string; survivorPersonId: string },
): Promise<void> {
  await tx.query(
    `UPDATE person
        SET status = 'archived', archived_at = now(), merged_into_person_id = $2
      WHERE id = $1`,
    [args.mergedPersonId, args.survivorPersonId],
  )
}

export async function insertPersonMerge(
  tx: Tx,
  args: {
    id: string
    survivorPersonId: string
    mergedPersonId: string
    actorId: string
    reasonCodeId: string
    note: string | null
    moved: Record<string, number>
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO person_merge
       (id, surviving_person_id, merged_person_id, actor_id, reason_code_id, note, moved)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      args.id,
      args.survivorPersonId,
      args.mergedPersonId,
      args.actorId,
      args.reasonCodeId,
      args.note,
      JSON.stringify(args.moved),
    ],
  )
}

/**
 * The E-5 candidate that opened the merge is closed by it — `merged` is terminal and
 * carries the `person_merge` row that closed it, so the evidence a human compared stays
 * readable next to the decision it produced.
 */
export async function closeCandidatesForPair(
  tx: Tx,
  args: { a: string; b: string; mergeId: string; by: string },
): Promise<void> {
  await tx.query(
    `UPDATE merge_candidate
        SET status = 'merged', merge_id = $3, reviewed_by = $4, reviewed_at = now()
      WHERE LEAST(person_a_id, person_b_id) = LEAST($1, $2)
        AND GREATEST(person_a_id, person_b_id) = GREATEST($1, $2)
        AND status <> 'merged'`,
    [args.a, args.b, args.mergeId, args.by],
  )
}

/**
 * CLOSED at the merge date, never dropped: a dropped identifier is a punch that stops
 * resolving, and the badge in the man's pocket did not change when two rows in a database
 * were joined.
 *
 * `GREATEST` keeps `person_identifier_valid_range` (`valid_from < valid_to`) true for a
 * row whose validity has not begun on the merge date — it keeps its first day rather than
 * collapsing to a zero-length period the CHECK refuses.
 */
export async function closeIdentifiersAt(
  tx: Tx,
  args: { identifierIds: readonly string[]; on: string },
): Promise<number> {
  if (args.identifierIds.length === 0) return 0
  const result = await tx.query(
    `UPDATE person_identifier
        SET valid_to = GREATEST($2::date, valid_from + 1)
      WHERE id = ANY($1::text[])
        AND (valid_to IS NULL OR valid_to > $2::date)`,
    [[...args.identifierIds], args.on],
  )
  return result.rowCount ?? 0
}

/**
 * Locks both files for the duration of the merge, in a fixed order so two merges that name
 * the same pair from opposite ends cannot deadlock each other.
 */
export async function lockPair(tx: Tx, a: string, b: string): Promise<void> {
  await tx.query('SELECT id FROM person WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [
    [a, b].toSorted(),
  ])
}
