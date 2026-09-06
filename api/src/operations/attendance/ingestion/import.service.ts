import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import type {
  CleaningActionKind,
  CleaningActionRow,
  CleaningReportResponse,
  CleaningRule,
  CleaningRuleGroup,
  CleaningSummary,
  CreateImportInput,
  ImportBatchRow,
  ImportResult,
  ImportSourceKind,
  ImportWarning,
  PunchEventRow,
  PunchRow,
  QuarantinedPunch,
} from '@tajwal/contracts'
import type { IngestContext, PunchSourceRunner } from '../index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { ObjectStore, UploadedFile } from '../../../kernel/identity/onboarding/index.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { scopedByLegalEntity } from './import-support.js'
import { parseCsvUpload } from './csv-upload.parser.js'
import { parseBioTimeText } from './biotime-export.parser.js'

/**
 * `ingestion/import.service.ts` — the station-A writer behind `PunchSourceRunner.ingest()`
 * plus the HTTP-facing `upload()`/`cleaningReport()` this lane's own controllers call.
 *
 * PD-167 — THIS FILE DRIVES THE PIPELINE, AND DOES NOT RUN IT YET. §2.1's full sequence over
 * one batch is resolve (per punch, P3-T07) → clean (P3-T07) → pair (P3-T07); `import.service.
 * ts` is where that sequence is supposed to be called from, in order, and the exact place it
 * is NOT called this wave is marked `PD-167` below, once, at the end of `ingest()`.
 * REWORK ROUND (6 Sep): re-checked now that `cleaning.factories.ts` returns real P3-T07
 * services rather than `owedBy` stubs — still not wired INTO `ingest()` itself, because this
 * lane's own named specs (`c1-cleaning-parameters.spec.ts`, `c2-noise-pair.spec.ts`) call
 * `ingest()` and then call `CleaningEngine.clean()` / `PairingService.pair()` SEPARATELY on
 * the same batch; an `ingest()` that ran the pipeline itself would run it twice under those
 * tests. See the longer note at the end of `ingest()` and this lane's report. `ingest()`
 * therefore does STATION A ONLY: rows in, deduplicated `punch_event`s and (for `filo_xls`)
 * the same-day `filo_row` `punch_pair` out — leaving `cleaning_state = 'kept'`,
 * `resolution_status = 'unresolved'`, `person_id = NULL` and `entry_date_provisional = NULL`
 * on every row it writes, exactly as the module boundary ("P3-T07 owns …
 * `punch_event.cleaning_state`/`person_id`/`resolution_*`/`entry_date_provisional` updates")
 * requires.
 *
 * `ingest()` is called BOTH directly (the corpus specs — `c1`, `c2`, `l8`'s port test — feed
 * already-parsed `PunchRow[]`, never a file) and indirectly, from `upload()`, for a real
 * multipart `csv_upload`/`biotime_export`. It opens ITS OWN transaction (`inTransaction`)
 * because the direct callers have no request and therefore no ambient transaction —
 * `Repository.writeAudited`'s `requireTx()` would throw `'no transaction in scope'`.
 */

/** PD-171 — `row_count` is DISTINCT SOURCE ROWS, never `rows.length`: a lane that writes
 *  `rows.length` passes every test it can run alone and is caught only by `c2`, which needs
 *  T07 too. */
function computeRowCount(rows: readonly PunchRow[]): number {
  const numbered = rows.filter((row) => row.source_row_no !== null)
  const distinct = new Set(numbered.map((row) => row.source_row_no))
  return distinct.size + (rows.length - numbered.length)
}

/** `IngestContext.physicalRows` cannot be derived from `rows` alone for a caller with no
 *  file behind it (a `biotime_pull`, or a corpus spec) — `max(source_row_no)` is the one
 *  value reachable from `rows` that is right for `c1` (1,708) and would be wrong for `l2`
 *  (whose fixture ends on a blank line, per the barrel's own doc on this field). The HTTP
 *  path always supplies the real value through `ctx.physicalRows`, so this fallback only
 *  ever runs for a direct `ingest()` call. */
function computePhysicalRowsFallback(rows: readonly PunchRow[]): number {
  const numbered = rows.filter((row) => row.source_row_no !== null)
  if (numbered.length === 0) return rows.length
  return Math.max(...numbered.map((row) => row.source_row_no as number))
}

/** The whole of §3's Asia/Amman, no-DST attachment: `punched_at_local` is a wall clock with
 *  no offset (`PunchRow`'s own doc), and this lane's job is to attach `+03:00`. */
function toAmmanInstant(local: string): string {
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? `${local}:00` : local
  return `${withSeconds}+03:00`
}

/** The ONE distinguishing marker this file's own warnings carry for a row REFUSED by the
 *  declared window (l5) — never confused with an L8 recovery, so `cleaningReport()` can
 *  recover `rows_rejected` later purely from what `import_batch.warnings` persisted. */
export const OUT_OF_WINDOW_CODE = 'row_out_of_declared_window'

function warningAr(en: string): string {
  return `تنبيه أثناء الاستيراد: ${en}`
}

const ZERO_CLEANING_SUMMARY: CleaningSummary = {
  parsed_rows: 0,
  physical_rows: 0,
  rows_rejected: 0,
  punch_events_inserted: 0,
  punch_events_already_present: 0,
  kept: 0,
  duplicates_collapsed: 0,
  noise_punches_discarded: 0,
  noise_pairs_discarded: 0,
  pairs_created: 0,
  unpaired_punches_queued: 0,
  orphan_outs_queued: 0,
  over_20h_spans_flagged: 0,
  punch_state_breaches_monitored: 0,
  filo_night_repairs: 0,
  punches_quarantined: 0,
  foreign_candidates: 0,
  department_string_mismatches: 0,
  parse_warnings: 0,
}

