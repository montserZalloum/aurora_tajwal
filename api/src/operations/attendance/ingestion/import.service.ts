import { NotFoundException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type {
  BadgeReprocessOutcome,
  CleaningActionKind,
  CleaningActionRow,
  CleaningReportResponse,
  CleaningRule,
  CleaningRuleGroup,
  CleaningSummary,
  CreateImportInput,
  GeographicCheckOutcome,
  ImportBatchListResponse,
  ImportBatchRow,
  ImportBatchClassificationSummary,
  ImportResult,
  ImportRerunResult,
  ImportSourceKind,
  ImportTemplateVersionRow,
  ImportWarning,
  ListImportsQuery,
  PunchEventRow,
  PunchRow,
  PunchSourceWindow,
  QueueKind,
  QuarantinedPunch,
  RerunImportInput,
} from '@tajwal/contracts'
import type { BatchStreamScope, IngestContext, PairingRule, PunchSourceRunner, Resolution } from '../index.js'
import { raiseQueueItems, type QueueItemSla, type QueueItemWrite } from '../index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { ObjectStore, UploadedFile } from '../../../kernel/identity/onboarding/index.js'
import { createLocalVolumeObjectStore } from '../../../platform/object-store/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { frozenPeriodError } from '../../../platform/periods/frozen-periods.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { toBusinessDate } from '../../../platform/time.js'
import { createCleaningEngine, createPairingService, createResolutionService } from '../cleaning.factories.js'
import { resolveCleaningParameters, resolveQueueSlaFor, resolveQueueSlaForEntity } from '../cleaning/parameters.js'
import { rosterShiftWindowsFor } from '../cleaning/roster-window.js'
import { runPairingMachine } from '../cleaning/state-machine.js'
import { loadBatchStreams, type StreamPunch } from '../cleaning/streams.js'
import { createAlertsService, createAttributionService } from '../records.factories.js'
import { importWorkerLimit, runImportGroups } from './import-work.js'
import { scopedByLegalEntity } from './import-support.js'
import { parseCsvUpload } from './csv-upload.parser.js'
import { queueItemSubject } from '../queues/subject-label.js'
import { parseBioTimeText, type ParsedFile } from './biotime-export.parser.js'
import { parseFiloXlsFile } from './filo-xls.parser.js'
import { isOoxmlWorkbook, parseBioTimeWorkbook } from './biotime-export-xlsx.reader.js'
import { readTemplateFile } from './import-template-reader.js'
import { readTemplateVersion } from './import-template.repository.js'
import { enqueueClassificationRequests } from './classification-requests.js'
import { scheduleRosterMismatchDetectionAfterImport } from '../grid/roster-mismatch-trigger.js'

/**
 * `ingestion/import.service.ts` — the station-A writer behind `PunchSourceRunner.ingest()`
 * plus the HTTP-facing `upload()`/`cleaningReport()` this lane's own controllers call.
 *
 * PD-167/PD-176 (P3-T24/T24b/T24c) — `ingest()` still does STATION A ONLY, and still never
 * runs the rest of the pipeline itself: rows in, deduplicated `punch_event`s and (for
 * `filo_xls`) the same-day `filo_row` `punch_pair` out — leaving `cleaning_state = 'kept'`,
 * `resolution_status = 'unresolved'`, `person_id = NULL` and `entry_date_provisional = NULL`
 * on every row it writes, exactly as the module boundary ("P3-T07 owns …
 * `punch_event.cleaning_state`/`person_id`/`resolution_*`/`entry_date_provisional` updates")
 * requires — because this lane's own named specs (`c1-cleaning-parameters.spec.ts`,
 * `c2-noise-pair.spec.ts`) call `ingest()` and then call `CleaningEngine.clean()` /
 * `PairingService.pair()` SEPARATELY on the same batch; an `ingest()` that ran the pipeline
 * itself would run it twice under those tests.
 *
 * `upload()`, below, is the call site PD-176 always meant: PAST where `ingest()` returns,
 * and only on an `'accepted'` result (never `'duplicate'`, never inside `ingest()`'s own
 * transaction). It runs `clean()` → resolve (`resolveBatch`, one `ResolutionService.resolve()`
 * call per punch — PD-284: `on` must be computed over the SAME input `pair()` will see, and
 * `clean()` never reads `person_id`, so it can run before identity is known; P3-T25 extends
 * the pass to the discarded-noise punches `pair()`'s `roster_window` rule can readmit —
 * see `resolveBatch`'s own doc for the staged bootstrap) → `pair()`, then
 * `AttributionService.attribute()` on
 * every pair `pair()` created that names a person, then `PayableService.payable()` on every
 * record `attribute()` upserted. See `upload()`'s own comment for the transaction-boundary
 * argument and this lane's report for the rest.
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

/**
 * The declared-window check — one place, over EVERY source and every entry point
 * (`ingest()`'s own upload path AND `rerun()`'s reparse, review A finding 1), because
 * `declaredWindow` is a property of the INGEST, not of one parser (l5's own header:
 * "validation happens only when the file DECLARES a window"; filo_xls declares none). A row
 * outside the window is recorded, never silently dropped — the same `OUT_OF_WINDOW_CODE`
 * warning `ingest()` always wrote, so a reparse that re-reads a row the first pass refused
 * refuses it again, evidence intact (AD-3).
 */
function applyDeclaredWindow(
  rows: readonly PunchRow[],
  window: PunchSourceWindow | null,
): { accepted: PunchRow[]; rejectionWarnings: ImportWarning[] } {
  const rejectionWarnings: ImportWarning[] = []
  const accepted: PunchRow[] = []
  for (const row of rows) {
    if (window) {
      const localDate = row.punched_at_local.slice(0, 10)
      if (localDate < window.from || localDate > window.to) {
        rejectionWarnings.push({
          code: OUT_OF_WINDOW_CODE,
          message_ar: warningAr(`الصف رقم ${row.source_row_no ?? '?'} بتاريخ ${localDate} خارج نافذة الاستيراد`),
          message_en:
            `row ${row.source_row_no ?? '?'}: punch dated ${localDate} lies outside the ` +
            `declared window ${window.from}..${window.to}`,
          source_row_no: row.source_row_no,
          detail: { date: localDate, window },
        })
        continue
      }
    }
    accepted.push(row)
  }
  return { accepted, rejectionWarnings }
}

/**
 * The ONE source-kind parse dispatch `upload()` and `rerun()`'s reparse share (PD-341):
 * every file-backed `source_kind` parses to the same `ParsedFile` shape — `filo_xls`
 * included, through the landed BIFF8 reader's `parseFiloXlsFile` — so neither caller grows
 * a second, divergent parser path. `batch_error` is how every one of them reports a file
 * that cannot be trusted at all; the callers' existing failure vocabularies take it from
 * there.
 *
 * PD-444: `biotime_export` gets a byte sniff, not a second parser. Bytes that open with the
 * zip signature (`isOoxmlWorkbook`) are the customer's real OOXML workbook shape
 * (`Transaction_July_2026.xlsx`) and go through `parseBioTimeWorkbook`, which itself
 * serialises the workbook back into the lines `parseBioTimeText` already understands and
 * calls it — so this branch is a dispatch, not a second reading. Anything else keeps taking
 * the existing UTF-8 text path exactly as before. `csv_upload` is UNCHANGED by this: it
 * never sniffs bytes and never reaches the workbook reader.
 */
function parseImportFile(
  sourceKind: ImportSourceKind,
  bytes: Uint8Array | Buffer,
  templateVersion?: ImportTemplateVersionRow,
  fileName?: string,
  selectedDeviceSerial?: string | null,
): ParsedFile {
  if (templateVersion) {
    return readTemplateFile(
      templateVersion,
      bytes,
      fileName ?? `attendance-import.${templateVersion.file_type}`,
      selectedDeviceSerial ?? null,
    ).parsed
  }
  if (sourceKind === 'csv_upload') return parseCsvUpload(bytes)
  if (sourceKind === 'filo_xls') return parseFiloXlsFile(Buffer.from(bytes))
  if (sourceKind === 'biotime_export' && isOoxmlWorkbook(bytes)) return parseBioTimeWorkbook(Buffer.from(bytes))
  return { ...parseBioTimeText(Buffer.from(bytes).toString('utf8')) }
}

function importTemplateVersionNotFound(id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ImportTemplateVersionNotFound,
    status: 404,
    messageAr: 'إصدار قالب الاستيراد غير موجود',
    messageEn: `attendance import template version ${id} does not exist`,
    details: { id },
  })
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
  template_version_id: string | null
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
  const sourceFileName = row.source_file_name?.trim()
  const importedDate = toBusinessDate(new Date(row.imported_at))
  const label =
    sourceFileName ||
    (row.device_id ? `استيراد الجهاز في ${importedDate}` : `دفعة استيراد في ${importedDate}`)
  return { ...row, label }
}

const NO_CLASSIFICATION_SUMMARY: ImportBatchClassificationSummary = {
  status: 'none',
  counts: { pending: 0, running: 0, complete: 0, failed: 0 },
  first_error: null,
}

type ClassificationBatchSummaryRow = {
  batch_id: string
  status: ImportBatchClassificationSummary['status']
  pending_count: number
  running_count: number
  complete_count: number
  failed_count: number
  first_error: string | null
}

/**
 * T-5's attendance-side projection of the queue. A coalesced request can name several
 * source batch ids in `source_refs`; expand both that list and the primary `source_ref` so
 * every batch that joined a pending request sees the same state.
 */
async function withClassificationSummaries(
  batches: readonly ImportBatchRow[],
): Promise<ImportBatchRow[]> {
  if (batches.length === 0) return []
  const batchIds = [...new Set(batches.map((batch) => batch.id))]
  const legalEntityId = batches[0]?.legal_entity_id
  if (!legalEntityId) return batches.map((batch) => ({ ...batch, classification: NO_CLASSIFICATION_SUMMARY }))

  const { rows } = await appPool().query<ClassificationBatchSummaryRow>(
    `WITH origins AS (
       SELECT cr.id, cr.legal_entity_id, cr.scope_kind, cr.scope_ref, cr.period,
              cr.status, cr.last_error_code, cr.last_error, cr.requested_at,
              cr.source_ref AS batch_id
         FROM classification_request cr
        WHERE cr.legal_entity_id = $1 AND cr.source_ref = ANY($2::text[])
       UNION
       SELECT cr.id, cr.legal_entity_id, cr.scope_kind, cr.scope_ref, cr.period,
              cr.status, cr.last_error_code, cr.last_error, cr.requested_at,
              source.batch_id
         FROM classification_request cr
         CROSS JOIN LATERAL unnest(cr.source_refs) AS source(batch_id)
        WHERE cr.legal_entity_id = $1 AND source.batch_id = ANY($2::text[])
     ), ranked AS (
       SELECT origins.*,
              row_number() OVER (
                PARTITION BY batch_id, scope_kind, scope_ref, period
                ORDER BY requested_at DESC, id DESC
              ) AS attempt_rank
         FROM origins
     ), counts AS (
       SELECT batch_id,
              count(*) FILTER (WHERE status = 'pending' AND last_error_code IS DISTINCT FROM 'merged_into_pending')::int AS pending_count,
              count(*) FILTER (WHERE status = 'running' AND last_error_code IS DISTINCT FROM 'merged_into_pending')::int AS running_count,
              count(*) FILTER (WHERE status = 'complete' AND last_error_code IS DISTINCT FROM 'merged_into_pending')::int AS complete_count,
              count(*) FILTER (WHERE status = 'failed' AND last_error_code IS DISTINCT FROM 'merged_into_pending')::int AS failed_count,
              (array_agg(last_error ORDER BY requested_at, id)
                 FILTER (WHERE status = 'failed'
                         AND last_error_code IS DISTINCT FROM 'merged_into_pending'
                         AND last_error IS NOT NULL))[1] AS first_error
         FROM ranked
        WHERE attempt_rank = 1
        GROUP BY batch_id
     )
     SELECT batch_id,
            CASE WHEN running_count > 0 THEN 'running'
                 WHEN pending_count > 0 THEN 'pending'
                 WHEN failed_count > 0 THEN 'failed'
                 WHEN complete_count > 0 THEN 'complete'
                 ELSE 'none' END AS status,
            pending_count, running_count, complete_count, failed_count, first_error
       FROM counts`,
    [legalEntityId, batchIds],
  )
  const byBatch = new Map(rows.map((row) => [row.batch_id, row]))
  return batches.map((batch) => {
    const summary = byBatch.get(batch.id)
    if (!summary) return { ...batch, classification: NO_CLASSIFICATION_SUMMARY }
    return {
      ...batch,
      classification: {
        status: summary.status,
        counts: {
          pending: summary.pending_count,
          running: summary.running_count,
          complete: summary.complete_count,
          failed: summary.failed_count,
        },
        first_error: summary.first_error,
      },
    }
  })
}

