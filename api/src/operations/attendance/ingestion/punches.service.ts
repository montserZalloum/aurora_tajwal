import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  HUMAN_RESOLUTION_STATUSES,
  type ContractsExempt,
  type ListPunchesQuery,
  type ManualPairInput,
  type ManualPairResult,
  type PunchDayEventRow,
  type PunchEventRow,
  type PunchListResponse,
  type PunchPairRow,
  type SourceFlag,
  type UnresolvedPunchesQuery,
  type UnresolvedPunchListResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { dailySheetImmutableError, isClientFinalAttendanceDay } from '../../../kernel/approval/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { appPool } from '../../../platform/db/pool.js'
import { BUSINESS_TIMEZONE, toBusinessDate } from '../../../platform/time.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { scopedByLegalEntity } from './import-support.js'
import { assertContractInWriteScope } from '../write-scope.js'
import { resolveCleaningParameters } from '../cleaning/parameters.js'
import { composeFromTo } from '../offline/offline-capture.js'
import { raiseQueueItems } from '../cleaning/review-queue-writer.js'
import { queueItemSlaFor, legalEntityCodeById } from '../records/records-support.js'
import { instantWithinWindow, shiftWindowFor } from '../records/shift-window.js'
import { attendanceRecordWriteHooks } from '../records/write-hooks.js'
import { withAttendanceSheetChangeBatch } from '../records/sheet-change-hooks.js'
import { createAlertsService, createAttributionService } from '../records.factories.js'
import { resolvePairedUnpairedPunchItems } from '../queues/paired-punch-queue-reconciliation.js'
import { createQueueService } from '../queues.factories.js'
import { scheduleRosterMismatchDetectionAfterImport } from '../grid/roster-mismatch-trigger.js'
import { checkManualReason, manualWriteRefusalError } from '../grid/manual-write-rules.js'
import { segmentOrigin } from '../segments/origin.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'
import { entryDateForSegment, hasFullDayWindowFor } from '../segments/entry-date.js'
import { fixedPayExemptVerdicts, liveContractIdsFor } from '../facts/fixed-pay-exempt.js'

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
type PunchEventDbRow = Omit<PunchDayEventRow, 'punched_at' | 'created_at'> & { punched_at: Date; created_at: Date }
type PunchPairDbRow = Omit<
  PunchPairRow,
  'in_event_punched_at' | 'out_event_punched_at' | 'in_at' | 'out_at' | 'created_at'