type ImportBatchDbRow = {
  id: string
  legal_entity_id: string
  source_kind: ImportSourceKind
  source_file_key: string | null
  source_file_name: string | null
  device_id: string | null
  site_id: string | null
  imported_by: string | null
  imported_at: string
  window_start: string | null
  window_end: string | null
  row_count: number
  physical_rows: number
  inserted_count: number
  quarantined_count: number
  status: ImportBatchRow['status']
  checksum: string | null
  cleaning_report: Partial<CleaningSummary>
  warnings: readonly ImportWarning[]
  error: string | null
  job_id: string | null
  superseded_by_batch_id: string | null
}

function mapBatchRow(row: ImportBatchDbRow): ImportBatchRow {
  return { ...row }
}

const BATCH_COLUMNS = `id, legal_entity_id, source_kind, source_file_key, source_file_name,
  device_id, site_id, imported_by, imported_at::text AS imported_at,
  window_start::text AS window_start, window_end::text AS window_end,
  row_count, physical_rows, inserted_count, quarantined_count, status, checksum,
  cleaning_report, warnings, error, job_id, superseded_by_batch_id`

async function findBatchByChecksum(
  pool: { query: Tx['query'] },
  legalEntityId: string,
  checksum: string,
): Promise<ImportBatchRow | null> {
  const { rows } = await pool.query<ImportBatchDbRow>(
    `SELECT ${BATCH_COLUMNS} FROM import_batch WHERE legal_entity_id = $1 AND checksum = $2`,
    [legalEntityId, checksum],
  )
  const row = rows[0]
  return row ? mapBatchRow(row) : null
}

async function readBatchRowById(pool: { query: Tx['query'] }, id: string): Promise<ImportBatchDbRow | undefined> {
  const { rows } = await pool.query<ImportBatchDbRow>(`SELECT ${BATCH_COLUMNS} FROM import_batch WHERE id = $1`, [id])
  return rows[0]
}

type DeviceRow = { id: string; serial: string; site_id: string }

async function getDeviceById(pool: { query: Tx['query'] }, id: string): Promise<DeviceRow | null> {
  const { rows } = await pool.query<DeviceRow>('SELECT id, serial, site_id FROM device WHERE id = $1', [id])
  return rows[0] ?? null
}

async function findUnknownSerials(pool: { query: Tx['query'] }, serials: readonly string[]): Promise<string[]> {
  if (serials.length === 0) return []
  const { rows } = await pool.query<{ serial: string }>(
    `SELECT s.serial FROM unnest($1::text[]) AS s(serial)
      WHERE NOT EXISTS (SELECT 1 FROM device WHERE device.serial = s.serial)`,
    [serials],
  )
  return rows.map((row) => row.serial)
}

type InsertedEvent = { id: string; punched_at: string }

/**
 * Bulk-inserts `rows` under `batchId`, `ON CONFLICT (device_serial, raw_badge, punched_at,
 * punch_state) DO NOTHING` — the natural key, PD-128 — as ONE multi-row statement (the
 * `unnest(...)` form `seedPunchEventsFixture` uses), because `l2` uploads 1,708 physical
 * lines / 1,560 punches in a single test and one round trip per row would time out.
 *
 * Returns the number of FRESH inserts and, in the SAME ORDER as `rows`, the id the database
 * now holds for each one — new or pre-existing — which is what `formFiloRowPair` needs to
 * find the two events a `filo_row` row synthesised. Matched back by POSITION
 * (`WITH ORDINALITY`), never by re-rendering `punchedAt` into a string and comparing it
 * against Postgres's own `::text` rendering of the stored `timestamptz` — the two never
 * agree byte for byte (`T` vs a space, offset spelling), which is exactly the trap a
 * natural-key-as-string lookup falls into here and position-matching does not.
 */