const BATCH_COLUMNS = `id, legal_entity_id, source_kind, template_version_id, source_file_key, source_file_name,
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

/** `legalEntityId` is OPTIONAL, not because the predicate is optional but because two
 *  callers need two different answers: `upload()`'s HTTP path (below) always has the
 *  session's own entity and MUST bind it — a request in entity 1 naming an entity-2
 *  `device_id` must read as "does not exist", never as a cross-entity device (PD-231/PD-232's
 *  class). `ingest()`'s own call (unchanged) keeps its wider, un-scoped read: it is exercised
 *  directly by corpus specs with no request behind them, and entity scoping there is T05's
 *  own file to close, not this delta's. */
async function getDeviceById(
  pool: { query: Tx['query'] },
  id: string,
  legalEntityId?: string,
): Promise<DeviceRow | null> {
  const { rows } = await pool.query<DeviceRow>(
    legalEntityId === undefined
      ? 'SELECT id, serial, site_id FROM device WHERE id = $1'
      : 'SELECT id, serial, site_id FROM device WHERE id = $1 AND legal_entity_id = $2',
    legalEntityId === undefined ? [id] : [id, legalEntityId],
  )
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
    // `origin` (PD-673 R1, WS-B) is a NOT NULL column, so the writer SETS it: `filo_row` is
    // one of the four machine methods and maps to `device` with no human act behind it.
    // The literal is `segmentOrigin('filo_row', null)`, and it is a literal rather than a
    // call because the method is a SQL keyword argument here — the mapping that must not
    // be re-derived is the one in `segments/origin.ts`, and this row's method is fixed.
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
        out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
        origin, import_batch_id)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6::timestamptz, $4::timestamptz, $6::timestamptz,
             ($4::timestamptz AT TIME ZONE 'Asia/Amman')::date,
             EXTRACT(EPOCH FROM ($6::timestamptz - $4::timestamptz))::int,
             'filo_row', 'device', $7)
     ON CONFLICT (in_event_id) WHERE in_event_id IS NOT NULL DO NOTHING`,
    [ulid(), legalEntityId, inEvent.id, inEvent.punched_at, outEvent.id, outEvent.punched_at, batchId],
  )
}

type UpsertBatchParams = {
  batchId: string
  isRetry: boolean
  legalEntityId: string
  sourceKind: ImportSourceKind
  templateVersionId: string | null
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
         status = $12, warnings = $13::jsonb, error = $14, job_id = $15, template_version_id = $16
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
        p.templateVersionId,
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
        inserted_count, quarantined_count, status, checksum, warnings, error, job_id, template_version_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13, 0, $14, $15,
             $16::jsonb, $17, $18, $19)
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
      p.templateVersionId,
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

/**
 * PD-128/PD-177's bound: `oldest_plausible` is §2.6's CORRECTED rule (PD-134's rewrite) and
 * the one every landed spec that names a rule pairs with — `c3`, `c5`, `c6`,
 * `pairing-rate.spec.ts`, `resolution-entry-date.spec.ts`. `naive` is the one-slot machine
 * PD-134 deleted from the normative pseudocode, kept only as a diagnostic comparison
 * (`PairingSummary`'s own doc). `cleaning/parameters.ts`'s `CleaningParameters` has NO
 * pairing-rule member — nothing in the rules engine selects one — so the pipeline's own
 * choice is fixed here rather than resolved, and reported to the orchestrator as a
 * deviation rather than guessed at silently (PD-190).
 */
const PIPELINE_PAIRING_RULE: PairingRule = 'oldest_plausible'

/** `GET /imports`'s page size (PD-317) — `punches.service.ts`'s and the queue's. */

/** Every column `ResolutionService.resolve()` needs, for one batch, in the same order
 *  `cleaning/streams.ts` reads punches in — reused here rather than through
 *  `assembleQuarantined`'s heavier join, which exists for the cleaning-report READ, not for
 *  driving a write over every punch regardless of its (not yet decided) resolution status.
 *  `legalEntityId` is bound defence-in-depth (PD-231/PD-232's class): `batchId` alone already
 *  picks the right rows (a batch belongs to exactly one entity), so this predicate can never
 *  change the result — it exists so a caller that ever passes the wrong batch id fails
 *  loudly with zero rows rather than reading a foreign entity's punches. */
async function loadPunchEventsForBatch(batchId: string, legalEntityId: string): Promise<PunchEventRow[]> {
  const { rows } = await appPool().query<PunchEventRow>(
    `SELECT id, punched_at::text AS punched_at, legal_entity_id, import_batch_id, source_row_no,
            device_serial, device_name, raw_badge, punch_state, work_code, work_code_alias,
            temperature, mask, data_source, person_id, resolution_status, resolution_reason,
            foreign_evidence, entry_date_provisional::text AS entry_date_provisional,
            cleaning_state, created_at::text AS created_at
       FROM punch_event
      WHERE import_batch_id = $1 AND legal_entity_id = $2
      ORDER BY punched_at ASC, source_row_no ASC NULLS LAST, id ASC`,
    [batchId, legalEntityId],
  )
  return rows
}

/** `resolution.service.ts`'s own `departmentStringOf`, copied rather than reached into a
 *  file outside this cell (T05's) — CONVENTIONS §1's "copied rather than imported across the
 *  module boundary", the same choice `import-support.ts`'s own header already made. Read only
 *  for a verdict that already carries `resolution_reason = 'department_string_mismatch'`,
 *  which `resolution.service.ts`'s own `toResolution` sets ONLY when this string was non-null
 *  in the first place — so a null here on that verdict is an invariant break, not a shape to
 *  degrade quietly past (INV-18's "never a dropped ticket"). */
function claimedDepartmentOf(event: PunchEventRow): string | null {
  const value = event.foreign_evidence?.['department']
  return typeof value === 'string' && value.length > 0 ? value : null
}

const QUARANTINE_QUEUE_KINDS = [
  'unknown_badge',
  'ambiguous_badge',
  'foreign_candidate',
  'department_string_mismatch',
] as const satisfies readonly QueueKind[]

/** `pairing.service.ts`'s `alreadyPairedPunchIds`, copied (CONVENTIONS §1 — a private helper
 *  in a sibling file is never imported across it): the punches a `punch_pair` this pipeline
 *  did NOT author already claims (the importer's `filo_row`/`filo_night_repair`, a
 *  supervisor's `manual`/`manual_pair`). resolveBatch's stage 3 dates punches by the same
 *  candidate set `pair()` will see — kept plus discarded-noise minus these — never by a
 *  shift `pair()` will not form. */
