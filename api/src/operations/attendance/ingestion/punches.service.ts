import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  HUMAN_RESOLUTION_STATUSES,
  type ListPunchesQuery,
  type ManualPairInput,
  type ManualPairResult,
  type PunchEventRow,
  type PunchListResponse,
  type PunchPairRow,
  type UnresolvedPunchesQuery,
  type UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { scopedByLegalEntity } from './import-support.js'

/**
 * `ingestion/punches.service.ts` — the two `punches.controller.ts` routes P3-T05 owes this
 * wave (R-I(b), R-I(d)): `GET /punches/unresolved` (a repository over `punch_event` /
 * `import_batch`) and `POST /punches/pair` (a repository over `punch_event` / `punch_pair` /
 * `cleaning_action` / `review_queue_item`). NEITHER constructs a T07/T09 factory — R-I(e):
 * `createTestApp()` compiles the whole `AppModule`, and a `useFactory` that touches
 * `createResolutionService` / `createCleaningEngine` / `createPairingService` / `createQueueService`
 * throws at `nest.init()` and kills every app-booting spec in the repository.
 */

type SqlQuery = { text: string; values: unknown[] }

function appendClause(query: SqlQuery, clause: string, value: unknown): SqlQuery {
  return { text: `${query.text} AND ${clause.replace('$$', `$${query.values.length + 1}`)}`, values: [...query.values, value] }
}

/**
 * `GET /punches/unresolved?device=&site=&period=&status=` (`punch.ts:527-563`).
 *
 * `device` is `device.id`; `punch_event` carries the SERIAL and no device FK, so it is
 * translated here. `?site=` is answered by joining `import_batch.site_id`, which is
 * NULLABLE — **DECIDED, IN CODE, PER `punch.ts:539-549`'s OWN REQUEST NOT TO DEFAULT
 * SILENTLY**: a `csv_upload` that named a device instead of a site produces punches with no
 * reachable site, and `?site=` EXCLUDES them rather than erroring — the ordinary meaning of
 * a filter ("show me what matches") over the alternative of refusing the whole request for a
 * gap in one batch's own attribution. `totals` are computed over the WHOLE filtered set,
 * never the page (INV-9).
 */