> & {
  superseded_by_pair_id: string | null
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
                    pe.created_at,
                    -- Any pair claims its events, superseded or not: 0300's
                    -- punch_pair_one_per_in/out_event indexes span both, so a superseded
                    -- pair's punches can never be paired again either.
                    EXISTS (
                      SELECT 1 FROM punch_pair claiming_pair
                       WHERE claiming_pair.legal_entity_id = pe.legal_entity_id
                         AND ((claiming_pair.in_event_id = pe.id AND claiming_pair.in_event_punched_at = pe.punched_at)
                              OR (claiming_pair.out_event_id = pe.id AND claiming_pair.out_event_punched_at = pe.punched_at))
                    ) AS paired
               FROM punch_event pe
              WHERE pe.person_id = $1 AND pe.entry_date_provisional = $2::date`,
      values: [query.person, query.date],
    }
    dayQuery = scopedByLegalEntity(dayQuery, ctx, 'pe.legal_entity_id')
    const { rows: day } = await tx.query<PunchEventDbRow>(`${dayQuery.text} ORDER BY pe.punched_at, pe.id`, dayQuery.values)

    let pairsQuery: SqlQuery = {
      text: `SELECT pp.id, pp.legal_entity_id, pp.in_event_id, pp.in_event_punched_at, pp.out_event_id,
                    pp.out_event_punched_at, pp.in_at, pp.out_at, pp.entry_date::text AS entry_date,
                    pp.duration_seconds, pp.superseded_by_pair_id, pp.crosses_midnight, pp.pairing_method, pp.confidence, pp.person_id,
                    pp.version,
                    pp.employment_contract_id, pp.import_batch_id, pp.review_item_id, pp.reason_code_id,
                    rc.name_ar AS reason_code, rc.name_ar AS reason_name_ar,
                    pp.note, pp.created_by, ua.display_name AS created_by_name_ar, pp.created_at
               FROM punch_pair pp
               LEFT JOIN reason_code rc ON rc.id = pp.reason_code_id
               LEFT JOIN user_account ua ON ua.id = pp.created_by
              WHERE pp.person_id = $1 AND pp.entry_date = $2::date
                AND pp.superseded_by_pair_id IS NULL`,
      values: [query.person, query.date],
    }
    pairsQuery = scopedByLegalEntity(pairsQuery, ctx, 'pp.legal_entity_id')
    const { rows: pairRows } = await tx.query<PunchPairDbRow>(`${pairsQuery.text} ORDER BY pp.in_at, pp.id`, pairsQuery.values)

    const pairs: PunchPairRow[] = []
    for (const pair of pairRows) {
      const { superseded_by_pair_id: _supersededByPairId, ...evidence } = pair
      pairs.push({
        ...evidence,
        in_event_punched_at: iso(pair.in_event_punched_at),
        out_event_punched_at: iso(pair.out_event_punched_at),
        in_at: pair.in_at.toISOString(),
        out_at: iso(pair.out_at),
        created_at: pair.created_at.toISOString(),
      })
    }

    // INV-9: the totals are over the WHOLE person-day; only `rows` follows `include_cleaned`.
    const totals = { kept: 0, collapsed_duplicate: 0, discarded_noise: 0, unpaired: 0 }
    for (const punch of day) {
      totals[punch.cleaning_state] += 1
      if (punch.cleaning_state === 'kept' && !punch.paired) totals.unpaired += 1
    }

    // FR-ATT-14: exact, integer seconds. `punch_pair_duration_is_exact` (0300:343-348) makes
    // `duration_seconds` NULL exactly when the pair is open, so a closed-pair sum is a null-safe
    // sum — there is no separate `out_at` guard to test.
    let deviceSeconds = 0
    for (const pair of pairRows) {
      if (pair.superseded_by_pair_id === null) deviceSeconds += pair.duration_seconds ?? 0
    }

    const rows: PunchDayEventRow[] = []
    for (const punch of day) {
      if (!query.include_cleaned && punch.cleaning_state !== 'kept') continue
      rows.push({ ...punch, punched_at: punch.punched_at.toISOString(), created_at: punch.created_at.toISOString() })
    }

    /**
     * PD-673 R9 — the exempt answer for this person-day, ONE verdict per contract LIVE on the
     * date, from the ONE dated predicate (`fixedPayExemptVerdicts`, §12.0). The grid's
     * `contract_exempt` is the same question one cell at a time; here the unit is the day, and
     * the reason the read carries it at all is §14's T-6 row: «exempt punches viewable with no
     * queue». A supervisor looking at an exempt man's day must be able to SEE that the empty
     * attendance is the rule and not a missing punch, and the screen has no other source that
     * does not cost it a permission it should not need.
     *
     * SCOPED, deliberately (`liveContractIdsFor`'s `ctx`): a person may hold contracts in more
     * than one legal entity, so naming a foreign contract id here would leak tenancy from a
     * route whose punches are already entity-scoped. An unknown or foreign person yields `[]`,
     * which is the same empty answer its `rows` already get (PD-319: a filter on a list).
     */
    const contractsExempt: ContractsExempt = []
    if (query.person !== '') {
      const liveIds = await liveContractIdsFor(query.person, query.date, ctx)
      if (liveIds.length > 0) {
        const verdicts = await fixedPayExemptVerdicts(liveIds, query.date, query.date)
        for (const contractId of liveIds) {
          contractsExempt.push({
            contract_id: contractId,
            exempt: verdicts.get(`${contractId}|${query.date}`)?.exempt === true,
          })
        }
      }
    }

    return {
      rows,
      total_row_count: rows.length,
      totals: { ...totals, device_time: { seconds: deviceSeconds } },
      pairs,
      contracts_exempt: contractsExempt,
    }
  })
}

type PunchLookup = {
  id: string
  punched_at: string
  legal_entity_id: string
  import_batch_id: string
  person_id: string | null
  punch_state: 'check_in' | 'check_out'
  resolution_status: string
  cleaning_state: string
  work_code: string | null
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
    {
      text: `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id,
                    person_id, punch_state, resolution_status, cleaning_state, work_code
               FROM punch_event WHERE id = $1`,
      values: [id],
    },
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

async function assertNotPaired(
  tx: Tx,
  input: { in_event_id: string | null; out_event_id: string | null },
): Promise<void> {
  const chosen = [input.in_event_id, input.out_event_id].filter((id): id is string => id !== null)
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
  if (input.in_event_id && claimed.has(input.in_event_id)) fields.push('in_event_id')
  if (input.out_event_id && claimed.has(input.out_event_id)) fields.push('out_event_id')
  if (fields.length > 0) throw alreadyPairedError(fields)
}

const PAIR_EVENT_UNIQUE = new Set(['punch_pair_one_per_in_event', 'punch_pair_one_per_out_event'])

function repairValidationError(path: string, code: string, messageAr: string, messageEn: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details: { fields: [{ path, code, message_ar: messageAr, message_en: messageEn }] },
  })
}

type RepairContract = { id: string; site_id: string; department_id: string | null; legal_entity_id: string }

/** Mirrors the attribution chain's read-only steps so scope and frozen-month state are checked
 * before T-6 creates a pair, cleaning action, record, or audit event. */
async function repairContractCandidate(
  tx: Tx,
  personId: string,
  legalEntityId: string,
  entryDate: string,
  inAt: string,
  workCode: string | null,
): Promise<RepairContract | null> {
  if (workCode !== null) {
    const { rows } = await tx.query<RepairContract>(
      `SELECT id, site_id, department_id, legal_entity_id
         FROM employment_contract
        WHERE person_id = $1 AND device_work_code = $2 AND legal_entity_id = $3 AND status = 'active'
        ORDER BY id`,
      [personId, workCode, legalEntityId],
    )
    if (rows.length === 1) return rows[0]!
  }

  const { rows: active } = await tx.query<RepairContract>(
    `SELECT id, site_id, department_id, legal_entity_id
       FROM employment_contract
      WHERE person_id = $1 AND legal_entity_id = $2 AND status = 'active'
        AND effective_from <= $3::date AND (effective_to IS NULL OR $3::date < effective_to)
      ORDER BY id`,
    [personId, legalEntityId, entryDate],
  )
  const withWindow: RepairContract[] = []
  for (const contract of active) {
    const window = await shiftWindowFor(tx, contract.id, entryDate)
    if (window && await instantWithinWindow(tx, window, inAt)) withWindow.push(contract)
  }
  if (withWindow.length === 1) return withWindow[0]!
  return active.length === 1 ? active[0]! : null
}

/** T-6's admission: MA-2's shared reason rule (`grid/manual-write-rules.ts`) and, once a
 *  contract is known, the shared write scope (`write-scope.ts`). */
async function assertManualRepairAdmission(
  tx: Tx,
  scope: ScopeContext,
  contractId: string | null,
  reasonCodeId: string,
  note: string | null,
): Promise<void> {
  const refusal = await checkManualReason(tx, scope.principal.legalEntityId, reasonCodeId, note)
  if (refusal) throw manualWriteRefusalError(refusal)
  if (contractId !== null) await assertContractInWriteScope(tx, scope, contractId)
}

function manualRecordExists(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ManualRecordExists,
    status: 409,
    messageAr: 'يوجد سجل دوام يدوي أو معتمد لهذا اليوم — لا يمكن إصلاحه من شاشة البصمات',
    messageEn: 'a manual, suggested, or posted attendance record already exists for this day',
  })
}

/**
 * §15.5, mixed-origin relaxations. T-6 used to refuse the whole DAY whenever the record it
 * was about to join carried a human source (`يدوي`/`مقترح`/`مرحّل`), which made a device
 * repair of the MORNING impossible on a day whose afternoon a supervisor had typed. The rule
 * is now the non-overlap one, decided from the person's own effective segments: a T-6
 * completion is refused ONLY when it would overlap an effective TYPED or ACCEPTED segment.
 * A non-overlapping device segment beside a typed one is exactly the legitimate mixed-origin
 * day the study describes («a typed morning when the device failed, plus a device afternoon»)
 * and it needs no review.
 *
 * An effective typed/accepted SEGMENT that overlaps is the collision. Effective means what it means
 *     everywhere else — attributed, not superseded, not held. A DEVICE segment on the same day
 *     is NOT a refusal here: T-6 is precisely the act that may supersede device evidence, so
 *     colliding with one is the point, not the problem.
 */
async function assertNoOverlappingHumanSegment(
  tx: Tx,
  personId: string,
  legalEntityId: string,
  inAt: string,
  outAt: string,
): Promise<void> {
  const { rows } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM punch_pair pp
        WHERE pp.person_id = $1 AND pp.legal_entity_id = $2
          AND pp.employment_contract_id IS NOT NULL
          AND ${effectiveSegmentPredicateForDay('pp')}
          AND pp.origin IN ('supervisor_typed', 'roster_suggestion_accepted')
          AND pp.in_at IS NOT NULL AND pp.out_at IS NOT NULL
          AND tstzrange(pp.in_at, pp.out_at, '[)') && tstzrange($3::timestamptz, $4::timestamptz, '[)')
     ) AS exists`,
    [personId, legalEntityId, inAt, outAt],
  )
  if (rows[0]?.exists) throw manualRecordExists()
}