async function alreadyPairedByOtherMethods(batchId: string): Promise<Set<string>> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT in_event_id AS id FROM punch_pair
      WHERE import_batch_id = $1 AND in_event_id IS NOT NULL
        AND pairing_method NOT IN ('state_machine', 'roster_window')
      UNION
     SELECT out_event_id AS id FROM punch_pair
      WHERE import_batch_id = $1 AND out_event_id IS NOT NULL
        AND pairing_method NOT IN ('state_machine', 'roster_window')`,
    [batchId],
  )
  return new Set(rows.map((row) => row.id))
}

/** The verdict → queue-item mapping PD-285 owes (INV-18: never a dropped ticket), in ONE
 *  place for every resolution stage below — a kept punch, a discarded punch's bootstrap,
 *  and a stage-3 re-resolution raise items by the same rule, and `raiseQueueItems`'s
 *  `ON CONFLICT (kind, subject_key) WHERE status <> 'resolved' DO NOTHING` collapses
 *  repeats across stages and punches into one open item per subject. */
function queueItemForVerdict(
  event: PunchEventRow,
  verdict: Resolution,
  on: string,
  siteId: string | null,
  batchId: string,
  legalEntityId: string,
): QueueItemWrite<QueueKind> | null {
  const period = on.slice(0, 7)
  if (verdict.resolution_status === 'quarantined' && verdict.resolution_reason === 'unknown_badge') {
    return {
      kind: 'unknown_badge',
      subjectRef: { raw_badge: event.raw_badge, device_serial: event.device_serial, period },
      evidence: { punch_event_id: event.id },
      personId: null,
      siteId,
      importBatchId: batchId,
      period,
      legalEntityId,
    }
  }
  if (verdict.resolution_status === 'quarantined' && verdict.resolution_reason === 'ambiguous_badge') {
    return {
      kind: 'ambiguous_badge',
      subjectRef: { raw_badge: event.raw_badge, device_serial: event.device_serial, period },
      evidence: { punch_event_id: event.id },
      personId: null,
      siteId,
      importBatchId: batchId,
      period,
      legalEntityId,
    }
  }
  if (verdict.resolution_status === 'foreign_candidate') {
    return {
      kind: 'foreign_candidate',
      subjectRef: { raw_badge: event.raw_badge, device_serial: event.device_serial, period },
      evidence: { punch_event_id: event.id },
      personId: null,
      siteId,
      importBatchId: batchId,
      period,
      legalEntityId,
    }
  }
  if (verdict.resolution_status === 'resolved' && verdict.resolution_reason === 'department_string_mismatch') {
    const rawDepartment = claimedDepartmentOf(event)
    if (rawDepartment === null) {
      throw new Error(
        `import.service: punch_event ${event.id} resolved department_string_mismatch with no ` +
          'claimed department on its own foreign_evidence — resolution.service.ts only sets ' +
          'this reason when one is present, so this contradicts that invariant',
      )
    }
    return {
      kind: 'department_string_mismatch',
      subjectRef: { device_serial: event.device_serial, raw_department: rawDepartment, period },
      evidence: { punch_event_id: event.id },
      personId: verdict.person_id,
      siteId,
      importBatchId: batchId,
      period,
      legalEntityId,
    }
  }
  return null
}

/** The month an `unknown_badge` ticket's subject names — `queueItemForVerdict`'s
 *  `on.slice(0, 7)` in SQL, with the fallback `assembleQuarantined`'s own join uses. */
const PUNCH_PERIOD_SQL =
  `to_char(coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date), 'YYYY-MM')`

/**
 * E-4's evidence (Q-18, PD-504). One `unresolved_badge_sighting` per `(raw_badge,
 * device_serial)` — 0104's UNIQUE — so a badge's second batch, or a rerun, updates the row it
 * already has and never adds one. Only an OPEN sighting moves: a mapped, foreign or dismissed
 * one is a human decision this pass does not undo. Unknown and ambiguous quarantines both
 * enter E-4 so a person can review collisions without the resolver guessing. Dates and
 * count are read from EVERY live unknown or ambiguous quarantine on the pair, never
 * incremented — a rerun over the same punches changes nothing — and `LEAST`/`GREATEST` keep
 * whatever the row already knew. `site_id` is the device's registered site; E-4 uses it
 * for the default site-wide mapping and retains the device serial for explicit exceptions.
 */
async function upsertUnknownBadgeSightings(tx: Tx, batchId: string, legalEntityId: string): Promise<void> {
  const { rows } = await tx.query<{
    raw_badge: string
    device_serial: string
    site_id: string | null
    first_seen_at: Date
    last_seen_at: Date
    punch_count: number
  }>(
    `SELECT pe.raw_badge, pe.device_serial, d.site_id,
            min(pe.punched_at) AS first_seen_at, max(pe.punched_at) AS last_seen_at,
            count(*)::int AS punch_count
       FROM punch_event pe
       LEFT JOIN device d ON d.serial = pe.device_serial
      WHERE pe.legal_entity_id = $2
        AND pe.resolution_status = 'quarantined' AND pe.resolution_reason IN ('unknown_badge', 'ambiguous_badge')
        AND (pe.raw_badge, pe.device_serial) IN (
              SELECT raw_badge, device_serial FROM punch_event
               WHERE import_batch_id = $1
                 AND resolution_status = 'quarantined' AND resolution_reason IN ('unknown_badge', 'ambiguous_badge'))
      GROUP BY pe.raw_badge, pe.device_serial, d.site_id`,
    [batchId, legalEntityId],
  )
  if (rows.length === 0) return
  await tx.query(
    `INSERT INTO unresolved_badge_sighting AS u
            (id, raw_badge, device_serial, site_id, first_seen_at, last_seen_at, punch_count)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[],
                          $5::timestamptz[], $6::timestamptz[], $7::int[])
     ON CONFLICT (raw_badge, device_serial) DO UPDATE
        SET site_id = coalesce(u.site_id, EXCLUDED.site_id),
            first_seen_at = LEAST(u.first_seen_at, EXCLUDED.first_seen_at),
            last_seen_at = GREATEST(u.last_seen_at, EXCLUDED.last_seen_at),
            punch_count = GREATEST(u.punch_count, EXCLUDED.punch_count)
      WHERE u.status = 'open'`,
    [
      rows.map(() => ulid()),
      rows.map((row) => row.raw_badge),
      rows.map((row) => row.device_serial),
      rows.map((row) => row.site_id),
      rows.map((row) => row.first_seen_at),
      rows.map((row) => row.last_seen_at),
      rows.map((row) => row.punch_count),
    ],
  )
}

/**
 * INV-18's other half (PD-504): an open unknown/ambiguous badge ticket is closed once NO
 * punch of its subject — `(raw_badge, device_serial, period)`, in any batch — remains
 * quarantined with that reason, AND an identifier now claims one of them. The resolution is
 * `mapped_identifier` naming that `person_identifier` (RESOLUTION_REF_FIELD), resolved by whoever
 * ran the pass and audited the way a T-7 action is. A subject with even one punch still
 * quarantined — a mapping whose `valid_from` does not reach it — keeps its ticket.
 */
async function closeResolvedBadgeMappingItems(
  tx: Tx,
  batchId: string,
  legalEntityId: string,
  writeCtx: WriteContext,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; before: Record<string, unknown>; identifier_id: string }>(
    `SELECT q.id, to_jsonb(q) AS before, claim.identifier_id
       FROM review_queue_item q
       CROSS JOIN LATERAL (
         SELECT pi.id AS identifier_id
           FROM punch_event pe
           JOIN device d ON d.serial = pe.device_serial
           JOIN person_identifier pi
             ON pi.kind IN ('client_badge', 'biotime_id')
            AND pi.person_id = pe.person_id
            AND pi.value = pe.raw_badge
            AND (
              pi.scope_device_serial = pe.device_serial
              OR (
                pi.scope_device_serial IS NULL
                AND pi.scope_site_id = d.site_id
                AND NOT EXISTS (
                  SELECT 1 FROM person_identifier device_pi
                   WHERE device_pi.kind IN ('client_badge', 'biotime_id')
                     AND device_pi.value = pe.raw_badge
                     AND device_pi.scope_device_serial = pe.device_serial
                     AND device_pi.valid_from <= coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
                     AND (device_pi.valid_to IS NULL OR coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) < device_pi.valid_to)
                )
              )
            )
            AND pi.valid_from <= coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)
            AND (
              pi.valid_to IS NULL
              OR coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date) < pi.valid_to
            )
          WHERE pe.legal_entity_id = q.legal_entity_id
            AND pe.raw_badge = q.subject_ref ->> 'raw_badge'
            AND pe.device_serial = q.subject_ref ->> 'device_serial'
            AND ${PUNCH_PERIOD_SQL} = q.subject_ref ->> 'period'
            AND pe.resolution_status = 'resolved'
          ORDER BY (pi.scope_device_serial = pe.device_serial) DESC, pe.punched_at DESC, pi.valid_from DESC
          LIMIT 1
       ) claim
      WHERE q.legal_entity_id = $2
        AND q.kind IN ('unknown_badge', 'ambiguous_badge')
        AND q.status <> 'resolved'
        AND (q.subject_ref ->> 'raw_badge', q.subject_ref ->> 'device_serial') IN (
              SELECT raw_badge, device_serial FROM punch_event WHERE import_batch_id = $1)
        AND NOT EXISTS (
              SELECT 1 FROM punch_event pe
               WHERE pe.legal_entity_id = q.legal_entity_id
                 AND pe.raw_badge = q.subject_ref ->> 'raw_badge'
                 AND pe.device_serial = q.subject_ref ->> 'device_serial'
                 AND ${PUNCH_PERIOD_SQL} = q.subject_ref ->> 'period'
                 AND pe.resolution_status = 'quarantined'
                 AND pe.resolution_reason = q.kind)
      FOR UPDATE OF q`,
    [batchId, legalEntityId],
  )
  if (rows.length === 0) return
  const { rows: closed } = await tx.query<{ id: string; after: Record<string, unknown> }>(
    `UPDATE review_queue_item q
        SET status = 'resolved',
            resolution_kind = 'mapped_identifier',
            resolution_ref = jsonb_build_object('person_identifier_id', c.identifier_id),
            resolution_note = $3,
            resolved_by = $4,
            resolved_at = now()
       FROM unnest($1::text[], $2::text[]) AS c(id, identifier_id)
      WHERE q.id = c.id
      RETURNING q.id, to_jsonb(q) AS after`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.identifier_id),
      'رُبطت البطاقة بموظف ونُسبت بصماتها عند إعادة معالجة الدفعة',
      writeCtx.actorId,
    ],
  )
  const beforeById = new Map(rows.map((row) => [row.id, row.before]))
  await createAuditWriter().writeMany(
    closed.map((row) => ({
      actorId: writeCtx.actorId,
      legalEntityId,
      actorRole: writeCtx.actorRole,
      realm: writeCtx.realm,
      entityType: 'review_queue_item',
      entityId: row.id,
      action: 'update' as const,
      before: beforeById.get(row.id) ?? null,
      after: row.after,
      reason: writeCtx.reason ?? null,
      reasonCodeId: null,
      ip: writeCtx.ip ?? null,
      station: writeCtx.station ?? null,
      requestId: writeCtx.requestId,
    })),
  )
}

/**
 * §2.4/BR-5 — the resolution pass PD-176 wires: one `ResolutionService.resolve()` call per
 * punch the batch holds, AFTER `clean()` and BEFORE `pair()` (PD-284, correcting this file's
 * own first cut). Nothing else calls `ResolutionService` in production
 * (`resolution.service.ts:38-40`'s own «who calls `resolve()` per punch … is
 * `import.service.ts` to wire» — this is that wiring).
 *
 * ORDER (PD-284, MUST-FIX): `clean()` runs FIRST. `CleaningEngine.clean()` never reads
 * `person_id` — its rules key on the raw `(device_serial, raw_badge)` stream (PD-167) — so it
 * does not need identity to run correctly, while `pairing.service.ts` copies
 * `punch_pair.person_id` straight off the in-punch's own `punch_event.person_id`. `on`, the
 * provisional entry date §2.4's algorithm asks for, is computed by running the SAME
 * `runPairingMachine(…, 'oldest_plausible', …)` pure function `PairingService.pair()` itself
 * uses. Doing this over the UNCLEANED stream (this file's first cut) let a noise pair discarded
 * by `clean()` close a real check-in and re-date the real check-out as an orphan on the wrong
 * day — the defect the reviewer's CASE 5 pins.
 *
 * THE THREE STAGES (P3-T25, CASE 6) — §2.6's `roster_window` broke the old boundary «a
 * discarded/collapsed punch is never resolved»: `pair()` can now readmit a discarded-noise
 * punch into a real pair, and that pair copies `person_id` off the punch itself. A discarded
 * punch left `unresolved` would silently strip its pair of person and payable seconds. The
 * circularity — the pairer needs identity to load roster windows, while a rescued punch's
 * correct BR-5 entry date comes only from the roster-aware machine, which needs the roster —
 * is broken STAGED and deterministically:
 *
 *   1. KEPT punches, exactly as PD-284 landed: the plain machine over the kept stream dates
 *      them, then each is resolved with that `on`.
 *   2. BOOTSTRAP: every `discarded_noise` punch is resolved through the same service on its
 *      own LOCAL day — identity first, with no roster, and never copied from an adjacent
 *      punch (badge ownership can turn at a date/month boundary). Collapsed duplicates stay
 *      unresolved: a collapsed punch is a second recording of an act whose surviving punch
 *      is resolved, and no station ever pairs it.
 *   3. FINAL DATING: with identity known batch-wide, the roster-aware machine runs once more
 *      over exactly the candidate set `pair()` will use (kept + discarded-noise, minus
 *      collapsed, minus punches another pairing method already claims), with the same batch
 *      roster lookup `pair()` builds. The stream was loaded BEFORE any resolution ran, so
 *      each candidate's `personId` is hydrated from its own stage-1/2 verdict first —
 *      without that the machine's roster consult is blind. Only punches whose shift entry
 *      date DISAGREES with the
 *      `on` they were resolved with are resolved again — through `resolve()`, as-of the
 *      corrected date (§2.4 resolves on entry_date), never by rewriting the date column
 *      behind the verdict's back. Residue punches (orphan/stray) keep their own local day,
 *      the same day `pair()` puts on their queue items.
 *
 * A punch `clean()` discarded and the roster never vouches for (CASE 5's 02:00/02:00:30
 * pair) is now resolved for identity — with its own local day, which is all the queue
 * evidence needs — and still never paired, because `pair()`'s PD-284 gate refuses a rescue
 * while a kept exit can still close the open shift.
 *
 * QUEUE ITEMS OWED (PD-285, tasks.md P3-T24 item (c)): INV-18 forbids a quarantine that raises
 * no ticket. Each verdict maps to AT MOST one `review_queue_item` kind, read straight off
 * `resolution.service.ts`'s own `toResolution` (:130-178) and mapped in ONE place
 * (`queueItemForVerdict`, which every stage's verdicts pass through). Only each punch's FINAL
 * outcome is raised: stages record their item per punch (including `null`) and the single
 * `raiseQueueItems` call below flattens the final non-null ones in stream order, so a
 * provisional item a stage-3 re-resolution superseded — a changed reason, or a changed period
 * and with it a changed subject key — never reaches the queue at all. For genuinely shared
 * final subjects, `raiseQueueItems`'s own
 * `ON CONFLICT (kind, subject_key) WHERE status <> 'resolved' DO
 * NOTHING` still turns several punches on one subject into exactly one open item (CASE 4).
 * The mapping itself:
 *   - `resolution_status = 'quarantined'`, `resolution_reason = 'unknown_badge'`  → `unknown_badge`
 *   - `resolution_status = 'quarantined'`, `resolution_reason = 'ambiguous_badge'` → `ambiguous_badge`
 *   - `resolution_status = 'foreign_candidate'` (reason always null on this status)  → `foreign_candidate`
 *   - `resolution_status = 'resolved'`, `resolution_reason = 'department_string_mismatch'`  → `department_string_mismatch`
 *   - `resolution_status = 'resolved'`, `resolution_reason = 'matched_identifier'` → no ticket
 *   - `resolution_status = 'quarantined'`, `resolution_reason = 'no_device'` → no `QueueKind`
 *     exists for it (`queue.ts`'s `SUBJECT_REF_KEYS` names four, not five) and it cannot be
 *     reached from `upload()`: `ingest()` already refuses the whole batch loudly
 *     (`findUnknownSerials`) before any punch reaches this pass, for every source kind
 *     `upload()` accepts. Stated rather than silently handled.
 * `import_batch.quarantined_count` (`resolution_status = 'quarantined'` only — never
 * `foreign_candidate`, a DIFFERENT status `cleaning.engine.ts`'s own `loadResolutionCounts`
 * already keeps apart) is written from this pass's FINAL verdict per punch — a stage-3
 * re-resolution updates the set rather than counting a second time; `import_batch` has no
 * `foreign_candidates` column (checked 0300 and 0307 — neither adds one), so that count is not
 * persisted, per this delta's own instruction.
 * `unknown_badge` evidence also lands in E-4's `unresolved_badge_sighting`, and a ticket whose
 * punches all resolved is closed — both in the final transaction below (PD-504).
 *
 * `scope` (`reprocessBadge`) narrows all three stages to the named badges' streams — each
 * stream's stages read only that stream (stage 3's roster lookup is keyed per person), so
 * the narrowed pass is the whole-batch pass for those streams. `quarantined_count` is then
 * counted from the batch's live rows, since the pass itself saw only part of the batch.
 */
async function resolveBatch(
  batchId: string,
  legalEntityId: string,
  siteId: string | null,
  writeCtx: WriteContext,
  scope?: BatchStreamScope,
): Promise<void> {
  const [allStreams, params, events] = await Promise.all([
    // ALL punches, not kept-only: stages 2/3 below resolve the `discarded_noise` ones too
    // (P3-T25). Stage 1's machine still runs over a kept-only in-memory filter, exactly the
    // input `{ keptOnly: true }` used to return.
    loadBatchStreams(batchId),
    resolveCleaningParameters(batchId),
    loadPunchEventsForBatch(batchId, legalEntityId),
  ])
  const streams = scope
    ? new Map(
        [...allStreams]
          .filter(([badge]) => scope.rawBadges.has(badge))
          .map(([badge, stream]) => [
            badge,
            scope.deviceSerials
              ? stream.filter((punch) => scope.deviceSerials!.has(punch.deviceSerial))
              : stream,
          ] as const)
          .filter(([, stream]) => stream.length > 0),
      )
    : allStreams
  const eventById = new Map(events.map((event) => [event.id, event]))
  const resolutionService = createResolutionService()

  const slaByKind = new Map<QueueKind, QueueItemSla>()
  for (const kind of QUARANTINE_QUEUE_KINDS) {
    const resolved = await resolveQueueSlaFor(batchId, kind)
    slaByKind.set(kind, {
      dueAfterHours: resolved?.sla.due_after_hours ?? null,
      escalatesToRoleId: resolved ? await roleIdForCode(resolved.sla.escalates_to_role) : null,
      blocksClose: resolved?.sla.blocks_close ?? false,
      queueSlaRuleId: resolved?.ruleId ?? null,
    })
  }
  const slaFor = (kind: QueueKind): QueueItemSla =>
    slaByKind.get(kind) ?? { dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null }

  /** One stream's pass output, carried into stage 3 (see this function's doc block). */
  type StreamPass = {
    stream: StreamPunch[]
    /** The LATEST queue-item outcome per punch — `null` included: a provisional verdict's
     *  item is replaced, never accumulated, when a stage-3 re-resolution changes the verdict
     *  (or its period, and with it the subject key `ON CONFLICT` can no longer merge). Only
     *  final non-null outcomes are raised, flattened in stream order after stage 3. */
    itemByPunchId: Map<string, QueueItemWrite<QueueKind> | null>
    /** The `on` each punch was last resolved with. */
    onByPunchId: Map<string, string>
    personIdByPunchId: Map<string, string | null>
    /** Punches whose LAST verdict was `quarantined` — a SET per punch, never a count per
     *  call, so a stage-3 re-resolution cannot double-count. */
    quarantinedPunchIds: Set<string>
  }

  /** One `resolve()` call and its bookkeeping — the same record-keeping for a kept punch,
   *  a discarded punch's bootstrap and a stage-3 re-resolution. */
  const resolveAndRecord = async (acc: Omit<StreamPass, 'stream'>, punchId: string, on: string): Promise<void> => {
    const event = eventById.get(punchId)
    if (!event) {
      throw new Error(
        `import.service: punch_event ${punchId} was in batch ${batchId}'s stream but missing ` +
          'from its own read-back',
      )
    }
    const verdict = await resolutionService.resolve(event, on)
    acc.onByPunchId.set(punchId, on)
    acc.personIdByPunchId.set(punchId, verdict.person_id)
    if (verdict.resolution_status === 'quarantined') acc.quarantinedPunchIds.add(punchId)
    else acc.quarantinedPunchIds.delete(punchId)
    acc.itemByPunchId.set(punchId, queueItemForVerdict(event, verdict, on, siteId, batchId, legalEntityId))
  }

  const streamResults = await runImportGroups(
    [...streams.values()],
    importWorkerLimit(appPool().options.max),
    async (stream): Promise<StreamPass> => {
      const acc: Omit<StreamPass, 'stream'> = {
        itemByPunchId: new Map(),
        onByPunchId: new Map(),
        personIdByPunchId: new Map(),
        quarantinedPunchIds: new Set(),
      }
      const kept = stream.filter((punch) => punch.cleaningState === 'kept')

      // Stage 1 (PD-284, unchanged): `on` for every KEPT punch from the plain machine over
      // the kept stream, so a discarded noise pair can never re-date a real punch.
      const machine = runPairingMachine(
        kept,
        PIPELINE_PAIRING_RULE,
        params.pairingWindowHours,
        params.maxSpanHours,
        undefined,
        {
          shiftGroupingToleranceHours: params.shiftGroupingToleranceHours,
          splitBreakMaxHours: params.splitBreakMaxHours,
        },
      )
      const keptOnByPunchId = new Map<string, string>()
      for (const shift of machine.shifts) {
        keptOnByPunchId.set(shift.inPunch.id, shift.entryDate)
        keptOnByPunchId.set(shift.outPunch.id, shift.entryDate)
      }
      for (const punch of [...machine.orphanIn, ...machine.orphanOut, ...machine.strayIn]) {
        keptOnByPunchId.set(punch.id, toBusinessDate(new Date(punch.punchedAt)))
      }
      for (const punch of kept) {
        await resolveAndRecord(acc, punch.id, keptOnByPunchId.get(punch.id) ?? toBusinessDate(new Date(punch.punchedAt)))
      }

      // Stage 2 (P3-T25): identity bootstrap for the punches `clean()` discarded as noise.
      // Each is resolved through the same service on its OWN local day — never by copying an
      // adjacent punch's identity, because badge ownership can turn at a date/month
      // boundary. The date is provisional; stage 3 corrects it for the punches the
      // roster-aware machine actually pairs.
      for (const punch of stream) {
        if (punch.cleaningState !== 'discarded_noise') continue
        await resolveAndRecord(acc, punch.id, toBusinessDate(new Date(punch.punchedAt)))
      }

      return { stream, ...acc }
    },
  )

  // Stage 3 (P3-T25): FINAL entry dates, computed over the input `pair()` actually runs on —
  // kept + discarded-noise, minus collapsed and minus punches a non-pipeline pairing method
  // already claims, with the batch roster lookup `pair()` builds. Only a punch whose shift
  // entry date disagrees with the `on` it was resolved with is resolved again, as-of the
  // corrected date (§2.4 resolves on entry_date — identity is re-asked, never copied).
  const hasDiscarded = streamResults.some((result) =>
    result.stream.some((punch) => punch.cleaningState === 'discarded_noise'),
  )
  if (hasDiscarded) {
    const personIds = new Set<string>()
    let fromDate: string | null = null
    let toDate: string | null = null
    for (const result of streamResults) {
      for (const punch of result.stream) {
        const personId = result.personIdByPunchId.get(punch.id)
        if (personId) personIds.add(personId)
        const date = toBusinessDate(new Date(punch.punchedAt))
        if (fromDate === null || date < fromDate) fromDate = date
        if (toDate === null || date > toDate) toDate = date
      }
    }
    const windows = await rosterShiftWindowsFor([...personIds], fromDate!, toDate!)
    const roster = (personId: string, entryDate: string) => windows.get(personId)?.get(entryDate) ?? null
    const alreadyPaired = await alreadyPairedByOtherMethods(batchId)
    for (const result of streamResults) {
      // Hydrate each candidate's `personId` from ITS OWN stage-1/2 verdict: the stream was
      // loaded before any resolution ran, so every `StreamPunch.personId` is still the
      // pre-resolution value (normally null) and the machine's roster consult would be
      // blind. This is a read of the verdict map, never a copy from an adjacent punch.
      const candidates = result.stream
        .filter((punch) => punch.cleaningState !== 'collapsed_duplicate' && !alreadyPaired.has(punch.id))
        .map((punch) => {
          const personId = result.personIdByPunchId.get(punch.id)
          return personId === undefined || personId === punch.personId
            ? punch
            : Object.assign({}, punch, { personId })
        })
      if (candidates.length === 0) continue
      const machine = runPairingMachine(
        candidates,
        PIPELINE_PAIRING_RULE,
        params.pairingWindowHours,
        params.maxSpanHours,
        roster,
        {
          shiftGroupingToleranceHours: params.shiftGroupingToleranceHours,
          splitBreakMaxHours: params.splitBreakMaxHours,
        },
      )
      for (const shift of machine.shifts) {
        for (const punchId of [shift.inPunch.id, shift.outPunch.id]) {
          if (result.onByPunchId.get(punchId) === shift.entryDate) continue
          await resolveAndRecord(result, punchId, shift.entryDate)
        }
      }
    }
  }

  // Queue evidence is intentionally combined in the source stream order, never whichever
  // worker happened to finish first: a department-mismatch subject can span badges. Only
  // each punch's FINAL outcome is raised — a provisional item superseded by a stage-3
  // re-resolution was never sent (the raise below is this pass's only write), so nothing
  // obsolete ever reaches the queue; several punches genuinely sharing one final subject
  // still collapse into one open item through `raiseQueueItems`'s ON CONFLICT (CASE 4).
  const items: QueueItemWrite<QueueKind>[] = []
  for (const result of streamResults) {
    for (const punch of result.stream) {
      const item = result.itemByPunchId.get(punch.id)
      if (item) items.push(item)
    }
  }
  const quarantinedCount = streamResults.reduce((count, result) => count + result.quarantinedPunchIds.size, 0)

  await inTransaction(async (tx) => {
    if (items.length > 0) await raiseQueueItems(tx, items, slaFor)
    await upsertUnknownBadgeSightings(tx, batchId, legalEntityId)
    await closeResolvedBadgeMappingItems(tx, batchId, legalEntityId, writeCtx)
    if (scope) {
      await tx.query(
        `UPDATE import_batch
            SET quarantined_count = (SELECT count(*) FROM punch_event
                                      WHERE import_batch_id = $1 AND resolution_status = 'quarantined')
          WHERE id = $1`,
        [batchId],
      )
    } else {
      await tx.query('UPDATE import_batch SET quarantined_count = $2 WHERE id = $1', [batchId, quarantinedCount])
    }

    // PD-284's consequence, found by the second review: `CleaningEngine.clean()` computes
    // `punches_quarantined`/`foreign_candidates`/`department_string_mismatches` from
    // `punch_event.resolution_status`/`resolution_reason` (`cleaning/cleaning.engine.ts:92-108`,
    // predicates at :95-97) and stores them once, into `import_batch.cleaning_report`, the
    // instant it runs. Under PD-284's reorder `clean()` now runs BEFORE this pass, while every
    // punch is still `unresolved` — so its own numbers are permanently stale zeros, and
    // `cleaningReport()`'s `totals` (served from that same stored blob) would disagree with
    // its own LIVE `quarantined` list (INV-9). Recomputed here, after resolution has actually
    // run, with the identical predicates copied from `cleaning.engine.ts:95-97` rather than
    // imported (that function is private to its own file, not exported), and merged the same
    // way `pairing.service.ts:315-323` merges `pairs_created` on top of the same JSONB.
    const { rows: resolutionCountRows } = await tx.query<{
      quarantined: string
      foreign: string
      mismatches: string
    }>(
      `SELECT
         count(*) FILTER (WHERE resolution_status = 'quarantined')::text AS quarantined,
         count(*) FILTER (WHERE resolution_status = 'foreign_candidate')::text AS foreign,
         count(*) FILTER (WHERE resolution_reason = 'department_string_mismatch')::text AS mismatches
       FROM punch_event
      WHERE import_batch_id = $1`,
      [batchId],
    )
    const counts = resolutionCountRows[0]
    await tx.query('UPDATE import_batch SET cleaning_report = cleaning_report || $2::jsonb WHERE id = $1', [
      batchId,
      JSON.stringify({
        punches_quarantined: Number(counts?.quarantined ?? 0),
        foreign_candidates: Number(counts?.foreign ?? 0),
        department_string_mismatches: Number(counts?.mismatches ?? 0),
      }),
    ])
  })
}