export async function unresolvedPunches(
  query: UnresolvedPunchesQuery,
  ctx: ScopeContext,
): Promise<UnresolvedPunchListResponse> {
  const pool = appPool()

  let deviceSerial: string | null = null
  if (query.device) {
    const { rows } = await pool.query<{ serial: string }>('SELECT serial FROM device WHERE id = $1', [query.device])
    const device = rows[0]
    if (!device) throw new Error(`punches.service: device ${query.device} does not exist`)
    deviceSerial = device.serial
  }

  const statuses = query.status ? [query.status] : [...HUMAN_RESOLUTION_STATUSES]

  // MEDIUM (2 reviewers, EXPLAIN-verified): a `to_char(...) = $2` predicate is a function
  // over the partition key, so it prunes NOTHING — the planner appends every one of
  // `punch_event`'s 24+ monthly partitions and falls back to a per-row `Filter` — which is
  // exactly the query `punch_event_unresolved` (0300:216-220, "the period half was
  // unindexed … the query fell back to a scan of every partition in range") was added for.
  // A half-open instant range on `punched_at` itself is the equivalent predicate that both
  // prunes and binds the index's third column.
  const periodStart = `(($2 || '-01')::date::timestamp AT TIME ZONE 'Asia/Amman')`
  const periodEnd = `((($2 || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Amman')`
  let base: SqlQuery = {
    text: `FROM punch_event pe LEFT JOIN import_batch ib ON ib.id = pe.import_batch_id
            WHERE pe.resolution_status = ANY($1::text[])
              AND pe.punched_at >= ${periodStart} AND pe.punched_at < ${periodEnd}`,
    values: [statuses, query.period],
  }
  if (deviceSerial) base = appendClause(base, 'pe.device_serial = $$', deviceSerial)
  if (query.site) base = appendClause(base, 'ib.site_id = $$', query.site)
  base = scopedByLegalEntity(base, ctx, 'pe.legal_entity_id')

  const rowColumns = `pe.id, pe.punched_at::text AS punched_at, pe.legal_entity_id, pe.import_batch_id,
            pe.source_row_no, pe.device_serial, pe.device_name, pe.raw_badge, pe.punch_state,
            pe.work_code, pe.work_code_alias, pe.temperature, pe.mask, pe.data_source,
            pe.person_id, pe.resolution_status, pe.resolution_reason, pe.foreign_evidence,
            pe.entry_date_provisional::text AS entry_date_provisional, pe.cleaning_state,
            pe.created_at::text AS created_at`
  const result = await pagedList<PunchEventRow, UnresolvedPunchListResponse['totals']>(pool, {
    select: 'punches.*',
    from: `(SELECT ${rowColumns} ${base.text}) AS punches`,
    orderBy: ['punched_at ASC', 'id ASC'],
    aggregates: {
      quarantined: "count(*) FILTER (WHERE resolution_status = 'quarantined')",
      foreign_candidate: "count(*) FILTER (WHERE resolution_status = 'foreign_candidate')",
      distinct_badges: 'count(DISTINCT raw_badge)',
      distinct_devices: 'count(DISTINCT device_serial)',
      earliest_punched_at: 'min(punched_at)',
      latest_punched_at: 'max(punched_at)',
    },
    values: base.values,
    mapRow: (raw) => raw as unknown as PunchEventRow,
    mapTotals: (raw) => ({
      quarantined: Number(raw.quarantined ?? 0),
      foreign_candidate: Number(raw.foreign_candidate ?? 0),
      distinct_badges: Number(raw.distinct_badges ?? 0),
      distinct_devices: Number(raw.distinct_devices ?? 0),
      earliest_punched_at: (raw.earliest_punched_at as string | null | undefined) ?? null,
      latest_punched_at: (raw.latest_punched_at as string | null | undefined) ?? null,
    }),
    page: pageOf(query),
  })

  return {
    rows: result.rows,
    total_row_count: result.total_row_count,
    totals: result.totals,
  }
}

/**
 * `GET /punches?person=&date=&include_cleaned=` (PD-319; `punch.ts:470-515`). BR-5: `date`
 * is the ENTRY day, matching 0300's own `(person_id, entry_date_provisional)` index — never
 * the punch's own local date.
 *
 * ONE transaction, ONE fetch of the person-day (`devices/health.ts`'s own V26 reasoning:
 * three pool connections are three snapshots, and INV-9's `totals` would describe rows the
 * page does not hold). `include_cleaned` narrows `rows` in JS after the fetch — the whole
 * day is at most a handful of punches, and the totals are tallied over that same array.
 *
 * Instants are fetched as native `Date` and rendered with `.toISOString()` — never
 * `::text`, which under the pool's UTC session renders `2026-07-31 14:44:00+00`, a form the
 * contract's own `instantString` (`enums.ts:485-490`) refuses — so a `punched_at` this route
 * emits round-trips into `manualPairSchema.out_at` (PD-106). `unresolvedPunches` above still
 * renders `::text` (wave 1A's; recorded, not changed here). Dates (`entry_date_provisional`,
 * `entry_date`) stay `::text`.
 */
type PunchEventDbRow = Omit<PunchEventRow, 'punched_at' | 'created_at'> & { punched_at: Date; created_at: Date }
type PunchPairDbRow = Omit<
  PunchPairRow,
  'in_event_punched_at' | 'out_event_punched_at' | 'in_at' | 'out_at' | 'created_at'
> & {
  in_event_punched_at: Date | null
  out_event_punched_at: Date | null
  in_at: Date
  out_at: Date | null
  created_at: Date
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null)