async function assertContractMonthOpen(tx: Tx, contract: RepairContract, entryDate: string): Promise<void> {
  if (contract.department_id === null) return
  await assertNoFrozenPeriod(tx, {
    departmentIds: [contract.department_id],
    from: entryDate,
    to: entryDate,
  })
}

async function assertRepairDayNotClientFinal(tx: Tx, contract: RepairContract, entryDate: string): Promise<void> {
  if (!contract.department_id || !await isClientFinalAttendanceDay(tx, {
    legalEntityId: contract.legal_entity_id,
    departmentId: contract.department_id,
    date: entryDate,
  })) return
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM daily_sheet
      WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date
      ORDER BY id LIMIT 1`,
    [contract.legal_entity_id, contract.department_id, entryDate],
  )
  throw dailySheetImmutableError({
    legalEntityId: contract.legal_entity_id,
    departmentId: contract.department_id,
    date: entryDate,
  }, rows[0]?.id)
}

/** The ambiguous attribution queue lists this entry-date contract set as possible owners.
 * `repairContractCandidate` already applied the same roster-window predicate used by
 * attribution; when it cannot pick one owner, preflight every effective, non-suspended
 * contract before allowing the pair to be recorded. */
async function possibleRepairContracts(
  tx: Tx,
  personId: string,
  legalEntityId: string,
  entryDate: string,
): Promise<RepairContract[]> {
  const { rows } = await tx.query<RepairContract>(
    `SELECT id, site_id, department_id, legal_entity_id
       FROM employment_contract
      WHERE person_id = $1 AND legal_entity_id = $2 AND status <> 'suspended'
        AND effective_from <= $3::date
        AND (effective_to IS NULL OR $3::date < effective_to)
      ORDER BY id`,
    [personId, legalEntityId, entryDate],
  )
  return rows
}

/** A bare `HH:mm` — what the WS-D typed side sends, as opposed to the deprecated ISO arm. */
const CLOCK_ONLY = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * WS-D §20: turn the T-6 typed side into an instant, on the server.
 *
 * **THE DAY IS THE COUNTERPART PUNCH'S, AND THE ORDERING RULE DECIDES THE REST.** A clock
 * alone says «six o'clock»; it cannot say WHICH day. The device punch on the other side is the
 * only party to the repair with a real timestamp, so it anchors the clock's day — a 22:00
 * check-in with a typed `06:00` OUT is the next morning, and `composeFromTo`'s `out <= in`
 * rule is what decides that, not a second guess here. T-6 therefore keeps the SAME midnight
 * arithmetic the manual segment arm uses, which is the point: one rule, three writers.
 *
 * **`ends_next_day` IS R1's 24-HOUR SPELLING AND IS NOT INFERRED.** A typed `06:00` OUT
 * against a `06:00` check-in is a full day's cover (the R-12 coverage case), which is the
 * counterpart instant plus exactly 24 h. Without the flag the same clocks are an out that
 * reads earlier than the in, the ordering rule rolls them forward, and the result is checked
 * by the caller's own span validation — the server never guesses which one a supervisor meant.
 */
function resolveTypedInstant(args: {
  clock: string | null
  instant: string | null
  endsNextDay: boolean
  side: 'in' | 'out' | null
  counterpartAt: string | null
}): string | null {
  if (args.instant !== null) return args.instant
  if (args.clock === null) return null
  const rawCounterpart = args.counterpartAt
  if (rawCounterpart === null) {
    // No counterpart to anchor the day — refuse rather than invent a date. `manualPair` only
    // reaches a typed side when exactly one device punch is missing, so this is unreachable in
    // practice; it is here so the function is total rather than returning a wrong answer.
    throw repairValidationError(
      args.side === 'in' ? 'in_at' : 'out_at',
      'unresolved_punch',
      'تعذّر تحديد تاريخ هذه الساعة',
      'a typed clock needs a device punch on the other side to say which day it belongs to',
    )
  }
  const counterpart = new Date(rawCounterpart)
  if (args.endsNextDay) {
    return new Date(counterpart.getTime() + 24 * 3_600_000).toISOString()
  }
  // The counterpart's own wall clock is the far end of the pair, so the ordering rule in
  // `composeFromTo` reads a typed OUT earlier than the IN as «the next morning» — exactly what
  // a night shift's completion means.
  const baseDate = toBusinessDate(counterpart)
  const counterpartClock = ammanClockOf(counterpart)
  const composed =
    args.side === 'out'
      ? composeFromTo(baseDate, counterpartClock, args.clock)
      : composeFromTo(baseDate, args.clock, counterpartClock)
  // The TYPED side is the one being resolved, so the answer is the end of the pair that the
  // clock actually named: the OUT of a completion, the IN of a retro-typed check-in. Returning
  // the far end instead composes a span whose two ends are the same instant, which the caller's
  // own `out > in` check then refuses as a 0 s pair — a refusal that looks like the clock was
  // unparseable when the composition was simply answering about the wrong end.
  return args.side === 'out' ? composed.outAt : composed.inAt
}

/** The Amman wall clock of an instant, as `HH:mm` — the shape `composeFromTo` takes. */
function ammanClockOf(instant: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(instant)
}

/**
 * `POST /punches/pair` — the three T-6 repairs. Every durable write and downstream action
 * shares one ambient transaction; service factories use `inTransaction()`, which joins it.
 */
export async function manualPair(
  input: ManualPairInput,
  writeCtx: WriteContext,
  scopeCtx: ScopeContext,
): Promise<ManualPairResult> {
  const result = await inTransaction((tx) => withAttendanceSheetChangeBatch(
    tx,
    {
      legalEntityId: scopeCtx.principal.legalEntityId,
      actorId: writeCtx.actorId,
      source: 'user',
      reasonCodeId: input.reason_code_id,
    },
    async () => {
    const inEventId = 'in_event_id' in input ? input.in_event_id : null
    const outEventId = 'out_event_id' in input ? input.out_event_id : null
    const inPunch = inEventId ? await findPunchById(tx, inEventId, scopeCtx) : null
    const outPunch = outEventId ? await findPunchById(tx, outEventId, scopeCtx) : null
    // Report an already-claimed event before state, owner, or span checks. This also covers
    // state-machine pairs for unknown badges, whose events are valid evidence but have no
    // person to anchor a repair to.
    await assertNotPaired(tx, { in_event_id: inEventId, out_event_id: outEventId })
    const typedSide: 'in' | 'out' | null = inPunch === null ? 'in' : outPunch === null ? 'out' : null
    const rawTypedAt = typedSide === 'in' && 'in_at' in input
      ? input.in_at
      : typedSide === 'out' && 'out_at' in input
        ? input.out_at
        : null
    // WS-D: the typed side may now be a CLOCK, and the flag is the 24 h spelling (R1). Both are
    // resolved to an instant below, once the device punch they hang off is known — a clock has
    // no meaning without the day it belongs to, and the day is the ANCHOR punch's.
    const typedIsClock = rawTypedAt !== null && CLOCK_ONLY.test(rawTypedAt)
    const typedEndsNextDay = 'ends_next_day' in input && input.ends_next_day === true
    if (typedSide !== null && rawTypedAt === null) throw new Error('manualPair: a typed side must carry its instant')

    const actualIn = inPunch
    const actualOut = outPunch
    const anchor = actualIn ?? actualOut
    if (!anchor?.person_id) {
      throw repairValidationError('in_event_id', 'unresolved_punch', 'تعذّر ربط البصمة بموظف', 'the device punch is not resolved to a person')
    }
    if ((actualIn && actualIn.punch_state !== 'check_in') || (actualOut && actualOut.punch_state !== 'check_out')) {
      throw repairValidationError('in_event_id', 'wrong_punch_state', 'اختر بصمة دخول وبصمة خروج بالاتجاه الصحيح', 'each device punch must have the expected direction')
    }
    for (const punch of [actualIn, actualOut]) {
      if (punch && (punch.person_id !== anchor.person_id || punch.legal_entity_id !== anchor.legal_entity_id)) {
        throw repairValidationError('out_event_id', 'punch_mismatch', 'يجب أن تخص البصمتان الموظف والشركة نفسيهما', 'device punches must belong to the same person and legal entity')
      }
      if (punch && (punch.cleaning_state !== 'kept' || punch.resolution_status !== 'resolved')) {
        throw repairValidationError(punch === actualIn ? 'in_event_id' : 'out_event_id', 'punch_not_available', 'لا يمكن إصلاح بصمة غير معتمدة أو غير محسومة', 'only kept, resolved device punches can be repaired')
      }
    }
    // WS-D: a CLOCK typed on T-6 becomes an instant here, on the server, through the one
    // composer (PD-272). The day it belongs to is the COUNTERPART punch's day — the device
    // check-in that opened the shift is what says which day a `06:00` completion belongs to,
    // and it is the only party to this repair that carries a real timestamp.
    const typedInstant = resolveTypedInstant({
      clock: typedIsClock ? rawTypedAt! : null,
      instant: typedIsClock ? null : rawTypedAt,
      endsNextDay: typedEndsNextDay,
      side: typedSide,
      counterpartAt: (actualIn ?? actualOut)?.punched_at ?? null,
    })
    // The composed clock is a STRING here, exactly like the deprecated ISO arm it replaces, so
    // the typed side and the device side keep the same downstream type and nothing after this
    // point has to learn that one arm was composed rather than received.
    const inAt = actualIn?.punched_at ?? typedInstant
    const outAt = actualOut?.punched_at ?? typedInstant
    if (!inAt || !outAt || new Date(outAt).getTime() <= new Date(inAt).getTime()) {
      throw repairValidationError(typedSide === 'in' ? 'in_at' : 'out_at', 'invalid_span', 'وقت الخروج يجب أن يأتي بعد وقت الدخول', 'the OUT instant must be later than the IN instant')
    }

    // §16 (item 8): the entry date is now decided by the ONE shift-grouping rule, shared with
    // pairing and manual capture, instead of the raw Amman date of the check-in. A night
    // shift's T-6 completion — a 22:00 IN whose OUT is typed at 06:00 — now lands on the
    // roster day the window opened, and a second segment after midnight inside that window
    // joins the same day rather than opening a new one. The rule itself is pure and takes its
    // roster through `rostering_shift_windows()`, so an override day is grouped by the
    // OVERRIDE's window.
    const grouping = await entryDateForSegment({ inAt, personId: anchor.person_id })
    const entryDate = grouping.entryDate
    if (!entryDate) throw new Error('manualPair: could not derive the Amman entry date')
    const batchId = anchor.import_batch_id
    await assertManualRepairAdmission(tx, scopeCtx, null, input.reason_code_id, input.note)
    const params = await resolveCleaningParameters(batchId)
    const durationSeconds = (new Date(outAt).getTime() - new Date(inAt).getTime()) / 1000
    // §16 (item 4): on a day the roster itself calls 24 hours long — a 24-hour shift type or
    // an approved 24-hour coverage exception — the typed completion is measured against 24 h
    // rather than `grace_policy.max_span_hours` (20 h). A person working a 06:00 → 06:00
    // cover is not over their shift span, and refusing the completion would leave the day with
    // an unpaired punch. Any other day keeps the configured ceiling: this RAISES the bar to the
    // roster's own length, it never lowers it. Resolved BEFORE the ceiling check, because the
    // check is the thing it changes.
    const fullDayWindow = await hasFullDayWindowFor(anchor.person_id, entryDate)
    const maxSpanHours = fullDayWindow && fullDayWindow.hours >= 24 ? 24 : params.maxSpanHours
    if (typedSide !== null && durationSeconds > maxSpanHours * 3600) {
      throw repairValidationError('out_at', 'max_span_exceeded', 'مدة الدوام تتجاوز الحد المسموح', 'the typed completion exceeds the maximum shift span')
    }
    const method = typedSide === null ? 'manual_pair' : 'manual_completion'
    const candidate = await repairContractCandidate(
      tx, anchor.person_id, anchor.legal_entity_id, entryDate, inAt, actualIn?.work_code ?? null,
    )
    if (candidate) {
      await assertManualRepairAdmission(tx, scopeCtx, candidate.id, input.reason_code_id, input.note)
      await assertContractMonthOpen(tx, candidate, entryDate)
      await assertRepairDayNotClientFinal(tx, candidate, entryDate)
    } else {
      const possibleContracts = await possibleRepairContracts(tx, anchor.person_id, anchor.legal_entity_id, entryDate)
      if (possibleContracts.length === 0) {
        throw repairValidationError(
          'person_id', 'no_effective_contract',
          'لا يوجد عقد فعّال لهذا الموظف في يوم الدوام', 'no effective contract exists for this person on the attendance day',
        )
      }

      // Scope is deliberately checked before frozen-period state so an out-of-scope
      // caller receives the same not-found refusal as a named, inaccessible contract.
      let lastOutOfScope: Error | null = null
      for (const contract of possibleContracts) {
        try {
          await assertContractInWriteScope(tx, scopeCtx, contract.id)
          lastOutOfScope = null
          break
        } catch (error) {
          if (!(error instanceof Error) || error.message !== `employment contract ${contract.id} does not exist`) {
            throw error
          }
          lastOutOfScope = error
        }
      }
      if (lastOutOfScope) throw lastOutOfScope

      for (const contract of possibleContracts) {
        await assertContractMonthOpen(tx, contract, entryDate)
        await assertRepairDayNotClientFinal(tx, contract, entryDate)
      }
    }
    const { rows: beforeRows } = candidate
      ? await tx.query<{ device_seconds: number; payable_seconds: number; source_flag: string }>(
        `SELECT device_seconds, payable_seconds, source_flag FROM attendance_record
          WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
        [anchor.person_id, candidate.id, entryDate],
      )
      : { rows: [] as { device_seconds: number; payable_seconds: number; source_flag: string }[] }
    // §15.5: the day-level source-flag check is replaced by the non-overlap rule, so a T-6
    // completion may sit beside a typed segment that does not cover the same hours. The
    // preflight compares the interval this pair is about to occupy, before it is written.
    const beforeRecord = beforeRows[0] ?? null
    await assertNoOverlappingHumanSegment(tx, anchor.person_id, anchor.legal_entity_id, inAt, outAt)

    const pairId = ulid()
    // PD-673 R1 / WS-B: `manual_pair` (T-6 joined two real events the state machine could
    // not) and `manual_completion` (T-6 typed the missing side of a real punch) are BOTH
    // `device_repaired` — real device evidence a human completed or re-paired. The origin
    // is never `supervisor_typed` here, because there is always a real punch behind it.
    const origin = segmentOrigin(method, null)
    const { rows: insertedPairRows } = await tx.query<{ id: string }>(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
          out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, import_batch_id, reason_code_id, note, created_by)
       VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $7::timestamptz,
               $8::timestamptz, $9::date,
               EXTRACT(EPOCH FROM ($8::timestamptz - $7::timestamptz))::int, $10, $16,
               'manual', $11, $12, $13, $14, $15)
       RETURNING id`,
      [pairId, anchor.legal_entity_id, inPunch?.id ?? null, inPunch?.punched_at ?? null,
        outPunch?.id ?? null, outPunch?.punched_at ?? null, inAt, outAt, entryDate, method,
        anchor.person_id, batchId, input.reason_code_id, input.note, writeCtx.actorId, origin],
    ).catch((error: unknown) => {
      const pg = error as { code?: string; constraint?: string }
      if (pg.code === '23505' && pg.constraint && PAIR_EVENT_UNIQUE.has(pg.constraint)) {
        throw alreadyPairedError(pg.constraint === 'punch_pair_one_per_in_event' ? ['in_event_id'] : ['out_event_id'])
      }
      throw error
    })
    const insertedPair = insertedPairRows[0]
    if (!insertedPair) throw new Error('punches.service: punch_pair insert returned no row')
    const { rows: pairRows } = await tx.query<ManualPairResult['pair']>(
      `SELECT pp.id, pp.legal_entity_id, pp.in_event_id, pp.in_event_punched_at::text AS in_event_punched_at,
              pp.out_event_id, pp.out_event_punched_at::text AS out_event_punched_at,
              pp.in_at::text AS in_at, pp.out_at::text AS out_at, pp.entry_date::text AS entry_date,
              pp.duration_seconds, pp.crosses_midnight, pp.pairing_method, pp.confidence, pp.person_id,
              pp.version,
              pp.employment_contract_id, pp.import_batch_id, pp.review_item_id, pp.reason_code_id,
              rc.name_ar AS reason_code, rc.name_ar AS reason_name_ar, pp.note, pp.created_by,
              ua.display_name AS created_by_name_ar, pp.created_at::text AS created_at
         FROM punch_pair pp
         LEFT JOIN reason_code rc ON rc.id = pp.reason_code_id
         LEFT JOIN user_account ua ON ua.id = pp.created_by
        WHERE pp.id = $1`,
      [pairId],
    )
    const pair = pairRows[0]
    if (!pair) throw new Error(`punches.service: inserted punch_pair ${pairId} could not be reloaded`)

    const punchEventIds = [inPunch?.id, outPunch?.id].filter((id): id is string => id !== undefined)
    const { rows: actionRows } = await tx.query(
      `INSERT INTO cleaning_action (id, legal_entity_id, import_batch_id, rule, action, punch_event_ids, actor_id)
       VALUES ($1, $2, $3, $4, 'paired', $5::text[], $6)
       RETURNING id, import_batch_id, run_no, rule, action, parameter_value, rule_id,
                 punch_event_ids, detail, actor_id, at::text AS at`,
      [ulid(), anchor.legal_entity_id, batchId, method, punchEventIds, writeCtx.actorId],
    )
    const cleaningAction = actionRows[0]
    if (!cleaningAction) throw new Error('punches.service: cleaning_action insert returned no row')

    const attribution = await createAttributionService().attribute(pairId)
    if (attribution.outcome === 'period_closed' || attribution.outcome === 'period_proposed') {
      await assertContractMonthOpen(tx, {
        id: attribution.employment_contract_id,
        site_id: candidate?.site_id ?? '',
        department_id: attribution.department_id,
        legal_entity_id: anchor.legal_entity_id,
      }, attribution.entry_date)
      throw new Error('manualPair: attribution returned period_closed after preflight')
    }
    if (attribution.outcome === 'attributed') {
      await assertManualRepairAdmission(tx, scopeCtx, attribution.employment_contract_id, input.reason_code_id, input.note)
      // §15.5, the same non-overlap rule as the preflight above. The re-check after
      // attribution reads the same effective segments, and the pair just written is a
      // `device_repaired` one, so it never matches itself.
      await assertNoOverlappingHumanSegment(tx, anchor.person_id, anchor.legal_entity_id, inAt, outAt)

      await attendanceRecordWriteHooks.run({
        tx, legalEntityId: anchor.legal_entity_id,
        attendanceRecordIds: [attribution.record_id, attribution.previous_record_id].filter((id): id is string => id !== null),
        ctx: writeCtx,
      })
    }

    await createAlertsService().personDay(anchor.person_id, entryDate, anchor.legal_entity_id)
    const geography = await createAlertsService().geographic(anchor.person_id, entryDate, anchor.legal_entity_id)
    if (geography.verdict === 'implausible') {
      const sla = await queueItemSlaFor(tx, await legalEntityCodeById(tx, anchor.legal_entity_id), 'geographic_implausibility')
      const evidence = {
        person_id: geography.person_id,
        entry_date: geography.entry_date,
        earlier: geography.earlier,
        later: geography.later,
        observed_separation: geography.observed_separation,
        required_minimum: geography.required_minimum,
        shortfall: geography.shortfall,
        matrix: geography.matrix,
      }
      const laterRows = await tx.query<{ department_id: string | null }>(
        'SELECT department_id FROM attendance_record WHERE id = $1 AND legal_entity_id = $2',
        [geography.later.attendance_record_id, anchor.legal_entity_id],
      )
      await raiseQueueItems(tx, [{
        kind: 'geographic_implausibility',
        subjectRef: { punch_event_id: anchor.id }, evidence, personId: anchor.person_id,
        siteId: geography.later.site_id, departmentId: laterRows.rows[0]?.department_id ?? null,
        importBatchId: batchId, period: entryDate.slice(0, 7), legalEntityId: anchor.legal_entity_id,
      }], () => sla)
    }
    if (durationSeconds > maxSpanHours * 3600 && attribution.outcome === 'attributed' && candidate) {
      const sla = await queueItemSlaFor(tx, await legalEntityCodeById(tx, anchor.legal_entity_id), 'over_20h_span')
      await raiseQueueItems(tx, [{
        kind: 'over_20h_span', subjectRef: { punch_pair_id: pairId },
        evidence: {
          duration_seconds: Math.round(durationSeconds),
          max_span_hours: maxSpanHours,
          entry_date: entryDate,
        },
        personId: anchor.person_id, siteId: candidate.site_id, departmentId: candidate.department_id,
        importBatchId: batchId, period: entryDate.slice(0, 7), legalEntityId: anchor.legal_entity_id,
      }], () => sla)
    }

    const eventIds = punchEventIds
    const resolvedReviewItemIds = await resolvePairedUnpairedPunchItems(
      tx,
      anchor.legal_entity_id,
      eventIds.map((punchEventId) => ({ punchEventId, punchPairId: pairId })),
    )
    const { rows: queueRows } = await tx.query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'orphan_out'
          AND status <> 'resolved' AND subject_ref->>'punch_event_id' = ANY($2::text[])
        ORDER BY detected_at, id`,
      [anchor.legal_entity_id, eventIds],
    )
    for (const item of queueRows) {
      await createQueueService().resolve(item.id, {
        resolution_kind: 'paired', resolution_ref: { punch_pair_id: pairId },
        reason_code_id: input.reason_code_id, note: input.note ?? undefined,
      }, writeCtx)
      resolvedReviewItemIds.push(item.id)
    }

    const recordId = attribution.outcome === 'attributed' ? attribution.record_id : null
    const { rows: recordRows } = recordId
      ? await tx.query<{ id: string; source_flag: SourceFlag; device_seconds: number; payable_seconds: number }>(
        `SELECT id, source_flag, device_seconds, payable_seconds FROM attendance_record WHERE id = $1`, [recordId],
      )
      : { rows: [] as { id: string; source_flag: 'آلي' | 'يدوي' | 'مقترح' | 'مرحّل' | 'مصلح'; device_seconds: number; payable_seconds: number }[] }
    const record = recordRows[0] ?? null
    // WS-C3: a manual repair CANNOT come back `left_unattributed`, and the narrowing is
    // deliberate rather than a cast. This path writes a `device_repaired` segment, and
    // `decideHeldOrEffective` returns before any of the arrival rules for every origin but
    // `device` — the exempt overlap lives past that gate and is unreachable from here. The
    // fallback is therefore defensive, not a silent swallow: if a future origin ever reaches
    // it, the operator sees the worst case (nothing attributed) rather than a record id that
    // was never written, which is what an unchecked union member would hand the T-6 screen.
    const attributionResult = {
      outcome: attribution.outcome === 'ambiguous' ? 'ambiguous' : 'attributed',
      record_id: recordId,
    } as const
    await createAuditWriter().write({
      actorId: writeCtx.actorId, actorRole: writeCtx.actorRole, realm: writeCtx.realm,
      legalEntityId: anchor.legal_entity_id,
      entityType: 'punch_pair', entityId: pairId, action: 'create',
      before: beforeRecord ? {
        device_seconds: beforeRecord.device_seconds,
        payable_seconds: beforeRecord.payable_seconds,
        source_flag: beforeRecord.source_flag,
      } : null,
      after: {
        pairing_method: method, person_id: anchor.person_id,
        employment_contract_id: attribution.outcome === 'attributed' ? attribution.employment_contract_id : null,
        attendance_record_id: recordId, in_event_id: inPunch?.id ?? null, out_event_id: outPunch?.id ?? null,
        typed_side: typedSide, typed_at: typedInstant ?? rawTypedAt, in_at: inAt, out_at: outAt,
        duration_seconds: Math.round(durationSeconds), attribution_outcome: attribution.outcome,
        resolved_review_item_ids: resolvedReviewItemIds,
      },
      reason: writeCtx.reason ?? input.note ?? 'manual punch repair', reasonCodeId: input.reason_code_id,
      ip: writeCtx.ip ?? null, station: writeCtx.station ?? null, requestId: writeCtx.requestId,
    })

    return {
      pair,
      cleaning_action: cleaningAction as ManualPairResult['cleaning_action'],
      attribution: attributionResult,
      record,
      resolved_review_item_ids: resolvedReviewItemIds,
      recordIdForMismatch: recordId,
      legalEntityId: anchor.legal_entity_id,
    }
    },
  ))
  if (result.recordIdForMismatch) scheduleRosterMismatchDetectionAfterImport([result.recordIdForMismatch], result.legalEntityId)
  return {
    pair: result.pair,
    cleaning_action: result.cleaning_action,
    attribution: result.attribution,
    record: result.record,
    resolved_review_item_ids: result.resolved_review_item_ids,
  }
}