async function roleIdForCode(code: string): Promise<string | null> {
  const { rows } = await appPool().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [code])
  return rows[0]?.id ?? null
}

/**
 * Station C then D then E, over every pair of the batch that names a person —
 * `upload()`'s own sequence, extracted so `rerun()` (PD-318 step 5) re-enters the SAME
 * code rather than a copy. `punch_pair.person_id` is nullable (a pair can form among
 * punches `resolve()` just quarantined), and there is no person here for attribution to
 * guess at — the quarantine's own `review_queue_item` (raised by `resolveBatch`) is
 * already the review path for it.
 *
 * STATION E (PD-334). `personDay()`/`geographic()` had no production caller before this
 * task — this is that caller. Runs once, AFTER the whole C/D loop, over every DISTINCT
 * `(person_id, entry_date)` station D just paid, read back from `attendance_record` by the
 * `record_id`s the loop collected — the RECORD's own day (BR-5), never a pair's, because
 * two contracts of one man can land two records for one calendar day and each needs the
 * SAME day-sum computed once rather than twice with half the evidence. `geographic()`
 * raises nothing on its own (verified: `alerts.service.ts` calls `raiseQueueItems` only
 * from `personDay`), so an `implausible` verdict is raised here — exactly ONE
 * `geographic_implausibility` item per person-day, for the FIRST implausible hop
 * `geographic()` itself reports (its own contract: one verdict per call, never every pair
 * of the day). The kind's `queue_sla` is batch-invariant (same entity, same kind, for the
 * whole call) and is resolved ONCE below, entity-only — never the batch's own site, because
 * the two records a finding compares can sit at two DIFFERENT sites and no single one is
 * the right one to resolve the rule against (PD-122; mirrors `alerts.service.ts`'s own
 * `queueItemSlaFor` for `over_16h_person_day`/`over_24h_person_day`).
 */
/**
 * RE-012/PD-565 + classification freshness (30 Sep 2026) — a pair skipped for landing in a
 * frozen month never gets a silent zero. `attribute()` does not create or pay its record;
 * this appends the distinct reason to the batch warnings so T-5 shows why the punch was
 * quarantined. Proposed periods are named separately because the operator can withdraw the
 * proposal; a closed period follows the settlement path.
 */
async function recordFrozenPeriodSkip(
  personId: string,
  entryDate: string,
  yearMonth: string,
  status: 'proposed' | 'closed',
  batchId: string,
  legalEntityId: string,
): Promise<void> {
  const proposed = status === 'proposed'
  const warning: ImportWarning = {
    code: proposed ? 'proposed_period_skipped' : 'closed_period_skipped',
    message_ar: warningAr(proposed
      ? `قيد بتاريخ ${entryDate} يقع في الشهر ${yearMonth} المقترح للإقفال — لم يُنشأ له سجل حضور ولم يُحتسب راتبه؛ اسحب اقتراح الإقفال أولاً ثم أعد المعالجة`
      : `قيد بتاريخ ${entryDate} يقع في الفترة المحاسبية ${yearMonth} المقفلة — لم يُنشأ له سجل حضور ولم يُحتسب راتبه؛ أي تصحيح يمر عبر الفروقات`),
    message_en: proposed
      ? `a punch for person ${personId} on ${entryDate} falls in accounting period ${yearMonth}, proposed for close — no attendance_record was created and nothing was priced; withdraw the close proposal before rerunning`
      : `a punch for person ${personId} on ${entryDate} falls in the already-closed accounting period ${yearMonth} — no attendance_record was created and nothing was priced; the correction path is settlement components (فروقات), never a silent recompute`,
    source_row_no: null,
    detail: { person_id: personId, entry_date: entryDate, year_month: yearMonth, period_status: status },
  }
  await appPool().query(
    `UPDATE import_batch
        SET warnings = warnings || $2::jsonb,
            status = CASE WHEN status = 'completed' THEN 'completed_with_warnings' ELSE status END
      WHERE id = $1 AND legal_entity_id = $3`,
    [batchId, JSON.stringify([warning]), legalEntityId],
  )
}