export async function listPunches(query: ListPunchesQuery, ctx: ScopeContext): Promise<PunchListResponse> {
  return inTransaction(async (tx) => {
    let dayQuery: SqlQuery = {
      text: `SELECT pe.id, pe.punched_at, pe.legal_entity_id, pe.import_batch_id,
                    pe.source_row_no, pe.device_serial, pe.device_name, pe.raw_badge, pe.punch_state,
                    pe.work_code, pe.work_code_alias, pe.temperature, pe.mask, pe.data_source,
                    pe.person_id, pe.resolution_status, pe.resolution_reason, pe.foreign_evidence,
                    pe.entry_date_provisional::text AS entry_date_provisional, pe.cleaning_state,
                    pe.created_at
               FROM punch_event pe
              WHERE pe.person_id = $1 AND pe.entry_date_provisional = $2::date`,
      values: [query.person, query.date],
    }
    dayQuery = scopedByLegalEntity(dayQuery, ctx, 'pe.legal_entity_id')
    const { rows: day } = await tx.query<PunchEventDbRow>(`${dayQuery.text} ORDER BY pe.punched_at, pe.id`, dayQuery.values)

    let pairsQuery: SqlQuery = {
      text: `SELECT pp.id, pp.legal_entity_id, pp.in_event_id, pp.in_event_punched_at, pp.out_event_id,
                    pp.out_event_punched_at, pp.in_at, pp.out_at, pp.entry_date::text AS entry_date,
                    pp.duration_seconds, pp.crosses_midnight, pp.pairing_method, pp.confidence, pp.person_id,
                    pp.employment_contract_id, pp.import_batch_id, pp.review_item_id, pp.reason_code_id,
                    pp.note, pp.created_by, pp.created_at
               FROM punch_pair pp
              WHERE pp.person_id = $1 AND pp.entry_date = $2::date`,
      values: [query.person, query.date],
    }
    pairsQuery = scopedByLegalEntity(pairsQuery, ctx, 'pp.legal_entity_id')
    const { rows: pairRows } = await tx.query<PunchPairDbRow>(`${pairsQuery.text} ORDER BY pp.in_at, pp.id`, pairsQuery.values)

    const pairs: PunchPairRow[] = []
    for (const pair of pairRows) {
      pairs.push({
        ...pair,
        in_event_punched_at: iso(pair.in_event_punched_at),
        out_event_punched_at: iso(pair.out_event_punched_at),
        in_at: pair.in_at.toISOString(),
        out_at: iso(pair.out_at),
        created_at: pair.created_at.toISOString(),
      })
    }

    const claimedIds = new Set<string>()
    for (const pair of pairs) {
      if (pair.in_event_id !== null) claimedIds.add(pair.in_event_id)
      if (pair.out_event_id !== null) claimedIds.add(pair.out_event_id)
    }

    // INV-9: the totals are over the WHOLE person-day; only `rows` follows `include_cleaned`.
    const totals = { kept: 0, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0 }
    for (const punch of day) {
      totals[punch.cleaning_state] += 1
      if (punch.cleaning_state === 'kept' && !claimedIds.has(punch.id)) totals.unpaired += 1
    }

    // FR-ATT-14: exact, integer seconds. `punch_pair_duration_is_exact` (0300:343-348) makes
    // `duration_seconds` NULL exactly when the pair is open, so a closed-pair sum is a null-safe
    // sum — there is no separate `out_at` guard to test.
    let deviceSeconds = 0
    for (const pair of pairs) deviceSeconds += pair.duration_seconds ?? 0

    const rows: PunchEventRow[] = []
    for (const punch of day) {
      if (!query.include_cleaned && punch.cleaning_state !== 'kept') continue
      rows.push({ ...punch, punched_at: punch.punched_at.toISOString(), created_at: punch.created_at.toISOString() })
    }

    return {
      rows,
      total_row_count: rows.length,
      totals: { ...totals, device_time: { seconds: deviceSeconds } },
      pairs,
    }
  })
}