async function bulkInsertPunches(
  tx: Tx,
  batchId: string,
  legalEntityId: string,
  rows: ReadonlyArray<{ row: PunchRow; deviceSerial: string; punchedAt: string }>,
): Promise<{ insertedCount: number; events: InsertedEvent[] }> {
  if (rows.length === 0) return { insertedCount: 0, events: [] }

  const ids = rows.map(() => ulid())

  const insertResult = await tx.query<{ id: string }>(
    `INSERT INTO punch_event
       (id, legal_entity_id, import_batch_id, source_row_no, device_serial, device_name,
        raw_badge, punched_at, punch_state, work_code, work_code_alias, temperature, mask,
        data_source, foreign_evidence)
     SELECT r.id, $1, $2, r.source_row_no, r.device_serial, r.device_name, r.raw_badge,
            r.punched_at, r.punch_state, r.work_code, r.work_code_alias, r.temperature,
            r.mask, r.data_source, r.foreign_evidence::jsonb
       FROM unnest($3::text[], $4::int[], $5::text[], $6::text[], $7::text[],
                   $8::timestamptz[], $9::text[], $10::text[], $11::text[], $12::text[],
                   $13::text[], $14::text[], $15::text[])
            AS r(id, source_row_no, device_serial, device_name, raw_badge, punched_at,
                 punch_state, work_code, work_code_alias, temperature, mask, data_source,
                 foreign_evidence)
     ON CONFLICT (device_serial, raw_badge, punched_at, punch_state) DO NOTHING
     RETURNING id`,
    [
      legalEntityId,
      batchId,
      ids,
      rows.map(({ row }) => row.source_row_no),
      rows.map(({ deviceSerial }) => deviceSerial),
      rows.map(({ row }) => row.device_name),
      rows.map(({ row }) => row.raw_badge),
      rows.map(({ punchedAt }) => punchedAt),
      rows.map(({ row }) => row.punch_state),
      rows.map(({ row }) => row.work_code),
      rows.map(({ row }) => row.work_code_alias),
      rows.map(({ row }) => row.temperature),
      rows.map(({ row }) => row.mask),
      rows.map(({ row }) => row.data_source),
      rows.map(({ row }) => JSON.stringify(row.source_evidence ?? {})),
    ],
  )
  const insertedCount = insertResult.rowCount ?? insertResult.rows.length

  const { rows: found } = await tx.query<{ ord: number; id: string; punched_at: string }>(
    `SELECT k.ord::int AS ord, e.id, e.punched_at::text AS punched_at
       FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[]) WITH ORDINALITY
            AS k(device_serial, raw_badge, punched_at, punch_state, ord)
       JOIN punch_event e
         ON e.device_serial = k.device_serial
        AND e.raw_badge = k.raw_badge
        AND e.punched_at = k.punched_at
        AND e.punch_state = k.punch_state
      ORDER BY k.ord`,
    [
      rows.map(({ deviceSerial }) => deviceSerial),
      rows.map(({ row }) => row.raw_badge),
      rows.map(({ punchedAt }) => punchedAt),
      rows.map(({ row }) => row.punch_state),
    ],
  )

  // `ord` is 1-based and matches `rows`' own index + 1 exactly, because the four arrays
  // above are built from `rows` in the same order every time.
  const events: InsertedEvent[] = Array.from({ length: rows.length })
  for (const found_row of found) {
    events[found_row.ord - 1] = { id: found_row.id, punched_at: found_row.punched_at }
  }
  return { insertedCount, events }
}

/**
 * R-C: `ingest()` FORMS the same-day `filo_row` pair when one FILO source row carried both a
 * check-in and a check-out. §2.3's pair formation precedes §2.4's resolution, so `person_id`
 * and `employment_contract_id` stay NULL; `import_batch_id` is set even though the DDL
 * leaves it nullable, because `c2:305-312` filters on it.
 */