/** A late device punch on a client-final day remains import evidence without changing pay. */
async function recordClientFinalSkip(
  personId: string,
  entryDate: string,
  departmentId: string,
  dailySheetId: string,
  batchId: string,
  legalEntityId: string,
): Promise<void> {
  const warning: ImportWarning = {
    code: 'client_final_attendance_held',
    message_ar: `قيد متأخر بتاريخ ${entryDate} يعود إلى كشف اعتمده العميل نهائياً — حُفظ للمراجعة ولم يُغيّر الحضور المعتمد أو مستحقات الرواتب`,
    message_en: `a late punch for ${entryDate} belongs to a client-final attendance sheet — retained for review without changing approved attendance or payroll values`,
    source_row_no: null,
    detail: { person_id: personId, entry_date: entryDate, department_id: departmentId, daily_sheet_id: dailySheetId },
  }
  await appPool().query(
    `UPDATE import_batch
        SET warnings = warnings || $2::jsonb,
            status = CASE WHEN status = 'completed' THEN 'completed_with_warnings' ELSE status END
      WHERE id = $1 AND legal_entity_id = $3`,
    [batchId, JSON.stringify([warning]), legalEntityId],
  )
}

async function attributeAndPay(
  batchId: string,
  legalEntityId: string,
  scope?: BatchStreamScope,
): Promise<string[]> {
  // A scoped pass (`reprocessBadge`) attributes only pairs of the named badge streams inside
  // the readers that mapping covers; a pair crossing outside that reader set is left alone.
  const { rows: pairRows } = await appPool().query<{ id: string; person_id: string }>(
    `SELECT pp.id, pp.person_id FROM punch_pair pp
      WHERE pp.import_batch_id = $1 AND pp.legal_entity_id = $2
        AND pp.person_id IS NOT NULL
        AND ($3::text[] IS NULL OR EXISTS (
              SELECT 1 FROM punch_event pe
               WHERE pe.import_batch_id = $1
                 AND pe.id IN (pp.in_event_id, pp.out_event_id)
                 AND pe.raw_badge = ANY($3::text[])))
        AND ($4::text[] IS NULL OR NOT EXISTS (
              SELECT 1 FROM punch_event pe
               WHERE pe.import_batch_id = $1
                 AND pe.id IN (pp.in_event_id, pp.out_event_id)
                 AND NOT (pe.device_serial = ANY($4::text[]))))
      ORDER BY pp.in_at`,
    [batchId, legalEntityId, scope ? [...scope.rawBadges] : null, scope?.deviceSerials ? [...scope.deviceSerials] : null],
  )
  const attribution = createAttributionService()
  const pairsByPerson = new Map<string, string[]>()
  for (const pair of pairRows) {
    const pairs = pairsByPerson.get(pair.person_id)
    if (pairs) pairs.push(pair.id)
    else pairsByPerson.set(pair.person_id, [pair.id])
  }
  const paidRecordGroups = await runImportGroups(
    [...pairsByPerson.entries()],
    importWorkerLimit(appPool().options.max),
    async ([personId, pairIds]) => {
      const paidRecordIds: string[] = []
      // The service factories return stateless transaction-per-call adapters. Pairs for one
      // person nevertheless remain serial, preserving their original in_at order.
      for (const pairId of pairIds) {
        const outcome = await attribution.attribute(pairId)
        // An 'ambiguous' outcome raised its own review_queue_item and produced no record —
        // correct, not an error (spec.md §2.7 step 4's fallback is OFFERED, never applied).
        // Station D has nothing to compute on it.
        if (outcome.outcome === 'attributed') {
          paidRecordIds.push(outcome.record_id)
          if (outcome.previous_record_id !== null) paidRecordIds.push(outcome.previous_record_id)
        } else if (outcome.outcome === 'period_closed' || outcome.outcome === 'period_proposed') {
          // The attribution backstop records WHY the pair was not paid. `rerun()`'s upfront
          // refusal is the whole-batch case; this is the per-pair case it cannot see when a
          // batch also contains writable dates.
          await recordFrozenPeriodSkip(
            personId,
            outcome.entry_date,
            outcome.year_month,
            outcome.outcome === 'period_proposed' ? 'proposed' : 'closed',
            batchId,
            legalEntityId,
          )
        } else if (outcome.outcome === 'client_final') {
          await recordClientFinalSkip(
            personId,
            outcome.entry_date,
            outcome.department_id,
            outcome.daily_sheet_id,
            batchId,
            legalEntityId,
          )
        }
      }
      return paidRecordIds
    },
  )
  // The completed C/D scheduling run is the barrier: no person-day can observe a partly paid import.
  const paidRecordIds = paidRecordGroups.flat()
  if (paidRecordIds.length === 0) return []

  const { rows: personDays } = await appPool().query<{ person_id: string; entry_date: string }>(
    `SELECT DISTINCT person_id, entry_date::text AS entry_date
       FROM attendance_record
      WHERE id = ANY($1) AND legal_entity_id = $2
      ORDER BY entry_date, person_id`,
    [paidRecordIds, legalEntityId],
  )
  const alerts = createAlertsService()
  const geoSla = await resolveGeographicImplausibilitySla(await legalEntityCodeById(legalEntityId))
  const daysByPerson = new Map<string, Array<{ person_id: string; entry_date: string }>>()
  for (const personDay of personDays) {
    const days = daysByPerson.get(personDay.person_id)
    if (days) days.push(personDay)
    else daysByPerson.set(personDay.person_id, [personDay])
  }
  await runImportGroups(
    [...daysByPerson.values()],
    importWorkerLimit(appPool().options.max),
    async (days) => {
      for (const { person_id, entry_date } of days) {
        await alerts.personDay(person_id, entry_date, legalEntityId)
        const outcome = await alerts.geographic(person_id, entry_date, legalEntityId)
        if (outcome.verdict === 'implausible') {
          await raiseGeographicImplausibility(outcome, legalEntityId, batchId, geoSla)
        }
      }
    },
  )
  return paidRecordIds
}

/**
 * The batch and all stations have committed before this queue write starts. An enqueue
 * failure is operationally visible in the API log but cannot turn a successful import into
 * a failed response; the gap backfill can safely enqueue the records later.
 */