type PunchLookup = {
  id: string
  punched_at: string
  legal_entity_id: string
  import_batch_id: string
  person_id: string | null
}

/** PD-106: the primary key is `(id, punched_at)`, and `manualPairSchema`'s body carries only
 *  the id — resolving it probes every monthly partition, which `punch.ts:820-824`'s own
 *  comment names and defers rather than inventing a second body shape §4 does not declare.
 *
 *  MUST-FIX (CONVENTIONS §4): scoped by legal entity, exactly like this file's sibling
 *  `unresolvedPunches` (line 70 below) — an unscoped `WHERE id = $1` let a caller in entity
 *  A pair entity B's punch by naming its id, with the write inheriting B's `legal_entity_id`.
 *  A punch outside the caller's scope is a 404, same as one that does not exist at all. */
async function findPunchById(tx: Tx, id: string, ctx: ScopeContext): Promise<PunchLookup> {
  const scoped = scopedByLegalEntity(
    { text: 'SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, person_id FROM punch_event WHERE id = $1', values: [id] },
    ctx,
  )
  const { rows } = await tx.query<PunchLookup>(scoped.text, scoped.values)
  const row = rows[0]
  if (!row) throw new Error(`punches.service: punch_event ${id} does not exist`)
  return row
}

/** A punch another pair already uses cannot be paired again (`punch_pair_one_per_in_event` /
 *  `_out_event`, 0300). Refused up front as a 422 naming the field — never left to surface as
 *  the index's own 23505, which the HTTP layer can only answer with a 500. Either role counts:
 *  an event that closed one pair cannot open another. */
function alreadyPairedError(fields: readonly ('in_event_id' | 'out_event_id')[]): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'البصمة مستخدمة في اقتران قائم — لا يمكن اقترانها مرة أخرى',
    messageEn: 'the punch is already part of an existing pair and cannot be paired again',
    details: {
      fields: fields.map((path) => ({
        path,
        code: 'already_paired',
        message_en: 'this punch is already part of a pair',
        message_ar: 'هذه البصمة مقترنة بالفعل',
      })),
    },
  })
}

async function assertNotPaired(tx: Tx, input: { in_event_id: string; out_event_id: string | null }): Promise<void> {
  const chosen = [input.in_event_id, ...(input.out_event_id ? [input.out_event_id] : [])]
  const { rows } = await tx.query<{ in_event_id: string | null; out_event_id: string | null }>(
    `SELECT in_event_id, out_event_id FROM punch_pair
      WHERE in_event_id = ANY($1::text[]) OR out_event_id = ANY($1::text[])`,
    [chosen],
  )
  const claimed = new Set<string>()
  for (const row of rows) {
    if (row.in_event_id !== null) claimed.add(row.in_event_id)
    if (row.out_event_id !== null) claimed.add(row.out_event_id)
  }
  const fields: ('in_event_id' | 'out_event_id')[] = []
  if (claimed.has(input.in_event_id)) fields.push('in_event_id')
  if (input.out_event_id && claimed.has(input.out_event_id)) fields.push('out_event_id')
  if (fields.length > 0) throw alreadyPairedError(fields)
}

const PAIR_EVENT_UNIQUE = new Set(['punch_pair_one_per_in_event', 'punch_pair_one_per_out_event'])

/**
 * `POST /punches/pair` (PD-135, `punch.ts:806-869`). The supervisor's DELIBERATE repair —
 * never inferred, never `'suggested'` (which means «المقترح» accepted, a different act) —
 * writing `pairing_method = 'manual_pair'` (the value PD-135 confirms already existed) and a
 * `cleaning_action` row itemising it, exactly as every other station-B action must
 * (`no-silent-cleaning`'s own invariant). `out_event_id` (the "both punches exist" case
 * §4 also declares) is honoured when given; the corpus's commoner case — 148 of 1,560
 * unpaired — has no out punch at all, so `out_at` closes the pair with a typed time instead.
 */