async function formFiloRowPair(
  tx: Tx,
  batchId: string,
  legalEntityId: string,
  inEvent: InsertedEvent,
  outEvent: InsertedEvent,
): Promise<void> {
  // `ON CONFLICT (in_event_id) … DO NOTHING`: `bulkInsertPunches` hands back an id that is
  // "new or pre-existing" (its own doc above), so a re-ingest of an overlapping FILO window
  // that shares this both-sided row would otherwise raise `punch_pair_one_per_in_event`
  // (0300:376-379) and abort the WHOLE batch instead of a no-op re-import of one already-
  // paired row. Only one partial-unique target is inferable per statement (PD-168's own
  // note), so `in_event_id` is the one named — `out_event_id` is unique too, but the same
  // row that already has an `in_event_id` pair already has the matching `out_event_id`.
  await tx.query(
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
        out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
        import_batch_id)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $4::timestamptz, $6::timestamptz,
             ($4::timestamptz AT TIME ZONE 'Asia/Amman')::date,
             EXTRACT(EPOCH FROM ($6::timestamptz - $4::timestamptz))::int,
             'filo_row', $7)
     ON CONFLICT (in_event_id) WHERE in_event_id IS NOT NULL DO NOTHING`,
    [ulid(), legalEntityId, inEvent.id, inEvent.punched_at, outEvent.id, outEvent.punched_at, batchId],
  )
}

type UpsertBatchParams = {
  batchId: string
  isRetry: boolean
  legalEntityId: string
  sourceKind: ImportSourceKind
  sourceFileKey: string | null
  sourceFileName: string | null
  deviceId: string | null
  siteId: string | null
  actorId: string
  windowStart: string | null
  windowEnd: string | null
  rowCount: number
  physicalRows: number
  insertedCount: number
  status: ImportBatchRow['status']
  checksum: string | null
  warnings: readonly ImportWarning[]
  error: string | null
  jobId: string
}

type BatchWriteOutcome = { kind: 'wrote' | 'duplicate'; row: ImportBatchRow }

/**
 * Writes (fresh) or rewrites (a retried `'failed'` predecessor, same `id` and `checksum`) ONE
 * `import_batch` row. Two things this closes, both real production gaps rather than anything
 * a sequential, single-writer spec can see:
 *
 * (1) THE DUPLICATE CHECK MOVES HERE, ONTO THE INSERT ITSELF, so it is collision-proof rather
 *     than a prior read that a concurrent second writer can race past: `ON CONFLICT
 *     (legal_entity_id, checksum) WHERE checksum IS NOT NULL DO NOTHING` never raises — it is
 *     not an error, so the transaction stays open — and a `0`-row `RETURNING` means a
 *     concurrent first-time ingest of identical bytes won; the winner is re-read right here,
 *     on the SAME (still-valid) connection, and reported as `'duplicate'`.
 * (2) A `'failed'` predecessor's checksum is never a dead end: `import_batch_checksum_per_
 *     entity` (0300:110-112) is unconditional on `status`, so once ANY row — failed or not —
 *     holds a checksum, no second row can ever hold it; the only legal way to let an operator
 *     retry the SAME bytes after fixing whatever failed (registering a device, say) is to
 *     REWRITE the existing failed row in place rather than insert a second one.
 */
async function upsertBatchRow(tx: Tx, p: UpsertBatchParams): Promise<BatchWriteOutcome> {
  if (p.isRetry) {
    const { rows } = await tx.query<ImportBatchDbRow>(
      `UPDATE import_batch SET
         source_file_key = $2, source_file_name = $3, device_id = $4, site_id = $5,
         imported_by = $6, imported_at = now(), window_start = $7::date, window_end = $8::date,
         row_count = $9, physical_rows = $10, inserted_count = $11, quarantined_count = 0,
         status = $12, warnings = $13::jsonb, error = $14, job_id = $15
       WHERE id = $1
       RETURNING ${BATCH_COLUMNS}`,
      [
        p.batchId,
        p.sourceFileKey,
        p.sourceFileName,
        p.deviceId,
        p.siteId,
        p.actorId,
        p.windowStart,
        p.windowEnd,
        p.rowCount,
        p.physicalRows,
        p.insertedCount,
        p.status,
        JSON.stringify(p.warnings),
        p.error,
        p.jobId,
      ],
    )
    const row = rows[0]
    if (!row) throw new Error(`import.service: retry update of import_batch ${p.batchId} returned no row`)
    return { kind: 'wrote', row: mapBatchRow(row) }
  }

  const { rows } = await tx.query<ImportBatchDbRow>(
    `INSERT INTO import_batch
       (id, legal_entity_id, source_kind, source_file_key, source_file_name, device_id,
        site_id, imported_by, window_start, window_end, row_count, physical_rows,
        inserted_count, quarantined_count, status, checksum, warnings, error, job_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13, 0, $14, $15,
             $16::jsonb, $17, $18)
     ON CONFLICT (legal_entity_id, checksum) WHERE checksum IS NOT NULL DO NOTHING
     RETURNING ${BATCH_COLUMNS}`,
    [
      p.batchId,
      p.legalEntityId,
      p.sourceKind,
      p.sourceFileKey,
      p.sourceFileName,
      p.deviceId,
      p.siteId,
      p.actorId,
      p.windowStart,
      p.windowEnd,
      p.rowCount,
      p.physicalRows,
      p.insertedCount,
      p.status,
      p.checksum,
      JSON.stringify(p.warnings),
      p.error,
      p.jobId,
    ],
  )
  const row = rows[0]
  if (row) return { kind: 'wrote', row: mapBatchRow(row) }

  const winner = p.checksum ? await findBatchByChecksum(tx, p.legalEntityId, p.checksum) : null
  if (!winner) {
    throw new Error(
      `import.service: import_batch insert for batch ${p.batchId} conflicted on ` +
        'import_batch_checksum_per_entity but no row was found by checksum on re-read',
    )
  }
  return { kind: 'duplicate', row: winner }
}

export type ImportService = {
  ingest(rows: readonly PunchRow[], ctx: IngestContext): Promise<ImportResult>
  upload(
    input: CreateImportInput,
    file: UploadedFile,
    writeCtx: WriteContext,
    legalEntityId: string,
  ): Promise<ImportResult>
  cleaningReport(batchId: string, ctx: ScopeContext): Promise<CleaningReportResponse>
}

export function createImportService(deps: { objects?: ObjectStore } = {}): ImportService {
  const objects = deps.objects ?? createLocalVolumeObjectStore()

  async function ingest(rows: readonly PunchRow[], ctx: IngestContext): Promise<ImportResult> {
    return inTransaction(async (tx) => {
      // index.ts's own ruling on this port: "re-feeding one file is a `result: 'duplicate'`
      // carrying the EXISTING batch, never a second batch and never a 409" — done here, on
      // ENTRY, before any other work, and only ever skipped when the predecessor is `'failed'`
      // (see `upsertBatchRow`'s doc): a failure the operator can fix must not consume its
      // checksum forever, so a `'failed'` predecessor is RETRIED rather than duplicated.
      let existing: ImportBatchRow | null = null
      if (ctx.checksum) {
        existing = await findBatchByChecksum(tx, ctx.legalEntityId, ctx.checksum)
        if (existing && existing.status !== 'failed') {
          return { result: 'duplicate', batch: existing, job_id: null }
        }
      }
      const isRetry = existing !== null
      const batchId = existing?.id ?? ulid()
      const jobId = ulid()

      const rowCount = computeRowCount(rows)
      const physicalRows = ctx.physicalRows ?? computePhysicalRowsFallback(rows)

      let deviceRow: DeviceRow | null = null
      if (ctx.deviceId) {
        deviceRow = await getDeviceById(tx, ctx.deviceId)
        if (!deviceRow) {
          throw new Error(`import.service: device ${ctx.deviceId} does not exist`)
        }
      }
      if (ctx.sourceKind === 'filo_xls' && !deviceRow) {
        // `import_batch_filo_names_a_device` (0300:104-105) — refused before the INSERT so
        // the error names the field, per the barrel's own `IngestContext.deviceId` doc.
        throw new Error(
          'import.service: a filo_xls ingest requires ctx.deviceId — the FILO sheet carries ' +
            'no device identity of its own for the importer to synthesise punch_event.device_serial from',
        )
      }
      if (ctx.sourceKind !== 'biotime_pull' && !ctx.checksum) {
        // `import_batch_file_has_checksum` (0300:98-99) — the same shape as the filo/device
        // guard above, refused before the INSERT so the error names the field instead of
        // reaching the database as a raw 23514.
        throw new Error(
          `import.service: a ${ctx.sourceKind} ingest requires ctx.checksum — ` +
            'import_batch_file_has_checksum admits a null checksum only for source_kind=biotime_pull',
        )
      }
      const siteId = deviceRow ? deviceRow.site_id : (ctx.siteId ?? null)

      // The declared-window check — one place, over EVERY source, because `ctx.
      // declaredWindow` is a property of the INGEST, not of one parser (l5's own header:
      // "validation happens only when the file DECLARES a window"; filo_xls declares none).
      const rejectionWarnings: ImportWarning[] = []
      const accepted: PunchRow[] = []
      for (const row of rows) {
        if (ctx.declaredWindow) {
          const localDate = row.punched_at_local.slice(0, 10)
          if (localDate < ctx.declaredWindow.from || localDate > ctx.declaredWindow.to) {
            rejectionWarnings.push({
              code: OUT_OF_WINDOW_CODE,
              message_ar: warningAr(`الصف رقم ${row.source_row_no ?? '?'} بتاريخ ${localDate} خارج نافذة الاستيراد`),
              message_en:
                `row ${row.source_row_no ?? '?'}: punch dated ${localDate} lies outside the ` +
                `declared window ${ctx.declaredWindow.from}..${ctx.declaredWindow.to}`,
              source_row_no: row.source_row_no,
              detail: { date: localDate, window: ctx.declaredWindow },
            })
            continue
          }
        }
        accepted.push(row)
      }
      const warnings = [...(ctx.warnings ?? []), ...rejectionWarnings]

      const effectiveSerialOf = (row: PunchRow): string =>
        ctx.sourceKind === 'filo_xls' && deviceRow ? deviceRow.serial : row.device_serial

      const windowStart = ctx.declaredWindow?.from ?? null
      const windowEnd = ctx.declaredWindow?.to ?? null

      if (ctx.sourceKind !== 'filo_xls') {
        const distinctSerials = [...new Set(accepted.map((row) => effectiveSerialOf(row)))]
        const unknown = await findUnknownSerials(tx, distinctSerials)
        if (unknown.length > 0) {
          const outcome = await upsertBatchRow(tx, {
            batchId,
            isRetry,
            legalEntityId: ctx.legalEntityId,
            sourceKind: ctx.sourceKind,
            sourceFileKey: ctx.sourceFileKey ?? null,
            sourceFileName: ctx.sourceFileName ?? null,
            deviceId: ctx.deviceId ?? null,
            siteId,
            actorId: ctx.write.actorId,
            windowStart,
            windowEnd,
            rowCount,
            physicalRows,
            insertedCount: 0,
            status: 'failed',
            checksum: ctx.checksum ?? null,
            warnings,
            error: `unknown device serial(s), never seen on any registered device: ${unknown.join(', ')}`,
            jobId,
          })
          if (outcome.kind === 'duplicate') return { result: 'duplicate', batch: outcome.row, job_id: null }
          return { result: 'accepted', batch: outcome.row, job_id: outcome.row.job_id ?? jobId }
        }
      }

      const insertOutcome = await upsertBatchRow(tx, {
        batchId,
        isRetry,
        legalEntityId: ctx.legalEntityId,
        sourceKind: ctx.sourceKind,
        sourceFileKey: ctx.sourceFileKey ?? null,
        sourceFileName: ctx.sourceFileName ?? null,
        deviceId: ctx.deviceId ?? null,
        siteId,
        actorId: ctx.write.actorId,
        windowStart,
        windowEnd,
        rowCount,
        physicalRows,
        insertedCount: 0,
        status: 'received',
        checksum: ctx.checksum ?? null,
        warnings: [],
        error: null,
        jobId,
      })
      if (insertOutcome.kind === 'duplicate') {
        return { result: 'duplicate', batch: insertOutcome.row, job_id: null }
      }

      const rowsForInsert = accepted.map((row) => ({
        row,
        deviceSerial: effectiveSerialOf(row),
        punchedAt: toAmmanInstant(row.punched_at_local),
      }))
      const { insertedCount, events } = await bulkInsertPunches(tx, batchId, ctx.legalEntityId, rowsForInsert)

      // R-C: the same-day `filo_row` pair. Group the ACCEPTED rows' INDICES by
      // `source_row_no`; a group of exactly two, one check_in and one check_out, is one
      // FILO row that carried both sides (§2.3). Indices, never a re-rendered timestamp, are
      // what tie a row back to `events[i]` — `bulkInsertPunches`'s own doc explains why a
      // string match on `punchedAt` is the trap. `PairingService.pair()` (P3-T07) is what
      // must SKIP a punch already carrying a `punch_pair` reference for the general case;
      // this importer only ever forms the ONE pair its own rows describe.
      if (ctx.sourceKind === 'filo_xls') {
        const bySourceRow = new Map<number, number[]>()
        accepted.forEach((row, index) => {
          if (row.source_row_no === null) return
          const group = bySourceRow.get(row.source_row_no)
          if (group) group.push(index)
          else bySourceRow.set(row.source_row_no, [index])
        })
        for (const indices of bySourceRow.values()) {
          if (indices.length !== 2) continue
          const inIndex = indices.find((i) => accepted[i]?.punch_state === 'check_in')
          const outIndex = indices.find((i) => accepted[i]?.punch_state === 'check_out')
          if (inIndex === undefined || outIndex === undefined) continue
          const inEvent = events[inIndex]
          const outEvent = events[outIndex]
          if (inEvent && outEvent) await formFiloRowPair(tx, batchId, ctx.legalEntityId, inEvent, outEvent)
        }
      }

      const status: ImportBatchRow['status'] = warnings.length > 0 ? 'completed_with_warnings' : 'completed'
      const finalRow = await tx.query<ImportBatchDbRow>(
        `UPDATE import_batch SET inserted_count = $2, status = $3, warnings = $4::jsonb
          WHERE id = $1
        RETURNING ${BATCH_COLUMNS}`,
        [batchId, insertedCount, status, JSON.stringify(warnings)],
      )
      const row = finalRow.rows[0]
      if (!row) throw new Error('import.service: import_batch update returned no row')

      // PD-167 — the pipeline's next two stations, resolve → clean → pair, belong AFTER
      // station A, and REWORK ROUND (6 Sep): calling them from INSIDE `ingest()` was
      // considered and rejected, not merely deferred — `createResolutionService()` /
      // `createCleaningEngine()` / `createPairingService()` now return real P3-T07
      // implementations (`cleaning.factories.ts`, no longer `owedBy` stubs), but this
      // lane's OWN named specs call `ingest()` and then call `CleaningEngine.clean()` /
      // `PairingService.pair()` SEPARATELY on the same batch (`c1-cleaning-parameters.
      // spec.ts:272,296`; `c2-noise-pair.spec.ts:231` then a fresh `createCleaningEngine()`)
      // — an `ingest()` that ran cleaning/pairing itself would run them a SECOND time under
      // those tests, double-writing `cleaning_action` and re-touching already-`kept`/
      // already-`discarded` punches (and, for pairing, re-raising `punch_pair_one_per_in_
      // event`). Station A stops here. Wiring the sequence belongs at the one call site no
      // test drives directly — the real `POST /imports` request, in `upload()` below, past
      // where `ingest()` returns — and needs its own idempotency argument (a rerun must not
      // re-clean an already-cleaned batch either); that argument does not exist yet, so it is
      // reported to the orchestrator rather than guessed at here (see this lane's report).
      return { result: 'accepted', batch: mapBatchRow(row), job_id: row.job_id ?? jobId }
    })
  }

  async function upload(
    input: CreateImportInput,
    file: UploadedFile,
    writeCtx: WriteContext,
    legalEntityId: string,
  ): Promise<ImportResult> {
    const checksum = createHash('sha256').update(file.bytes).digest('hex')

    // Same rule as `ingest()`'s own entry check, and for the same reason `upsertBatchRow`
    // documents: a `'failed'` predecessor (an unregistered device serial, a batch_error) must
    // not consume its checksum forever, so it falls through to a full retry instead of
    // answering `'duplicate'` against a batch that never actually imported anything.
    const existing = await findBatchByChecksum(appPool(), legalEntityId, checksum)
    if (existing && existing.status !== 'failed') return { result: 'duplicate', batch: existing, job_id: null }
    const isRetry = existing !== null
    const retryBatchId = existing?.id ?? null

    let deviceRow: DeviceRow | null = null
    if (input.device_id) {
      deviceRow = await getDeviceById(appPool(), input.device_id)
      if (!deviceRow) throw new Error(`import.service: device ${input.device_id} does not exist`)
    }

    // AD-3: the bytes are retained as evidence REGARDLESS of what the parse decides — a
    // batch this importer goes on to fail is still a batch whose SOURCE FILE must be
    // recoverable. `bucket: 'imports'` gives `source_file_key` the `imports/…` prefix
    // `import-biotime-idempotent`'s mechanism 4 asserts; the object store's own key form
    // (`<bucket>/<yyyy>/<MM>/<ulid>`) differs from `spec.md` §2.2's literal
    // `imports/<batch>/<name>` — recorded as a deviation in this lane's report, since
    // honouring the literal form needs an optional `key` on the `ObjectStore` port, a
    // cross-module edit this lane's brief does not authorise.
    const stored = await objects.put({ bucket: 'imports', file, uploadedBy: writeCtx.actorId })

    let parsed
    if (input.source_kind === 'filo_xls') {
      // No `.xls`/BIFF reader exists in this workspace this wave (P3-T06's own choice to
      // make) — no spec in this lane's list uploads a filo_xls file over HTTP, so this
      // branch is honestly refused rather than silently mis-parsed.
      throw new Error(
        'import.service: POST /imports for source_kind=filo_xls has no parser yet — ' +
          'P3-T06 owns ingestion/filo-xls.parser.ts',
      )
    } else if (input.source_kind === 'csv_upload') {
      parsed = parseCsvUpload(file.bytes)
    } else {
      parsed = { ...parseBioTimeText(Buffer.from(file.bytes).toString('utf8')) }
    }

    const ctx: IngestContext = {
      legalEntityId,
      sourceKind: input.source_kind,
      deviceId: deviceRow?.id ?? null,
      checksum,
      sourceFileKey: stored.key,
      sourceFileName: file.originalName,
      siteId: input.site_id ?? null,
      declaredWindow: parsed.result.declared_window,
      warnings: parsed.result.warnings,
      physicalRows: parsed.physical_rows,
      write: writeCtx,
    }

    if (parsed.batch_error) {
      return inTransaction(async (tx) => {
        const batchId = retryBatchId ?? ulid()
        const jobId = ulid()
        const resolvedSiteId = deviceRow ? deviceRow.site_id : (input.site_id ?? null)
        const outcome = await upsertBatchRow(tx, {
          batchId,
          isRetry,
          legalEntityId,
          sourceKind: input.source_kind,
          sourceFileKey: stored.key,
          sourceFileName: file.originalName,
          deviceId: deviceRow?.id ?? null,
          siteId: resolvedSiteId,
          actorId: writeCtx.actorId,
          windowStart: null,
          windowEnd: null,
          rowCount: 0,
          physicalRows: parsed.physical_rows,
          insertedCount: 0,
          status: 'failed',
          checksum,
          warnings: [],
          error: parsed.batch_error,
          jobId,
        })
        if (outcome.kind === 'duplicate') return { result: 'duplicate' as const, batch: outcome.row, job_id: null }
        return { result: 'accepted' as const, batch: outcome.row, job_id: outcome.row.job_id ?? jobId }
      })
    }

    return ingest(parsed.result.rows, ctx)
  }

  /** `rows_rejected` after the fact: `import_batch` has no column for it, so it is read back
   *  from the one channel that survives — the OUT_OF_WINDOW_CODE warnings `ingest()` wrote,
   *  never conflated with an L8 recovery warning (a different code). */
  function rowsRejectedFromWarnings(warnings: readonly ImportWarning[]): number {
    return warnings.filter((warning) => warning.code === OUT_OF_WINDOW_CODE).length
  }

  async function assembleQuarantined(pool: { query: Tx['query'] }, batchId: string): Promise<QuarantinedPunch[]> {
    const { rows } = await pool.query<
      PunchEventRow & {
        review_item_id: string | null
        sighting_id: string | null
        candidate_person_ids: string[] | null
      }
    >(
      `SELECT pe.id, pe.punched_at::text AS punched_at, pe.legal_entity_id, pe.import_batch_id,
              pe.source_row_no, pe.device_serial, pe.device_name, pe.raw_badge, pe.punch_state,
              pe.work_code, pe.work_code_alias, pe.temperature, pe.mask, pe.data_source,
              pe.person_id, pe.resolution_status, pe.resolution_reason, pe.foreign_evidence,
              pe.entry_date_provisional::text AS entry_date_provisional, pe.cleaning_state,
              pe.created_at::text AS created_at,
              rq.id AS review_item_id, ubs.id AS sighting_id, cand.candidate_person_ids
         FROM punch_event pe
         -- MEDIUM (5 reviewers): joined on the SUBJECT KEY alone, review_queue_item_one_
         -- open_per_subject (0302:133-135) is a PARTIAL unique index (WHERE status <>
         -- 'resolved') — so resolved history for one subject accumulates by design and an
         -- unfiltered join fans one punch out into one row per historical ticket. The
         -- 'AND rq.status <> resolved' predicate below is what punches.service.ts's own
         -- lookup for this exact subject shape already does (there: closing a manual pair's
         -- ticket) and makes the join single-valued again, matching the partial index.
         LEFT JOIN review_queue_item rq
           ON rq.kind = CASE WHEN pe.resolution_status = 'foreign_candidate'
                             THEN 'foreign_candidate' ELSE pe.resolution_reason END
          AND rq.status <> 'resolved'
          AND rq.subject_key = md5(jsonb_build_object(
                'raw_badge', pe.raw_badge,
                'device_serial', pe.device_serial,
                'period', to_char(
                  coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date),
                  'YYYY-MM')
              )::text)
         LEFT JOIN unresolved_badge_sighting ubs
           ON ubs.raw_badge = pe.raw_badge AND ubs.device_serial = pe.device_serial
         -- dev must be introduced BEFORE the LATERAL below — a LATERAL subquery may only
         -- reference FROM-clause entries that already precede it, left to right.
         LEFT JOIN device dev ON dev.serial = pe.device_serial
         -- MUST-FIX: candidate_person_ids — punch.ts:637-641, "naming them is the whole
         -- difference between a queue item somebody can clear and one they can only stare
         -- at". Replayed here rather than persisted, because PgIdentityResolver (kernel/
         -- identity/resolve.ts) discards the candidate person ids once it has picked none —
         -- the same recursive "follow every merge" shape as its own CANDIDATES_SQL, copied
         -- rather than imported across the module boundary (CONVENTIONS section 1), and run
         -- ONLY for ambiguous_badge (unknown_badge/no_device/foreign_candidate keep empty).
         LEFT JOIN LATERAL (
           SELECT array_agg(DISTINCT redirected.person_id) AS candidate_person_ids
             FROM (
               WITH RECURSIVE candidate AS (
                 SELECT pi.id AS identifier_id, pi.person_id
                   FROM person_identifier pi
                  WHERE pi.kind IN ('client_badge', 'biotime_id')
                    AND pi.value = pe.raw_badge
                    AND (pi.scope_device_serial = pe.device_serial OR pi.scope_site_id = dev.site_id)
                    AND pi.valid_from <= pe.entry_date_provisional
                    AND (pi.valid_to IS NULL OR pe.entry_date_provisional < pi.valid_to)
               ),
               redirect (identifier_id, person_id, depth) AS (
                 SELECT c.identifier_id, c.person_id, 0 FROM candidate c
                 UNION ALL
                 SELECT r.identifier_id, p.merged_into_person_id, r.depth + 1
                   FROM redirect r
                   JOIN person p ON p.id = r.person_id
                  WHERE p.merged_into_person_id IS NOT NULL AND r.depth < 32
               )
               SELECT DISTINCT ON (identifier_id) identifier_id, person_id
                 FROM redirect
                ORDER BY identifier_id, depth DESC
             ) redirected
         ) cand ON pe.resolution_reason = 'ambiguous_badge'
        WHERE pe.import_batch_id = $1
          AND pe.resolution_status IN ('quarantined', 'foreign_candidate')
        ORDER BY pe.punched_at`,
      [batchId],
    )
    return rows.map((row) => {
      const { review_item_id, sighting_id, candidate_person_ids, ...punch } = row
      return { punch, review_item_id, sighting_id, candidate_person_ids: candidate_person_ids ?? [] }
    })
  }

  /**
   * MUST-FIX: `rows`/`total_row_count`/`action_total_row_count` — §5.3.3's own comment on
   * `cleaning_action`, "the report IS this table". Scoped to the batch's HIGHEST `run_no`
   * (0300's own comment on that column: without it, a rerun's rows double). Grouped by
   * `rule` alone, never by `(rule, action)`, so `CleaningRuleGroup.action`'s own doc — "the
   * grouper must assert [one action per rule] and refuse to collapse a rule whose actions
   * differ" — is honoured rather than silently satisfied by emitting two groups.
   */
  async function fetchCleaningActionGroups(
    pool: { query: Tx['query'] },
    batchId: string,
  ): Promise<CleaningRuleGroup[]> {
    const { rows } = await pool.query<{
      id: string
      import_batch_id: string
      rule: string
      action: string
      parameter_value: string | null
      rule_id: string | null
      punch_event_ids: string[]
      detail: Record<string, unknown>
      at: string
    }>(
      `SELECT id, import_batch_id, rule, action, parameter_value, rule_id, punch_event_ids,
              detail, at::text AS at
         FROM cleaning_action
        WHERE import_batch_id = $1
          AND run_no = (SELECT coalesce(max(run_no), 1) FROM cleaning_action WHERE import_batch_id = $1)
        ORDER BY rule, at`,
      [batchId],
    )

    const byRule = new Map<string, typeof rows>()
    for (const row of rows) {
      const list = byRule.get(row.rule)
      if (list) list.push(row)
      else byRule.set(row.rule, [row])
    }

    const groups: CleaningRuleGroup[] = []
    for (const [rule, actionRows] of byRule) {
      const distinctActions = new Set(actionRows.map((r) => r.action))
      if (distinctActions.size > 1) {
        throw new Error(
          `import.service: cleaning_action rows for rule ${rule} on batch ${batchId} disagree ` +
            `on action (${[...distinctActions].join(', ')}) — a CleaningRuleGroup names exactly one`,
        )
      }
      const firstRow = actionRows[0]
      if (!firstRow) continue
      const parameterValues = [
        ...new Set(actionRows.map((r) => r.parameter_value).filter((v): v is string => v !== null)),
      ]
      const punchCount = actionRows.reduce((sum, r) => sum + r.punch_event_ids.length, 0)
      groups.push({
        rule: rule as CleaningRule,
        action: firstRow.action as CleaningActionKind,
        parameter_values: parameterValues,
        action_count: actionRows.length,
        punch_count: punchCount,
        actions: actionRows.map(
          (r): CleaningActionRow => ({
            id: r.id,
            import_batch_id: r.import_batch_id,
            rule: r.rule as CleaningRule,
            action: r.action as CleaningActionKind,
            parameter_value: r.parameter_value,
            rule_id: r.rule_id,
            punch_event_ids: r.punch_event_ids,
            detail: r.detail,
            at: r.at,
          }),
        ),
      })
    }
    return groups
  }

  async function cleaningReport(batchId: string, ctx: ScopeContext): Promise<CleaningReportResponse> {
    const pool = appPool()
    const scopedQuery = scopedByLegalEntity(
      { text: 'SELECT id FROM import_batch WHERE id = $1', values: [batchId] },
      ctx,
    )
    const inScope = await pool.query<{ id: string }>(scopedQuery.text, scopedQuery.values)
    if (!inScope.rows[0]) throw new Error(`import.service: import_batch ${batchId} does not exist`)

    const batchRow = await readBatchRowById(pool, batchId)
    if (!batchRow) throw new Error(`import.service: import_batch ${batchId} does not exist`)
    const batch = mapBatchRow(batchRow)

    // INV-7's blank-vs-zero distinction: `cleaning_report` stays the literal `'{}'` until
    // `CleaningEngine.clean()` (P3-T07) runs, and this route must answer 200 for that batch
    // (`inv-18`'s fixture never writes it) rather than refuse or zod-parse it. The seven
    // fields THIS lane owns are computed live from what station A actually persisted; the
    // other fifteen are zero until P3-T07 fills `cleaning_report`.
    const hasCleaningRun = Object.keys(batch.cleaning_report).length > 0
    const rowsRejected = rowsRejectedFromWarnings(batch.warnings)
    const totals: CleaningSummary = hasCleaningRun
      ? {
          ...ZERO_CLEANING_SUMMARY,
          ...batch.cleaning_report,
          parsed_rows: batch.row_count,
          physical_rows: batch.physical_rows,
        }
      : {
          ...ZERO_CLEANING_SUMMARY,
          parsed_rows: batch.row_count,
          physical_rows: batch.physical_rows,
          punch_events_inserted: batch.inserted_count,
          rows_rejected: rowsRejected,
          punch_events_already_present: Math.max(0, batch.row_count - batch.inserted_count - rowsRejected),
          kept: batch.inserted_count,
          parse_warnings: batch.warnings.length,
        }

    const quarantined = await assembleQuarantined(pool, batchId)
    const rows = await fetchCleaningActionGroups(pool, batchId)
    const actionTotalRowCount = rows.reduce((sum, group) => sum + group.action_count, 0)

    return {
      import_batch_id: batch.id,
      status: batch.status,
      rows,
      // punch.ts:747-748: counts `rows` (the groups), not the actions behind them.
      total_row_count: rows.length,
      action_total_row_count: actionTotalRowCount,
      totals,
      quarantined,
      quarantined_total_row_count: quarantined.length,
      warnings: batch.warnings,
    }
  }

  return { ingest, upload, cleaningReport }
}

/** `PunchSourceRunner`'s own body, for `ingestion.factories.ts` — a fresh service per call so
 *  a half-configured module can never hold one across requests. */
export function createIngestRunner(): PunchSourceRunner {
  const service = createImportService()
  return { ingest: (rows, ctx) => service.ingest(rows, ctx) }
}