async function enqueueClassificationAfterImport(
  recordIds: readonly string[],
  options: {
    sourceKind: 'import' | 'import_rerun' | 'badge_reprocess'
    sourceRef: string
    actorId: string | null
    legalEntityId: string
  },
): Promise<void> {
  try {
    await enqueueClassificationRequests(recordIds, options)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('classification request enqueue failed after import stations committed', {
      event: 'classification_request_enqueue_failed',
      sourceKind: options.sourceKind,
      sourceRef: options.sourceRef,
      legalEntityId: options.legalEntityId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/** `geographic_implausibility`'s `queue_sla`, resolved ONCE per `attributeAndPay` call
 *  (batch-invariant: same entity, same kind) rather than once per implausible person-day. */
async function resolveGeographicImplausibilitySla(legalEntityCode: string): Promise<QueueItemSla> {
  const resolved = await resolveQueueSlaForEntity(legalEntityCode, 'geographic_implausibility')
  if (!resolved) return { dueAfterHours: null, escalatesToRoleId: null, blocksClose: false, queueSlaRuleId: null }
  return {
    dueAfterHours: resolved.sla.due_after_hours,
    escalatesToRoleId: await roleIdForCode(resolved.sla.escalates_to_role),
    blocksClose: resolved.sla.blocks_close,
    queueSlaRuleId: resolved.ruleId,
  }
}

/**
 * The item an `implausible` verdict owes (PD-334) — `geographic()` itself only answers,
 * never raises. `subject_ref.punch_event_id` is the LATER record's day-pair in-event (the
 * punch that arrived too soon), falling back to the earlier's. When NEITHER carries one —
 * two MANUAL records of the same day, which IS reachable on the import path because
 * `geographic()` evaluates the WHOLE day and not merely the records this run touched (PD-334
 * amended after review: the first draft's «not the import path's case» was the
 * orchestrator's error) — no item can be subjected under the contract's `{punch_event_id}`
 * shape, so the finding is recorded as a batch `ImportWarning` instead of dropped silently
 * (INV-18); `personDay` above has already run for the day regardless. `evidence` is the
 * verdict's own `GeographicSeparationEvidence` fields, exactly as `device.ts:718-731` types
 * them — nothing added, nothing dropped. `importBatchId` binds the item to the run that
 * raised it, the same way `resolveBatch`'s own items are bound.
 */
async function raiseGeographicImplausibility(
  outcome: Extract<GeographicCheckOutcome, { verdict: 'implausible' }>,
  legalEntityId: string,
  batchId: string,
  sla: QueueItemSla,
): Promise<void> {
  const laterInEvent = await inEventIdForDayPair(
    outcome.person_id,
    outcome.later.employment_contract_id,
    outcome.entry_date,
    legalEntityId,
  )
  const earlierInEvent =
    laterInEvent === null
      ? await inEventIdForDayPair(outcome.person_id, outcome.earlier.employment_contract_id, outcome.entry_date, legalEntityId)
      : null
  const punchEventId = laterInEvent ?? earlierInEvent
  if (!punchEventId) {
    await recordUnsubjectedGeographicFinding(outcome, batchId, legalEntityId)
    return
  }

  const departmentId = await departmentIdForRecord(outcome.later.attendance_record_id, legalEntityId)
  const evidence = {
    person_id: outcome.person_id,
    entry_date: outcome.entry_date,
    earlier: outcome.earlier,
    later: outcome.later,
    observed_separation: outcome.observed_separation,
    required_minimum: outcome.required_minimum,
    shortfall: outcome.shortfall,
    matrix: outcome.matrix,
  }

  await inTransaction((tx) =>
    raiseQueueItems(
      tx,
      [
        {
          kind: 'geographic_implausibility',
          subjectRef: { punch_event_id: punchEventId },
          evidence,
          personId: outcome.person_id,
          siteId: outcome.later.site_id,
          departmentId,
          importBatchId: batchId,
          period: outcome.entry_date.slice(0, 7),
          legalEntityId,
          severity: 'normal',
        },
      ],
      () => sla,
    ),
  )
}

/**
 * INV-18: a finding that cannot be subjected under the contract's `{punch_event_id}` shape
 * (`queue.ts:139` — a manual pair carries no in-event, `punch_pair_manual_has_no_events`) is
 * never dropped silently; it is recorded as a warning on the batch instead. Station E runs
 * AFTER `ingest()` (or, on a rerun, the reparse step) already decided `status` from ITS OWN
 * warnings, so this flips a `'completed'` batch to `'completed_with_warnings'` — never any
 * other status, and never twice into two different ones — and the existing PD-285 re-read
 * after the last station is what puts both the new warning and the flipped status on the
 * response body (`upload()`'s own re-read; `rerun()`'s own re-read does the same).
 */
async function recordUnsubjectedGeographicFinding(
  outcome: Extract<GeographicCheckOutcome, { verdict: 'implausible' }>,
  batchId: string,
  legalEntityId: string,
): Promise<void> {
  const warning: ImportWarning = {
    code: 'geographic_implausibility_unsubjected',
    message_ar: warningAr(
      `تباعد جغرافي غير معقول بتاريخ ${outcome.entry_date} — لا توجد بصمة دخول على أي من ` +
        'السجلّين لتعليق الإشعار عليها',
    ),
    message_en:
      `geographic_implausibility on ${outcome.entry_date}: neither the earlier nor the later ` +
      'record has an in-punch to subject the finding to (two manual entries) — recorded as a ' +
      'batch warning instead of a review-queue item',
    source_row_no: null,
    detail: {
      person_id: outcome.person_id,
      entry_date: outcome.entry_date,
      earlier_attendance_record_id: outcome.earlier.attendance_record_id,
      later_attendance_record_id: outcome.later.attendance_record_id,
      observed_separation: outcome.observed_separation,
      required_minimum: outcome.required_minimum,
    },
  }
  await appPool().query(
    `UPDATE import_batch
        SET warnings = warnings || $2::jsonb,
            status = CASE WHEN status = 'completed' THEN 'completed_with_warnings' ELSE status END
      WHERE id = $1 AND legal_entity_id = $3`,
    [batchId, JSON.stringify([warning]), legalEntityId],
  )
}

/** The day-pair's arriving punch for one side of a geographic verdict, entity-scoped —
 *  `punch_pair` carries its own `legal_entity_id` (PD-231's reason for scoping every read
 *  applies here too: `person_id` is global and could otherwise answer from a foreign row). */
async function inEventIdForDayPair(
  personId: string,
  employmentContractId: string,
  entryDate: string,
  legalEntityId: string,
): Promise<string | null> {
  const { rows } = await appPool().query<{ in_event_id: string | null }>(
    `SELECT in_event_id FROM punch_pair
      WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
        AND legal_entity_id = $4
      ORDER BY in_at LIMIT 1`,
    [personId, employmentContractId, entryDate, legalEntityId],
  )
  return rows[0]?.in_event_id ?? null
}

/** The later record's own department, for the raised item's `department_id` — not part of
 *  `GeographicEvidenceRecord` (`device.ts:685-701`), so a second, equally scoped read. */
async function departmentIdForRecord(recordId: string, legalEntityId: string): Promise<string | null> {
  const { rows } = await appPool().query<{ department_id: string | null }>(
    `SELECT department_id FROM attendance_record WHERE id = $1 AND legal_entity_id = $2`,
    [recordId, legalEntityId],
  )
  return rows[0]?.department_id ?? null
}

/** `legal_entity.id` -> its `code`, the shape `resolveQueueSlaForEntity` wants —
 *  `records-support.ts`'s own small read (private to `records/`), copied rather than
 *  reached for across that boundary: the same per-module duplication CONVENTIONS §4
 *  already tolerates, and the one this file's own `roleIdForCode` above already uses. */
async function legalEntityCodeById(legalEntityId: string): Promise<string> {
  const { rows } = await appPool().query<{ code: string }>('SELECT code FROM legal_entity WHERE id = $1', [
    legalEntityId,
  ])
  const code = rows[0]?.code
  if (code === undefined) {
    throw new Error(`import.service: no legal_entity row for id ${legalEntityId}`)
  }
  return code
}

/** Terminal statuses PD-318 allows a rerun over — `superseded` (its punches belong to the
 *  batch that replaced it) and the non-terminal three (`received`, `parsing`, `cleaning`,
 *  a rerun racing the first run) are refused with `ImportBatchNotRerunnable`. */
const RERUNNABLE_STATUSES = new Set<ImportBatchRow['status']>(['completed', 'completed_with_warnings', 'failed'])

export type ImportService = {
  ingest(rows: readonly PunchRow[], ctx: IngestContext): Promise<ImportResult>
  upload(
    input: CreateImportInput,
    file: UploadedFile,
    writeCtx: WriteContext,
    legalEntityId: string,
    templateVersionId?: string | null,
  ): Promise<ImportResult>
  cleaningReport(batchId: string, ctx: ScopeContext): Promise<CleaningReportResponse>
  list(ctx: ScopeContext, query: ListImportsQuery): Promise<ImportBatchListResponse>
  get(id: string, ctx: ScopeContext): Promise<ImportBatchRow>
  rerun(
    id: string,
    input: RerunImportInput,
    writeCtx: WriteContext,
    scope: ScopeContext,
  ): Promise<ImportRerunResult>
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

      const { accepted, rejectionWarnings } = applyDeclaredWindow(rows, ctx.declaredWindow ?? null)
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
            templateVersionId: ctx.templateVersionId ?? null,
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
        templateVersionId: ctx.templateVersionId ?? null,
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

      // PD-167 — the pipeline's next stations, resolve → clean → pair → attribute → payable,
      // stay OUT of `ingest()` deliberately, still: this lane's OWN named specs call
      // `ingest()` and then call `CleaningEngine.clean()` / `PairingService.pair()`
      // SEPARATELY on the same batch (`c1-cleaning-parameters.spec.ts:272,296`;
      // `c2-noise-pair.spec.ts:231` then a fresh `createCleaningEngine()`) — an `ingest()`
      // that ran cleaning/pairing itself would run them a SECOND time under those tests,
      // double-writing `cleaning_action` and re-touching already-`kept`/already-`discarded`
      // punches (and, for pairing, re-raising `punch_pair_one_per_in_event`). Station A stops
      // here; `upload()`, below, is the one call site none of those specs drive, and is
      // where the rest of the sequence is now wired (P3-T24/T24b/T24c).
      return { result: 'accepted', batch: mapBatchRow(row), job_id: row.job_id ?? jobId }
    })
  }

  async function upload(
    input: CreateImportInput,
    file: UploadedFile,
    writeCtx: WriteContext,
    legalEntityId: string,
    templateVersionId?: string | null,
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
      // PD-231/PD-232's class: bound to the SESSION's own entity — an entity-1 request
      // naming an entity-2 device_id must read as "does not exist", never drive the whole
      // pipeline (and a queue item) into entity 1 off an entity-2 person.
      deviceRow = await getDeviceById(appPool(), input.device_id, legalEntityId)
      // The tenancy shape every scoped by-id read answers with (tenancy-probe.spec.ts's
      // `expectTenancy404`): Nest's NotFoundException, rendered as the 404 envelope — never
      // a bare Error, which the filter renders as a 500 (orchestrator's edit after the probe).
      if (!deviceRow) throw new NotFoundException(`import.service: device ${input.device_id} does not exist`)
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

    // PD-341: one dispatch for every file-backed source_kind, FILO's landed BIFF8 reader
    // included. A structural FILO refusal arrives as `batch_error` and is answered by the
    // SAME 'failed'-batch vocabulary below that a malformed BioTime/CSV file gets.
    const templateVersion = templateVersionId
      ? await readTemplateVersion(appPool(), templateVersionId, legalEntityId)
      : undefined
    if (templateVersionId && !templateVersion) {
      throw importTemplateVersionNotFound(templateVersionId)
    }
    if (templateVersion && templateVersion.source_kind !== input.source_kind) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'القالب المختار لا يطابق نوع مصدر الاستيراد',
        messageEn: 'the selected template does not match the import source kind',
      })
    }
    const parsed = parseImportFile(
      input.source_kind,
      file.bytes,
      templateVersion ?? undefined,
      file.originalName ?? undefined,
      templateVersion ? deviceRow?.serial ?? null : null,
    )
    const parserError =
      parsed.batch_error && templateVersion
        ? 'الملف لا يطابق القالب المختار'
        : parsed.batch_error

    const ctx: IngestContext = {
      legalEntityId,
      sourceKind: input.source_kind,
      deviceId: deviceRow?.id ?? null,
      checksum,
      sourceFileKey: stored.key,
      sourceFileName: file.originalName,
      templateVersionId: templateVersionId ?? null,
      siteId: input.site_id ?? null,
      declaredWindow: parsed.result.declared_window,
      warnings: parsed.result.warnings,
      physicalRows: parsed.physical_rows,
      write: writeCtx,
    }

    if (parserError) {
      return inTransaction(async (tx) => {
        const batchId = retryBatchId ?? ulid()
        const jobId = ulid()
        const resolvedSiteId = deviceRow ? deviceRow.site_id : (input.site_id ?? null)
        const outcome = await upsertBatchRow(tx, {
          batchId,
          isRetry,
          legalEntityId,
          sourceKind: input.source_kind,
          templateVersionId: templateVersionId ?? null,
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
          error: parserError,
          jobId,
        })
        if (outcome.kind === 'duplicate') return { result: 'duplicate' as const, batch: outcome.row, job_id: null }
        return { result: 'accepted' as const, batch: outcome.row, job_id: outcome.row.job_id ?? jobId }
      })
    }

    const ingested = await ingest(parsed.result.rows, ctx)
    // `upload()`'s own pre-check above (checksum, before any parse or object-store write)
    // already answers 'duplicate' for every request that can reach one; `ingest()`'s
    // identical entry check (PD-176/PD-172's own reason: no station runs on a duplicate)
    // is therefore structurally unreachable from here except by a genuine concurrent-upload
    // race, which this line still narrows for correctly rather than assuming away.
    if (ingested.result === 'duplicate') return ingested

    // Stations B (clean → resolve → pair — PD-284's order, see `resolveBatch`'s own doc), C
    // (attribute) and D (payable) run here, AFTER `ingest()`'s own transaction has already
    // committed — never wrapped inside it, and never inside one shared transaction of their
    // own either. Each call below opens (or, for `resolveBatch`'s per-punch `resolve()`
    // calls and its own queue-item pass, re-opens) its OWN transaction, the same way
    // `CleaningEngine.clean()`, `PairingService.pair()`, `AttributionService.attribute()`
    // and `PayableService.payable()` already do on their own — see this lane's report for
    // the transaction-boundary argument (a crash between stations leaves a batch with real
    // pairs and no records, which is a `status = 'failed'` batch a human can see and
    // re-upload, never a silently short one).
    try {
      await createCleaningEngine().clean(ingested.batch.id)
      await resolveBatch(ingested.batch.id, ingested.batch.legal_entity_id, ingested.batch.site_id, writeCtx)
      await createPairingService().pair(ingested.batch.id, PIPELINE_PAIRING_RULE)
      // Stations C and D, over every pair this run created that names a person.
      const paidRecordIds = await attributeAndPay(ingested.batch.id, ingested.batch.legal_entity_id)
      await enqueueClassificationAfterImport(paidRecordIds, {
        sourceKind: 'import',
        sourceRef: ingested.batch.id,
        actorId: writeCtx.actorId,
        legalEntityId: ingested.batch.legal_entity_id,
      })
      // PD-546: the finished months these records fall in get the §2.13 detector, off-request.
      scheduleRosterMismatchDetectionAfterImport(paidRecordIds, ingested.batch.legal_entity_id)
    } catch (error) {
      // A halt with its OWN HTTP answer (a 404/409 `DomainError` a station threw on purpose)
      // must stay that answer — marking the batch 'failed' and returning 201 would swallow a
      // deliberate refusal into a generic one. Only a genuine failure — anything that is NOT
      // a `DomainError` — marks the batch, below.
      if (error instanceof DomainError) throw error

      // A station threw after `ingest()` committed: real punches, and very possibly real
      // pairs, already exist for this batch, so this can never come back as a silent 201
      // with zero records. `'failed'` + `error` is the SAME vocabulary the `parsed.
      // batch_error` branch above already answers with for a loud refusal
      // (`import_batch_failed_has_reason`, 0300:95) — read back and returned rather than
      // left for the caller to re-fetch.
      const message = error instanceof Error ? error.message : String(error)
      const failed = await inTransaction(async (tx) => {
        const result = await tx.query<ImportBatchDbRow>(
          `UPDATE import_batch SET status = 'failed', error = $2 WHERE id = $1 RETURNING ${BATCH_COLUMNS}`,
          [ingested.batch.id, message],
        )
        const row = result.rows[0]
        if (!row) {
          throw new Error(
            `import.service: import_batch ${ingested.batch.id} vanished while recording a pipeline failure`,
            { cause: error },
          )
        }
        return row
      })
      return { result: 'accepted', batch: mapBatchRow(failed), job_id: ingested.job_id }
    }

    // PD-285/INV-9: the 201 body is the batch RE-READ after the last station, never
    // `ingest()`'s own snapshot — `cleaning_report.punch_events_inserted`/`pairs_created`
    // and `quarantined_count` are all written by stations that ran AFTER that snapshot was
    // taken, and a caller reading the snapshot would see `{}`/0 forever.
    const finalRow = await readBatchRowById(appPool(), ingested.batch.id)
    if (!finalRow) {
      throw new Error(`import.service: import_batch ${ingested.batch.id} vanished after the pipeline finished`)
    }
    return { result: 'accepted', batch: mapBatchRow(finalRow), job_id: ingested.job_id }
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
        review_subject_ref: Record<string, unknown> | null
        review_period: string | null
        review_entry_date_label: string | null
        review_person_name_ar: string | null
        review_job_no: string | null
        review_department_name_ar: string | null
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
              rq.id AS review_item_id,
              rq.subject_ref AS review_subject_ref,
              rq.period AS review_period,
              CASE
                WHEN COALESCE(rq.subject_ref->>'entry_date', rq.subject_ref->>'date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
                THEN to_char(COALESCE(rq.subject_ref->>'entry_date', rq.subject_ref->>'date')::date, 'DD/MM/YYYY')
                ELSE NULL
              END AS review_entry_date_label,
              review_person.name_ar AS review_person_name_ar,
              review_person.master_job_number AS review_job_no,
              review_department.name_ar AS review_department_name_ar,
              ubs.id AS sighting_id, cand.candidate_person_ids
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
         LEFT JOIN person review_person ON review_person.id = rq.person_id
         LEFT JOIN department review_department ON review_department.id = rq.department_id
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
      const {
        review_item_id,
        review_subject_ref,
        review_period,
        review_entry_date_label,
        review_person_name_ar,
        review_job_no,
        review_department_name_ar,
        sighting_id,
        candidate_person_ids,
        ...punch
      } = row
      const review_item_subject = review_item_id
        ? queueItemSubject({
            subject_ref: review_subject_ref,
            period: review_period,
            entry_date_label: review_entry_date_label,
            person_name_ar: review_person_name_ar,
            job_no: review_job_no,
            department_name_ar: review_department_name_ar,
          })
        : null
      return {
        punch,
        review_item_id,
        review_item_subject,
        sighting_id,
        candidate_person_ids: candidate_person_ids ?? [],
      }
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
      const group = byRule.get(row.rule)
      if (group) group.push(row)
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

  /**
   * `GET /imports` (PD-317). PD-310/tasks.md P3-T26 F4: `scoped()` appends its predicate at
   * the literal end of the text and also matches a `FILTER (WHERE …)` inside the SELECT
   * list, so the scope is bound to a PLAIN SELECT first — no ORDER BY, no aggregate, no
   * FILTER — and only THAT is wrapped as a subquery for the order and the totals.
   */
  async function list(ctx: ScopeContext, query: ListImportsQuery): Promise<ImportBatchListResponse> {
    const clauses: string[] = []
    const values: unknown[] = []
    if (query.site) {
      values.push(query.site)
      clauses.push(`site_id = $${values.length}`)
    }
    if (query.device) {
      values.push(query.device)
      clauses.push(`device_id = $${values.length}`)
    }
    if (query.status) {
      values.push(query.status)
      clauses.push(`status = $${values.length}`)
    }
    if (query.source_kind) {
      values.push(query.source_kind)
      clauses.push(`source_kind = $${values.length}`)
    }
    if (query.from) {
      // `from`/`to` are INCLUSIVE Asia/Amman calendar dates on `imported_at` (PD-317,
      // CONVENTIONS §3). The double cast (`::date::timestamp`) is deliberate: a bare
      // `date AT TIME ZONE zone` is ambiguous between Postgres's two overloads and resolves
      // to the wrong one (verified against the running postgres:16) — the explicit
      // `timestamp` cast forces "treat as local wall-clock in `zone`", never the reverse.
      values.push(query.from)
      clauses.push(`imported_at >= ($${values.length}::date::timestamp AT TIME ZONE 'Asia/Amman')`)
    }
    if (query.to) {
      values.push(query.to)
      clauses.push(`imported_at < (($${values.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Amman')`)
    }

    let base = {
      text:
        clauses.length > 0
          ? `SELECT * FROM import_batch WHERE ${clauses.join(' AND ')}`
          : 'SELECT * FROM import_batch',
      values,
    }
    base = scopedByLegalEntity(base, ctx)

    const result = await pagedList<ImportBatchRow, ImportBatchListResponse['totals']>(appPool(), {
      select: BATCH_COLUMNS,
      from: `(${base.text}) AS b`,
      values: base.values,
      orderBy: ['imported_at DESC', 'id DESC'],
      aggregates: {
        parsed_rows: 'COALESCE(SUM(row_count), 0)',
        quarantined_punches: 'COALESCE(SUM(quarantined_count), 0)',
        batches_with_warnings: "count(*) FILTER (WHERE jsonb_typeof(warnings) = 'array' AND jsonb_array_length(warnings) > 0)",
        failed_batches: "count(*) FILTER (WHERE status = 'failed')",
        superseded_batches: "count(*) FILTER (WHERE status = 'superseded')",
      },
      mapRow: (raw) => mapBatchRow(raw as ImportBatchDbRow),
      mapTotals: (raw) => ({
        parsed_rows: Number(raw.parsed_rows ?? 0),
        quarantined_punches: Number(raw.quarantined_punches ?? 0),
        batches_with_warnings: Number(raw.batches_with_warnings ?? 0),
        failed_batches: Number(raw.failed_batches ?? 0),
        superseded_batches: Number(raw.superseded_batches ?? 0),
      }),
      page: pageOf(query),
    })

    return {
      rows: await withClassificationSummaries(result.rows),
      total_row_count: result.total_row_count,
      totals: result.totals,
    }
  }

  /** `GET /imports/{id}` (PD-317) — ONE scoped read of the full row (SHOULD 8: `BATCH_COLUMNS`
   *  carries no `where` token, so `scopedByLegalEntity` binds correctly over it directly,
   *  rather than a `SELECT id` gate followed by an unscoped re-read). A foreign or unknown id
   *  answers the identical "does not exist" text, translated to 404 by the controller's
   *  `notFoundOn404`. */
  async function get(id: string, ctx: ScopeContext): Promise<ImportBatchRow> {
    const scopedQuery = scopedByLegalEntity(
      { text: `SELECT ${BATCH_COLUMNS} FROM import_batch WHERE id = $1`, values: [id] },
      ctx,
    )
    const { rows } = await appPool().query<ImportBatchDbRow>(scopedQuery.text, scopedQuery.values)
    const row = rows[0]
    if (!row) throw new Error(`import.service: import_batch ${id} does not exist`)
    const [batch] = await withClassificationSummaries([mapBatchRow(row)])
    if (!batch) throw new Error(`import.service: import_batch ${id} vanished while summarising classification`)
    return batch
  }

  /**
   * `POST /imports/{id}/rerun` (PD-318), in order: (a) one scoped read of the WHOLE row →
   * 404; (a.1) RE-012/PD-565 + classification freshness: refuse with the period's existing
   * 409 error if the batch's OWN existing attendance footprint lands in a frozen month.
   * Before any write and before reparse checks, so a whole-batch rerun is refused up front;
   * (b) the reparse SHAPE refusal — no
   * `source_file_key` — 422 on `reparse`, before any write, so a healthy batch a bad request
   * names is never flipped to `'failed'`
   * (PD-341 removed the second refusal PD-321 listed here, `source_kind = 'filo_xls'`: its
   * sole premise was that no `.xls` reader existed, and P3-T23 landed it); (c) if
   * `reparse`, the object read, the parse through the batch's OWN source_kind parser
   * (`parseImportFile`, the dispatch `upload()` shares — with a FILO batch's documented
   * empty row serials replaced by the batch's own device serial, PD-341), the
   * declared-window
   * refusal (`applyDeclaredWindow`, review A finding 1) and the unknown-serial refusal
   * (`findUnknownSerials`, review A finding 2) — ALL before any write, the same two refusals
   * `ingest()` gives a fresh upload; (d) ONE conditional UPDATE mints the job and marks the
   * batch in-flight (`status = 'cleaning'`) IFF its CURRENT status is still rerunnable, read
   * once, atomically — the shape that closes the race two concurrent reruns would otherwise
   * both pass (review A SHOULD 6); (e) the reparse INSERT and the `kept` reset, one
   * transaction; (f) the stations, `nextRunNo` never below 2 (a rerun is never the first
   * pass, even over a fixture-seeded batch with no `cleaning_action` history); (g) the
   * finaliser clears a stale failure text (review A finding 3:
   * `import_batch_failed_has_reason` is one-directional) or the `'failed'`-with-error catch,
   * `upload()`'s own vocabulary. `writeCtx` is the actor of one write only: the
   * `unknown_badge` tickets `resolveBatch()` closes once their punches resolve (PD-504).
   * `clean()`/`pair()`/`attributeAndPay()` write no actor column of their own (matching
   * `upload()`'s identical calls), and `import_batch.imported_by` names the ORIGINAL import,
   * never the rerun.
   */
  async function rerun(
    id: string,
    input: RerunImportInput,
    writeCtx: WriteContext,
    scope: ScopeContext,
  ): Promise<ImportRerunResult> {
    const pool = appPool()

    // (a) the scoped existence read — ONE query, the whole row (SHOULD 8).
    const scopedQuery = scopedByLegalEntity(
      { text: `SELECT ${BATCH_COLUMNS} FROM import_batch WHERE id = $1`, values: [id] },
      scope,
    )
    const { rows: scopedRows } = await pool.query<ImportBatchDbRow>(scopedQuery.text, scopedQuery.values)
    const existingRow = scopedRows[0]
    if (!existingRow) throw new Error(`import.service: import_batch ${id} does not exist`)
    const batch = mapBatchRow(existingRow)

    // (a.1) Refuse the WHOLE rerun before any write if its existing footprint lands in a
    // proposed or closed month. A reparse that discovers a new frozen-month pair is still
    // quarantined with a visible per-record warning by `attributeAndPay` below.
    const { rows: frozenRows } = await pool.query<{
      id: string
      department_id: string
      year_month: string
      status: 'proposed' | 'closed'
      status_priority: number
    }>(
      `SELECT DISTINCT ap.id, ap.department_id, trim(ap.year_month) AS year_month, ap.status,
              CASE ap.status WHEN 'proposed' THEN 0 ELSE 1 END AS status_priority
         FROM punch_pair pp
         JOIN attendance_record ar
           ON ar.person_id = pp.person_id
          AND ar.employment_contract_id = pp.employment_contract_id
          AND ar.entry_date = pp.entry_date
         JOIN accounting_period ap
           ON ap.department_id = ar.department_id
          AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
          AND ap.status IN ('proposed', 'closed')
        WHERE pp.import_batch_id = $1
        ORDER BY year_month, status_priority
        LIMIT 1`,
      [id],
    )
    const frozenPeriod = frozenRows[0]
    if (frozenPeriod) {
      throw frozenPeriodError({
        id: frozenPeriod.id,
        departmentId: frozenPeriod.department_id,
        yearMonth: frozenPeriod.year_month,
        status: frozenPeriod.status,
      })
    }

    // (b) the reparse SHAPE refusal — before any write. PD-341: the `filo_xls` refusal PD-321
    // listed here is gone — its only premise was that no `.xls` reader existed; P3-T23 landed
    // it, so a FILO batch reparses through its own parser like every other source kind.
    if (input.reparse && !batch.source_file_key) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'لا يوجد ملف مخزَّن لإعادة تحليله',
        messageEn: `import_batch ${id} carries no source_file_key — reparse has nothing to re-read (source_kind=${batch.source_kind})`,
        details: {
          fields: [
            {
              path: 'reparse',
              code: 'no_source_file',
              message_en: 'this batch has no stored file to reparse',
              message_ar: 'لا يوجد ملف مخزَّن لإعادة تحليله',
            },
          ],
        },
      })
    }
    // (c) if reparse: the object read, the parse, the window and the serial refusal — ALL
    // before any write.
    let reparsePlan: {
      accepted: PunchRow[]
      warnings: ImportWarning[]
      physicalRows: number
      rowCount: number
    } | null = null
    if (input.reparse) {
      const stored = await objects.get(batch.source_file_key as string)
      const pinnedTemplateVersion = batch.template_version_id
        ? await readTemplateVersion(pool, batch.template_version_id, batch.legal_entity_id)
        : undefined
      if (batch.template_version_id && !pinnedTemplateVersion) {
        throw importTemplateVersionNotFound(batch.template_version_id)
      }
      const pinnedDevice = pinnedTemplateVersion && batch.device_id
        ? await getDeviceById(pool, batch.device_id, batch.legal_entity_id)
        : null
      // PD-318: the batch's OWN source_kind parser, through the ONE dispatch `upload()`
      // shares. A FILO structural refusal arrives as `batch_error` exactly like a malformed
      // BioTime/CSV file's, and the 422 `parse_failed` envelope below answers it before any
      // batch/punch write (PD-341).
      const parsed = parseImportFile(
        batch.source_kind,
        stored.bytes,
        pinnedTemplateVersion ?? undefined,
        batch.source_file_name ?? undefined,
        pinnedDevice?.serial ?? null,
      )
      if (parsed.batch_error) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'تعذّر تحليل الملف المخزَّن',
          messageEn: `import_batch ${id} reparse: ${parsed.batch_error}`,
          details: {
            fields: [
              {
                path: 'reparse',
                code: 'parse_failed',
                message_en: parsed.batch_error,
                message_ar: 'تعذّر تحليل الملف المخزَّن',
              },
            ],
          },
        })
      }

      // PD-341: the FILO sheet carries no serial in any of its ten columns, so the parser
      // returns every row with the documented EMPTY `device_serial` — here it becomes the
      // BATCH's own device's serial, BEFORE the window and unknown-serial validation and
      // before the insertion below (the same substitution `ingest()`'s `effectiveSerialOf`
      // gives a fresh upload). CSV/BioTime rows keep the serial their own file declared, so
      // their unknown-serial refusal below is byte-for-byte the old behaviour.
      let sourceRows = parsed.result.rows
      if (batch.source_kind === 'filo_xls') {
        // `import_batch_filo_names_a_device` (0300) makes `device_id` non-null on a FILO
        // batch; the entity-scoped read turns a foreign or vanished device into a loud
        // invariant break rather than a serial synthesised from nothing.
        const device = batch.device_id
          ? await getDeviceById(pool, batch.device_id, batch.legal_entity_id)
          : null
        if (!device) {
          throw new Error(
            `import.service: filo_xls import_batch ${id} carries no resolvable device — ` +
              'import_batch_filo_names_a_device (0300) makes this an invariant break, and ' +
              'the FILO sheet itself declares no serial to fall back to',
          )
        }
        sourceRows = parsed.result.rows.map((row) => ({ ...row, device_serial: device.serial }))
      }

      // review A finding 1: the SAME declared-window refusal `ingest()` gives a fresh
      // upload — the fresh parse's OWN declared window (its header row, re-read), never the
      // batch's stored `window_start`/`window_end` (the same fact, but this is the direct one).
      const { accepted, rejectionWarnings } = applyDeclaredWindow(sourceRows, parsed.result.declared_window)

      // review A finding 2: the SAME unknown-serial refusal `ingest()` gives a fresh upload
      // — over the ACCEPTED rows' serials, `ingest()`'s own order (window first, then serials).
      const distinctSerials = [...new Set(accepted.map((row) => row.device_serial))]
      const unknown = await findUnknownSerials(pool, distinctSerials)
      if (unknown.length > 0) {
        const messageEn = `unknown device serial(s), never seen on any registered device: ${unknown.join(', ')}`
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'رقم تسلسلي غير معروف — لا يحمله أي جهاز مسجّل',
          messageEn: `import_batch ${id} reparse refused: ${messageEn}`,
          details: {
            fields: [
              {
                path: 'reparse',
                code: 'unknown_device_serial',
                message_en: messageEn,
                message_ar: 'رقم تسلسلي غير معروف — لا يحمله أي جهاز مسجّل',
              },
            ],
          },
        })
      }

      reparsePlan = {
        accepted,
        warnings: [...parsed.result.warnings, ...rejectionWarnings],
        physicalRows: parsed.physical_rows,
        rowCount: computeRowCount(sourceRows),
      }
    }

    // (d) mint the job and mark the batch in-flight — ONE conditional UPDATE, the status
    // read once, atomically: two concurrent reruns can never both pass this gate.
    const jobId = ulid()
    const { rows: claimedRows } = await pool.query<ImportBatchDbRow>(
      `UPDATE import_batch SET job_id = $2, status = 'cleaning'
        WHERE id = $1 AND status = ANY($3::text[])
      RETURNING ${BATCH_COLUMNS}`,
      [id, jobId, [...RERUNNABLE_STATUSES]],
    )
    if (claimedRows.length === 0) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ImportBatchNotRerunnable,
        status: 409,
        messageAr: 'لا يمكن إعادة تشغيل هذه الدفعة في حالتها الحالية',
        messageEn: `import_batch ${id} cannot be rerun while status = '${batch.status}' (superseded, or not yet terminal)`,
        details: { status: batch.status },
      })
    }

    try {
      // (e) the reparse INSERT and the `kept` reset, one transaction.
      await inTransaction(async (tx) => {
        // PD-318 step 0: never a second batch row — the natural key makes the re-insert a
        // no-op over every row already there (`bulkInsertPunches`, `ingest()`'s own statement).
        if (reparsePlan) {
          const rowsForInsert = reparsePlan.accepted.map((row) => ({
            row,
            deviceSerial: row.device_serial,
            punchedAt: toAmmanInstant(row.punched_at_local),
          }))
          const { insertedCount } = await bulkInsertPunches(tx, id, batch.legal_entity_id, rowsForInsert)

          // `row_count`/`warnings` are the fresh parse's; `inserted_count` GROWS by the new
          // keys alone (PD-318) — never overwritten, since the earlier parse's rows are
          // still the ones already sitting in `punch_event`.
          await tx.query(
            `UPDATE import_batch
                SET row_count = $2, physical_rows = $3, warnings = $4::jsonb,
                    inserted_count = inserted_count + $5
              WHERE id = $1`,
            [id, reparsePlan.rowCount, reparsePlan.physicalRows, JSON.stringify(reparsePlan.warnings), insertedCount],
          )
        }

        // PD-318 step 1: reset every punch of the batch back to `kept`, EXCEPT one claimed
        // by a pair whose `pairing_method` is not this pipeline's own (`state_machine` or,
        // since P3-T25, `roster_window`) — `pairing.service.ts`'s own
        // `alreadyPairedPunchIds` shape, copied (CONVENTIONS §1: a private helper in a
        // sibling file is never imported across it). `legal_entity_id` bound alongside
        // `import_batch_id` (review A: `attributeAndPay` binds it, this UPDATE did not).
        await tx.query(
          `UPDATE punch_event SET cleaning_state = 'kept'
            WHERE import_batch_id = $1 AND legal_entity_id = $2
              AND id NOT IN (
                SELECT in_event_id FROM punch_pair
                 WHERE import_batch_id = $1 AND in_event_id IS NOT NULL
                   AND pairing_method NOT IN ('state_machine', 'roster_window')
                UNION
                SELECT out_event_id FROM punch_pair
                 WHERE import_batch_id = $1 AND out_event_id IS NOT NULL
                   AND pairing_method NOT IN ('state_machine', 'roster_window')
              )`,
          [id, batch.legal_entity_id],
        )
      })

      // (f) the stations. `nextRunNo` never below 2 — a rerun is never the first pass, even
      // over a fixture-seeded batch whose `cleaning_action` history is empty.
      const { rows: runNoRows } = await pool.query<{ next_run_no: string }>(
        `SELECT (coalesce(max(run_no), 0) + 1)::text AS next_run_no
           FROM cleaning_action WHERE import_batch_id = $1`,
        [id],
      )
      const nextRunNo = Math.max(Number(runNoRows[0]?.next_run_no ?? '1'), 2)

      await createCleaningEngine().clean(id, nextRunNo)
      // Step 3: resolution over the kept stream, PD-284's order.
      await resolveBatch(id, batch.legal_entity_id, batch.site_id, writeCtx)
      // Step 4: idempotent by PD-168 — a second call reconciles onto the same rows.
      await createPairingService().pair(id, PIPELINE_PAIRING_RULE, undefined, nextRunNo)
      // Step 5: attribution and payable, `upload()`'s own loop.
      const paidRecordIds = await attributeAndPay(id, batch.legal_entity_id)
      await enqueueClassificationAfterImport(paidRecordIds, {
        sourceKind: 'import_rerun',
        sourceRef: id,
        actorId: writeCtx.actorId,
        legalEntityId: batch.legal_entity_id,
      })
      // PD-546: the finished months these records fall in get the §2.13 detector, off-request.
      scheduleRosterMismatchDetectionAfterImport(paidRecordIds, batch.legal_entity_id)
    } catch (error) {
      // A halt with its own HTTP answer must stay that answer (`upload()`'s identical rule).
      if (error instanceof DomainError) throw error
      const message = error instanceof Error ? error.message : String(error)
      const failed = await inTransaction(async (tx) => {
        const result = await tx.query<ImportBatchDbRow>(
          `UPDATE import_batch SET status = 'failed', error = $2 WHERE id = $1 RETURNING ${BATCH_COLUMNS}`,
          [id, message],
        )
        const row = result.rows[0]
        if (!row) {
          throw new Error(`import.service: import_batch ${id} vanished while recording a rerun failure`, {
            cause: error,
          })
        }
        return row
      })
      return { batch: mapBatchRow(failed), job_id: jobId, reparsed: input.reparse }
    }

    // (g) `upload()`'s own vocabulary: `completed`/`completed_with_warnings` off the CURRENT
    // warnings (the fresh parse's, if this rerun reparsed; unchanged otherwise) — and a
    // completing rerun CLEARS a stale failure text (review A finding 3:
    // `import_batch_failed_has_reason` is one-directional, so a `'failed'` batch that
    // completes must have `error` cleared explicitly, never left to linger).
    const rerunRow = await readBatchRowById(pool, id)
    if (!rerunRow) throw new Error(`import.service: import_batch ${id} vanished after the rerun finished`)
    const status: ImportBatchRow['status'] = rerunRow.warnings.length > 0 ? 'completed_with_warnings' : 'completed'
    const { rows: finalRows } = await pool.query<ImportBatchDbRow>(
      `UPDATE import_batch SET status = $2, error = NULL WHERE id = $1 RETURNING ${BATCH_COLUMNS}`,
      [id, status],
    )
    const finalRow = finalRows[0]
    if (!finalRow) throw new Error(`import.service: import_batch ${id} vanished while finalising the rerun`)
    return { batch: mapBatchRow(finalRow), job_id: jobId, reparsed: input.reparse }
  }

  return { ingest, upload, cleaningReport, list, get, rerun }
}