export async function manualPair(
  input: ManualPairInput,
  writeCtx: WriteContext,
  scopeCtx: ScopeContext,
): Promise<ManualPairResult> {
  return inTransaction(async (tx) => {
    const inPunch = await findPunchById(tx, input.in_event_id, scopeCtx)
    let outEvent: PunchLookup | null = null
    if (input.out_event_id) outEvent = await findPunchById(tx, input.out_event_id, scopeCtx)

    const outAt = outEvent ? outEvent.punched_at : input.out_at
    if (!outAt) throw new Error('punches.service: manualPair requires exactly one of out_event_id or out_at')

    await assertNotPaired(tx, { in_event_id: inPunch.id, out_event_id: outEvent?.id ?? null })

    const pairId = ulid()
    const { rows: pairRows } = await tx.query(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
          out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
          person_id, import_batch_id, reason_code_id, note, created_by)
       VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $4::timestamptz,
               $7::timestamptz, ($4::timestamptz AT TIME ZONE 'Asia/Amman')::date,
               EXTRACT(EPOCH FROM ($7::timestamptz - $4::timestamptz))::int, 'manual_pair',
               $8, $9, $10, $11, $12)
       RETURNING id, legal_entity_id, in_event_id, in_event_punched_at::text AS in_event_punched_at,
                 out_event_id, out_event_punched_at::text AS out_event_punched_at,
                 in_at::text AS in_at, out_at::text AS out_at, entry_date::text AS entry_date,
                 duration_seconds, crosses_midnight, pairing_method, confidence, person_id,
                 employment_contract_id, import_batch_id, review_item_id, reason_code_id,
                 note, created_by, created_at::text AS created_at`,
      [
        pairId,
        inPunch.legal_entity_id,
        inPunch.id,
        inPunch.punched_at,
        outEvent?.id ?? null,
        outEvent?.punched_at ?? null,
        outAt,
        inPunch.person_id,
        inPunch.import_batch_id,
        input.reason_code_id,
        input.note,
        writeCtx.actorId,
      ],
    ).catch((error: unknown) => {
      // The pre-check above cannot see a pair a concurrent transaction commits after it ran;
      // the unique index still refuses it, and that refusal is the same 422.
      const pg = error as { code?: string; constraint?: string }
      if (pg.code === '23505' && pg.constraint && PAIR_EVENT_UNIQUE.has(pg.constraint)) {
        throw alreadyPairedError(pg.constraint === 'punch_pair_one_per_in_event' ? ['in_event_id'] : ['out_event_id'])
      }
      throw error
    })
    const pair = pairRows[0]
    if (!pair) throw new Error('punches.service: punch_pair insert returned no row')

    const punchEventIds = [inPunch.id, ...(outEvent ? [outEvent.id] : [])]
    const { rows: actionRows } = await tx.query(
      `INSERT INTO cleaning_action (id, import_batch_id, rule, action, punch_event_ids)
       VALUES ($1, $2, 'manual_pair', 'paired', $3::text[])
       RETURNING id, import_batch_id, run_no, rule, action, parameter_value, rule_id,
                 punch_event_ids, detail, at::text AS at`,
      [ulid(), inPunch.import_batch_id, punchEventIds],
    )
    const cleaningAction = actionRows[0]
    if (!cleaningAction) throw new Error('punches.service: cleaning_action insert returned no row')

    // The `unpaired_punch` (or `orphan_out`) ticket this repair closes, if one is open — a
    // lookup only: `QueueService.resolve()` (P3-T09) is what actually moves it to `resolved`.
    const { rows: queueRows } = await tx.query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE kind IN ('unpaired_punch', 'orphan_out')
          AND status <> 'resolved'
          AND subject_key = md5(jsonb_build_object('punch_event_id', $1::text)::text)`,
      [inPunch.id],
    )

    return {
      pair,
      cleaning_action: cleaningAction,
      resolved_review_item_id: queueRows[0]?.id ?? null,
    }
  })
}