/** The identifier fields `reprocessBadge` reads — `kernel/identity`'s `IdentifierCoverage`,
 *  restated so this file names no kernel-private type. */
export type BadgeIdentifierCoverage = {
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
  valid_from: string
  valid_to: string | null
}

/** The batch statuses a badge reprocess runs over. Narrower than `RERUNNABLE_STATUSES`: a
 *  `failed` batch never finished its first pass, and only T-5's whole-batch re-run may
 *  finish it — a one-badge pass over it would claim a completeness the batch does not have. */
const BADGE_REPROCESSABLE_STATUSES: readonly ImportBatchRow['status'][] = ['completed', 'completed_with_warnings']

/**
 * A new badge identifier's consequence (`kernel/identity`'s `badgeMappedHooks`, registered by
 * `AttendanceImportModule`): the punches it now covers are re-resolved at once, so the person
 * who mapped the badge (`hr`, `data_entry` — neither holds `attendance.import.run`) is never
 * sent to T-5 to re-run a whole batch.
 *
 * WHICH PUNCHES. Every `quarantined`/`foreign_candidate` punch whose `raw_badge` is the
 * identifier's value, initially selected by its device or site scope and then limited to the
 * effective reader set (device only for an exception; every registered reader for a site
 * mapping), within a day of its validity. The day of slack is the night shift: a punch's entry
 * date can be the day before its local date (BR-5), and the resolver decides validity on the
 * entry date, so an over-selected punch simply resolves as it would on a re-run.
 *
 * WHAT RUNS, per batch holding one: PD-318's stations 3–5 (`resolveBatch` → `pair` →
 * `attributeAndPay`) narrowed to that badge's stream and the devices covered by its mapping.
 * Site scope includes every registered reader at that site, preserving cross-reader pairing;
 * device scope includes only the named reader. Station B
 * (`clean()`) is skipped: it never reads `person_id` (PD-167), so its verdicts on the stream
 * cannot change. Pairs the stream already holds — formed while its punches were quarantined,
 * with no person — take the person through `pair()`'s `ON CONFLICT (in_event_id) DO UPDATE`,
 * and then an attendance record. PD-172 applies exactly as it does to the whole-batch re-run:
 * a pair a now roster-aware machine would no longer form is not retired.
 *
 * THE BATCH IS CLAIMED for the pass as `rerun()` claims it (`status = 'cleaning'`, set under
 * the row's lock), so a re-run or another reprocess can never interleave with
 * it, and its previous status is put back after. A batch that is busy, `failed` or
 * `superseded` is not touched and is named in `batches_pending` — T-5's re-run still covers
 * it. A pass that fails part-way marks the batch `failed` with the error, as `rerun()` does,
 * because its stream is then half-processed and only a whole-batch re-run is sound.
 */
export async function reprocessBadge(
  identifier: BadgeIdentifierCoverage,
  actor: WriteContext,
): Promise<BadgeReprocessOutcome> {
  const pool = appPool()
  const { rows: candidates } = await pool.query<{ id: string; import_batch_id: string }>(
    `SELECT pe.id, pe.import_batch_id
       FROM punch_event pe
       LEFT JOIN device d ON d.serial = pe.device_serial
      WHERE pe.raw_badge = $1
        AND (pe.device_serial = $2 OR d.site_id = $3)
        AND pe.resolution_status IN ('quarantined', 'foreign_candidate')
        AND pe.import_batch_id IS NOT NULL
        AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date >= $4::date - 1
        AND ($5::date IS NULL OR (pe.punched_at AT TIME ZONE 'Asia/Amman')::date <= $5::date)`,
    [identifier.value, identifier.scope_device_serial, identifier.scope_site_id, identifier.valid_from, identifier.valid_to],
  )
  const outcome: BadgeReprocessOutcome = { punches_resolved: 0, batches_reprocessed: [], batches_pending: [] }
  if (candidates.length === 0) return outcome

  const coveredSerials = identifier.scope_device_serial !== null
    ? [identifier.scope_device_serial]
    : (await pool.query<{ serial: string }>(
        'SELECT serial FROM device WHERE site_id = $1 ORDER BY serial',
        [identifier.scope_site_id],
      )).rows.map((row) => row.serial)
  const scope: BatchStreamScope = {
    rawBadges: new Set([identifier.value]),
    deviceSerials: new Set(coveredSerials),
  }
  const batchIds = [...new Set(candidates.map((row) => row.import_batch_id))].sort()
  for (const batchId of batchIds) {
    const claimed = await inTransaction(async (tx) => {
      const { rows } = await tx.query<{ status: ImportBatchRow['status']; legal_entity_id: string; site_id: string | null }>(
        'SELECT status, legal_entity_id, site_id FROM import_batch WHERE id = $1 FOR UPDATE',
        [batchId],
      )
      const batch = rows[0]
      if (!batch || !BADGE_REPROCESSABLE_STATUSES.includes(batch.status)) return null
      await tx.query(`UPDATE import_batch SET status = 'cleaning' WHERE id = $1`, [batchId])
      return batch
    })
    if (!claimed) {
      outcome.batches_pending.push(batchId)
      continue
    }

    try {
      await resolveBatch(batchId, claimed.legal_entity_id, claimed.site_id, actor, scope)
      // Badge reprocessing skips cleaning, so append its pairing evidence to the
      // current run; the latest-run report must retain that run's cleaning actions.
      const { rows: runNoRows } = await pool.query<{ run_no: string }>(
        `SELECT coalesce(max(run_no), 1)::text AS run_no
           FROM cleaning_action WHERE import_batch_id = $1`,
        [batchId],
      )
      const runNo = Number(runNoRows[0]?.run_no ?? '1')
      await createPairingService().pair(batchId, PIPELINE_PAIRING_RULE, scope, runNo)
      const paidRecordIds = await attributeAndPay(batchId, claimed.legal_entity_id, scope)
      await enqueueClassificationAfterImport(paidRecordIds, {
        sourceKind: 'badge_reprocess',
        sourceRef: batchId,
        actorId: actor.actorId,
        legalEntityId: claimed.legal_entity_id,
      })
      // PD-546: the finished months these records fall in get the §2.13 detector, off-request.
      scheduleRosterMismatchDetectionAfterImport(paidRecordIds, claimed.legal_entity_id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await pool.query(`UPDATE import_batch SET status = 'failed', error = $2 WHERE id = $1`, [
        batchId,
        `badge ${identifier.value} reprocess failed — re-run the batch: ${message}`,
      ])
      // eslint-disable-next-line no-console
      console.error(error)
      outcome.batches_pending.push(batchId)
      continue
    }
    await pool.query(
      `UPDATE import_batch
          SET status = CASE
            WHEN $2::text = 'completed' AND jsonb_array_length(warnings) > 0
              THEN 'completed_with_warnings'
            ELSE $2::text
          END
        WHERE id = $1`,
      [batchId, claimed.status],
    )
    outcome.batches_reprocessed.push(batchId)
  }

  const { rows: resolvedRows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM punch_event WHERE id = ANY($1::text[]) AND resolution_status = 'resolved'`,
    [candidates.map((row) => row.id)],
  )
  outcome.punches_resolved = resolvedRows[0]?.n ?? 0
  return outcome
}

/** `PunchSourceRunner`'s own body, for `ingestion.factories.ts` — a fresh service per call so
 *  a half-configured module can never hold one across requests. */
export function createIngestRunner(): PunchSourceRunner {
  const service = createImportService()
  return { ingest: (rows, ctx) => service.ingest(rows, ctx) }
}
