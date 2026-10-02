import { z } from 'zod'
import { dateString, id, periodString, reasonText, timeString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import type { SecondsObject } from '../common.js'
import { importSourceKind, importStatus, instantString } from './enums.js'
import type {
  CleaningActionKind,
  CleaningRule,
  CleaningState,
  ImportSourceKind,
  ImportStatus,
  PairConfidence,
  PairingMethod,
  PunchState,
  ResolutionReason,
  ResolutionStatus,
  SegmentOrigin,
  SourceFlag,
} from './enums.js'

/**
 * Ingestion — stations A and B (spec §1.1, §2.2–§2.6; migration 0300).
 *
 * A file or a pull arrives, its punches are stored raw, the cleaning engine moves them
 * without deleting any of them, and the pairs it produces carry an EXACT duration in
 * seconds. Nothing in this file rounds; rounding is station D and lives in the payable
 * layer (0301), because the raw record is potential court evidence (FR-ATT-14, AD-3).
 *
 * THE THING THIS MODULE EXISTS TO PREVENT IS SILENT CLEANING. C1 counted 48 same-state
 * adjacencies inside the 3-minute window and 13 one-minute noise pairs in one month — of
 * those 48, three are byte-identical rows the natural key refuses outright, so 45 are
 * collapsible (PD-128) — and C6 is the same in-with-no-out credited 12 h on day 1 and 0 h
 * on day 30, not because two rules disagreed but because two people did, and nothing wrote
 * down which. So the cleaning report is not a summary beside the work:
 * `CleaningActionRow` is one row per thing the engine did, naming the rule and THE
 * PARAMETER VALUE IT USED, and `CleaningSummary` is only the count of those rows. A
 * number in the summary that no action row accounts for is a bug, and the totals here are
 * shaped so that a test can say so (INV-9).
 *
 * Durations are integer seconds (CONVENTIONS §3, INV-5). Row types name the DDL column
 * (`duration_seconds: number`), the way `BreakdownEntry.required_seconds` does; aggregates
 * cross the wire as `{ seconds }` (`SecondsObject`), the way `RequiredHoursResponse.required`
 * does. No JS number ever carries money here, because nothing here carries money at all.
 *
 * There is no delete anywhere in this file and no update of a punch's device fields. A
 * batch is reversed by a compensating batch (`superseded_by_batch_id`), a punch is moved
 * by `cleaning_state`, and INV-10 is a grant in 0300 rather than a promise here.
 */

/* ───────────────────────────────────────────────────────────────── import batch */

/**
 * The three source kinds a human can POST a FILE for, as a subset of `IMPORT_SOURCE_KINDS`
 * with `satisfies` — the same technique `PHASE_3_QUEUE_KINDS` uses in `enums.ts`, and for
 * the same reason: the vocabulary stays in one place.
 *
 * What `satisfies readonly ImportSourceKind[]` buys, exactly: a value written here that is
 * NOT a source kind, or one renamed or removed in `enums.ts`, is a compile error. A value
 * ADDED there is NOT — `satisfies` checks membership, never exhaustiveness — so a sixth
 * source kind will compile as unuploadable and silently 422. `RESOLUTION_KINDS_BY_QUEUE_KIND`
 * is the one place in `enums.ts` with the other guarantee (`satisfies Record<K, …>`), and
 * that is what it would take here too.
 *
 * `biotime_pull` is excluded because there is no file to upload — it is created by
 * `POST /devices/{id}/pull`. `manual` is excluded because a manual entry is created by
 * `POST /attendance/manual` (PD-12); its batch, if it has one, is opened by the server.
 */
export const UPLOADABLE_SOURCE_KINDS = [
  'biotime_export',
  'filo_xls',
  'csv_upload',
] as const satisfies readonly ImportSourceKind[]

/**
 * `POST /imports`, the multipart body — MINUS THE FILE.
 *
 * The file is a multipart part, not a JSON field: it never reaches Zod, and this schema
 * validates the text parts that travel beside it. The API must therefore check the file's
 * presence itself (422 without one) — a schema that parses cannot be read as "the request
 * was complete", which is the mistake `POST /overtime-authorizations` documents in §4 for
 * its own required document.
 *
 * `.optional()` rather than `.nullable().default(null)` throughout: a multipart form has
 * no way to say null, only to omit the field, and a schema that demands the word "null"
 * from an HTML form is a schema the form cannot satisfy.
 */
export const createImportSchema = z
  .strictObject({
    source_kind: z.enum(UPLOADABLE_SOURCE_KINDS),
    /**
     * The device the file came off. NOT optional in practice for the two device formats —
     * see the refinement below. The BioTime export carries the serial in every punch row
     * and the FILO sheet carries no device identity AT ALL (its ten columns are badge,
     * name, department, date, weekday, first-in, last-out, total), so for FILO this is the
     * only thing that can supply `punch_event.device_serial`, which is NOT NULL and is
     * part of the natural key.
     */
    device_id: id.optional(),
    /**
     * The site, for the ONE format that may name it directly. 0300's comment on
     * `import_batch.site_id`: "Nullable only because a csv_upload may name the site
     * directly on the request." For BioTime and FILO the site comes from
     * `device.site_id` and an unknown serial FAILS the batch — 1,560 punches imported
     * into no site is worse than a failed upload (analysis §7.1, FR-ATT-1).
     *
     * Which is why the refinement below REFUSES this field on those two: accepted there,
     * it would be a request field that quietly overrules `device.site_id`, and 1,560
     * punches imported into the WRONG site is the same failure as the one above with the
     * loud part taken out.
     */
    site_id: id.optional(),
  })
  .superRefine((request, ctx) => {
    const needsDevice =
      request.source_kind === 'biotime_export' || request.source_kind === 'filo_xls'
    if (needsDevice && request.device_id === undefined) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a device is required: the export carries no site identity and the FILO sheet carries no device serial either',
        path: ['device_id'],
      })
    }
    if (needsDevice && request.site_id !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message:
          'the site of a device import comes from device.site_id, never from the request; only a csv_upload may name it',
        path: ['site_id'],
      })
    }
    if (!needsDevice && request.device_id === undefined && request.site_id === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a csv_upload must name either the device it came off or the site it belongs to',
        path: ['site_id'],
      })
    }
  })
export type CreateImportInput = z.infer<typeof createImportSchema>

/**
 * `GET /imports?site=&status=`. The leading filters are the ones the DDL indexes —
 * `(site_id, status, imported_at DESC)` and `(device_id, imported_at DESC)`; `source_kind`
 * and the date bounds are unindexed and narrow within those, and `page` is the pagination
 * convention phase 1 settled on (`unresolvedBadgeListQuerySchema`).
 *
 * `strictObject`, like `queueQuerySchema` and phase 1's `unresolvedBadgeListQuerySchema`:
 * an unknown filter must 422 rather than be dropped. A list that silently ignores
 * `?period=2026-08` answers a different question under the heading of the one asked, and
 * on THIS list the answer is a count of batches somebody is about to reverse.
 */
export const listImportsQuerySchema = z.strictObject({
  site: id.optional(),
  device: id.optional(),
  status: importStatus.optional(),
  source_kind: importSourceKind.optional(),
  /** On `imported_at`, not on the declared window — "what did we load last Tuesday". */
  from: dateString.optional(),
  to: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type ListImportsQuery = z.infer<typeof listImportsQuerySchema>

/**
 * `POST /imports/{id}/rerun`.
 *
 * A rerun re-runs resolution, cleaning and pairing over the batch's EXISTING punches. It
 * cannot be done by uploading the file again: `checksum` is UNIQUE, so the same bytes can
 * never open a second batch, which is exactly §5.3.7's idempotency working as designed.
 *
 * `reparse` re-reads the stored file from the object store instead — which is what AD-3
 * retains it FOR — and re-inserts; the natural key
 * `(device_serial, raw_badge, punched_at, punch_state)` makes every row that already
 * exists a no-op, so a reparse after a parser fix adds only the punches the old parser
 * dropped. It is off by default because it is the more expensive of the two.
 *
 * `reason` is mandatory: a rerun rewrites `cleaning_state` AND the four resolution columns
 * on evidence rows — five of the six things 0300's column grant allows anyone to change
 * about a punch (`GRANT UPDATE (cleaning_state, person_id, resolution_status,
 * resolution_reason, foreign_evidence, entry_date_provisional)`), and the sixth,
 * `entry_date_provisional`, moves with them whenever the resolver re-runs. Every other
 * column is refused by the database, which is what PD-107 buys.
 */
export const rerunImportSchema = z.strictObject({
  reason: reasonText,
  reparse: z.boolean().default(false),
})
export type RerunImportInput = z.infer<typeof rerunImportSchema>

/**
 * Every column of `import_batch` — 0300's, plus `physical_rows`, which
 * `0307_import_batch_physical_rows.sql` landed on 6 Sep 2026 in the orchestrator's own commit
 * before wave 1A (migrations are never a lane's). This comment used to say the field «is not
 * a column yet» and that «until then a repository fills it from the parser's own tally»; both
 * halves are now false. The parser still supplies the number — through `IngestContext.
 * physicalRows`, since a `PunchRow` is deliberately ignorant of the file it came from — but the
 * importer WRITES it, and the cleaning job READS it back rather than recomputing it. It sits
 * here rather than in a second type because a console that has to fetch two shapes to state one
 * file's size is a console that will end up stating only one of them.
 */
export type ImportBatchRow = {
  id: string
  legal_entity_id: string
  source_kind: ImportSourceKind
  /** The immutable template version used to parse this batch; NULL for legacy direct imports. */
  template_version_id: string | null
  /**
   * `stored_object.key` — the object store's PRIMARY KEY (0008:44), and NOT `object_key`,
   * which is `person_document`'s column (0104:70) and does not exist on `stored_object` at
   * all. The FK in 0300 references `stored_object(key)`; a loader that writes the other
   * name gets a column error, and a reader who believes this comment goes looking for it.
   * Null for a pull, which has no file of its own.
   */
  source_file_key: string | null
  source_file_name: string | null
  device_id: string | null
  site_id: string | null
  imported_by: string | null
  imported_at: string
  /** A human label for the batch, derived from the stored source name or import date. */
  label?: string
  /**
   * The window the file DECLARES (BioTime writes it in row 2), never the span of the rows
   * it happens to contain. A row outside the declared window is an L5 validation error,
   * and the two cannot be compared once the declared one is inferred from the rows.
   * Both bounds are INCLUSIVE — see `PunchSourceWindow`.
   */
  window_start: string | null
  window_end: string | null
  /**
   * Rows the parser READ — `CleaningSummary.parsed_rows`, 1,560 on the July corpus, and the
   * number the identity at `CleaningSummary` is written on. It is neither the punches that
   * landed (`inserted_count`) nor the lines in the file (`physical_rows`).
   */
  row_count: number
  /**
   * PD-130's third count: LINES IN THE FILE, 1,708 on the July corpus. `gate.md:31`'s «a
   * batch summary counts every row of the file, hidden and filtered rows included» is
   * asking for THIS number, while `row_count` is what keeps `CleaningSummary`'s identity
   * closed — naming them apart is what lets both be true of one batch at once. The gap is
   * 1 title + 1 window line + 37 section headers + 37 column-header rows + 72 blanks.
   *
   * NEVER CONFLATE THAT GAP WITH THE UNPAIRED COUNT. 1,708 − 1,560 = 148, and 148 is ALSO
   * `TRANSACTION_JULY.expected.unpaired_naive` — a different fact about a different thing.
   * An author who lands on `rows_rejected === 148` has found a number that looks
   * corroborated by two sources and is corroborated by neither.
   */
  physical_rows: number
  /**
   * New natural keys actually written (0300:64) — `CleaningSummary.punch_events_inserted`.
   * For an overlapping re-pull this is far below `row_count`, which is the whole reason the
   * DDL stopped keeping it inside `cleaning_report` JSONB where nothing could query it.
   */
  inserted_count: number
  quarantined_count: number
  status: ImportStatus
  /**
   * sha256 of the bytes, and NULLABLE. The UNIQUE is per legal entity and partial on
   * `checksum IS NOT NULL` (0300:110-112), which is the whole of §5.3.7's idempotency; the
   * null case is `biotime_pull`, which has no file to hash — and two quiet pulls returning
   * identical bytes must record «0 new punches», not crash on a constraint.
   * `import_batch_file_has_checksum` is what stops «nullable» becoming «optional» for an
   * upload, and it is the database saying so rather than this type.
   */
  checksum: string | null
  /**
   * `{}` until the cleaning job writes it, which is why every field is optional here. A
   * console that renders a missing count as `0` has told the operator that nothing was
   * collapsed when the truth is that nothing has run yet — INV-7's blank-vs-zero
   * distinction, arriving one layer above the grid.
   */
  cleaning_report: Partial<CleaningSummary>
  warnings: readonly ImportWarning[]
  /** Non-null whenever `status = 'failed'` — 0300 has a CHECK, so this is never a guess. */
  error: string | null
  job_id: string | null
  superseded_by_batch_id: string | null
  /** Included by the T-5 batch list/detail reads; absent from the original write snapshot. */
  classification?: ImportBatchClassificationSummary
}

/** Per-batch queue state derived from the requests that include this batch as an origin. */
export type ImportBatchClassificationSummary = {
  status: 'none' | 'pending' | 'running' | 'complete' | 'failed'
  counts: { pending: number; running: number; complete: number; failed: number }
  first_error: string | null
}

/**
 * One L8 tolerance the parser exercised: a mangled Latin name (`ibahemalqwsme`), a stray
 * diacritic, an NBSP, a text date it recovered. §2.2 is explicit that none of these is a
 * reason to drop a punch — they are recorded and the punch is imported — so a warning has
 * to name the row it came from or nobody can go and look at it.
 */
export type ImportWarning = {
  code: string
  message_ar: string
  message_en: string
  /** 1-based, as the spreadsheet numbers it, so an operator can open the file and look. */
  source_row_no: number | null
  detail: Record<string, unknown>
}

/**
 * What `POST /imports` answers with, and the reason it is a discriminated union.
 *
 * A duplicate is a 200 carrying the EXISTING batch (§4, §5.3.7) — not a 409, because
 * re-uploading the same file is the normal behaviour of a person who is not sure the first
 * upload worked, and not a fresh batch, because `checksum` is UNIQUE and the database will
 * refuse one. A caller that cannot tell the two apart will show "imported" twice and let
 * an operator believe two months of punches landed.
 *
 * `job_id` is null on a duplicate whose original job has already finished; the client polls
 * `GET /imports/{id}` rather than SSE in that case.
 */
export type ImportResult =
  | { result: 'accepted'; batch: ImportBatchRow; job_id: string }
  | { result: 'duplicate'; batch: ImportBatchRow; job_id: string | null }

/** `POST /imports/{id}/rerun` — the same batch, a new job over its existing punches. */
export type ImportRerunResult = {
  batch: ImportBatchRow
  job_id: string
  reparsed: boolean
}

/** `GET /imports`. INV-9: the totals are over the FULL filtered set, not over the page. */
export type ImportBatchListResponse = {
  rows: readonly ImportBatchRow[]
  /** Batches matching the filter. The punch counts below are a different quantity. */
  total_row_count: number
  totals: {
    /** Σ `row_count` — rows parsed across the batches, the number the console headlines. */
    parsed_rows: number
    /** Σ `quarantined_count`. The queue's inflow, and the reason anyone opens this list. */
    quarantined_punches: number
    batches_with_warnings: number
    failed_batches: number
    superseded_batches: number
  }
}

/* ───────────────────────────────────────────────────────────── the parser's row */

/**
 * The window a `PunchSource` is asked for. BOTH BOUNDS ARE INCLUSIVE, which is the one
 * range in this codebase that is not half-open `[from, to)`: BioTime's row 2 declares
 * "From <date> To <date>" inclusively and 0300's `import_batch_window` CHECK allows
 * `window_start = window_end`, which under a half-open reading would be an empty window
 * that the CHECK cheerfully accepts. Written down here because `validitySchema` teaches
 * the opposite convention twenty files away.
 *
 * The scheduled pull asks for `[first of month − 1 day, first of next month + 2 days]`
 * every time (§2.2) so a month-crossing night shift is never missed; the overlap is safe
 * because re-inserting an existing natural key adds nothing.
 */
export type PunchSourceWindow = { from: string; to: string }

/**
 * What a parser produces BEFORE it is a `punch_event` (spec §2.2's `PunchSource`).
 *
 * No id, no batch, no person, no resolution, no cleaning state — every one of those is
 * decided after the parse, by code that knows things the file does not. A parser that
 * could set `person_id` would be a parser that could auto-create a person, and INV-18
 * exists because v1.0's did.
 *
 * `punched_at_local` is a LOCAL WALL CLOCK with no offset, because that is literally what
 * the device wrote: BioTime exports `Date` and `Time` columns and nothing else, and FILO
 * exports `HH:MM` beside a text date. Attaching Asia/Amman is the ingestion layer's job
 * through `platform/time.ts` (CONVENTIONS §3). A parser that guessed a zone would be a
 * parser that guesses wrong once a year and nobody could tell which punches.
 */
export type PunchRow = {
  device_serial: string
  device_name: string | null
  raw_badge: string
  /** `yyyy-MM-ddTHH:mm[:ss]`, NO offset. See above. */
  punched_at_local: string
  /**
   * The device's own word, normalised from `Check In`/`Check Out`. Evidence, not truth:
   * 1,318 of 1,332 consecutive pairs alternate correctly and 14 do not (§2.5), which is
   * why `roster_window` pairing exists at all.
   */
  punch_state: PunchState
  work_code: string | null
  work_code_alias: string | null
  temperature: string | null
  mask: string | null
  data_source: string | null
  /**
   * Everything the row carried that identifies a human but does not identify OUR human:
   * BioTime's section header (`Employee: <name> [<id>] Position: [...] Department: <name>
   * [<id>]`) and FILO's `{department_code, department, name}`. It becomes
   * `punch_event.foreign_evidence` — INV-8's evidence, never a verdict: a badge that
   * resolves to a live person is ALWAYS resolved and raises `department_string_mismatch`,
   * and only a badge that does not resolve becomes a `foreign_candidate`.
   */
  source_evidence: Record<string, unknown>
  /** 1-based row in the sheet, so an L8 warning can point at something a person can open. */
  source_row_no: number | null
}

/**
 * `listPunches(window)`. §2.2 writes the return as `PunchRow[]`; it cannot be, because two
 * things the parser is the only one who knows would have nowhere to go: the window the
 * file DECLARES (row 2 — the thing every row is validated against) and the L8 warnings it
 * recovered from. Returning the bare array means the importer re-opens the file to find
 * them, or invents them.
 */
export type PunchSourceResult = {
  rows: readonly PunchRow[]
  /** From row 2 for a BioTime export; null for FILO and CSV, which declare nothing. */
  declared_window: PunchSourceWindow | null
  warnings: readonly ImportWarning[]
}

/** The port §2.2 names. `BioTimeExportFile`, `BioTimeApi`, `FiloXlsFile`, `CsvUpload`. */
export type PunchSource = {
  readonly kind: ImportSourceKind
  listPunches(window: PunchSourceWindow): Promise<PunchSourceResult>
}

/* ─────────────────────────────────────────────────────────────── the raw punch */

/**
 * Every column of `punch_event` (0300). Append-only and monthly-partitioned; the only
 * columns anything may ever change are the six the migration grants at COLUMN level —
 * the resolution four, `entry_date_provisional` and `cleaning_state`. `punched_at`,
 * `raw_badge`, `device_serial` and `punch_state` are immutable evidence, and the database
 * is what says so rather than a convention (PD-107).
 */
export type PunchEventRow = {
  /**
   * NOT unique on its own, and not sufficient to locate a row. PD-106: the primary key is
   * `(id, punched_at)` because a partitioned table's key must contain the partition key,
   * so a lookup by id alone probes the index of EVERY monthly partition — 25 of them
   * today, and one more every month forever under DD-13's never-drop retention. Carry
   * `punched_at` alongside the id wherever a punch is referenced.
   */
  id: string
  punched_at: string
  /**
   * CONVENTIONS §3's «every scoped table carries the reserved «الشركة» dimension», NOT NULL
   * since 0300:145-146. Reaching the scope through `import_batch.site_id` was the
   * alternative and does not work: that column is nullable, so a punch could have had no
   * reachable scope at all and §4's mandatory scope predicate nothing to bind to. This is a
   * column, so the predicate is available — and therefore owed.
   */
  legal_entity_id: string
  import_batch_id: string
  /**
   * Which row of the source file produced this punch (0300:149-150), «so an L8 parse warning
   * can point at the punch it made rather than at the file». Nullable: a `biotime_pull` has
   * no file and no row numbers. Without it, `ImportWarning.row_no` names a line nobody can
   * join back to a punch, and «recorded, never dropped» is only half a sentence — the half a
   * response shape cannot check.
   */
  source_row_no: number | null
  device_serial: string
  device_name: string | null
  raw_badge: string
  punch_state: PunchState
  /** FR-EMP-15 step 1 — already in the export, unused by the customer, live the day a site switches it on. */
  work_code: string | null
  work_code_alias: string | null
  temperature: string | null
  mask: string | null
  data_source: string | null
  person_id: string | null
  resolution_status: ResolutionStatus
  resolution_reason: ResolutionReason | null
  foreign_evidence: Record<string, unknown> | null
  /**
   * §3.5's provisional entry day, and the date identity validity is checked against —
   * never `punched_at`. A 06:00 out-punch whose badge expired at midnight belongs to the
   * shift that started the evening before and must PAIR, not orphan; a badge reassigned at
   * month start must not take a month-crossing shift with it (both are gate tests, §2.4).
   */
  entry_date_provisional: string | null
  /** §2.5. A punch is never deleted by cleaning; this moves and a `cleaning_action` says why. */
  cleaning_state: CleaningState
  created_at: string
}

export type PunchDayEventRow = PunchEventRow & {
  /** Whether any pair claims this event (superseded included — the unique index still holds it), regardless of that pair's entry date. */
  paired: boolean
}

/**
 * `GET /punches?person=&date=`. BOTH are required, deliberately.
 *
 * `punch_event` holds ~80k rows a month and ~1M a year (PRD §7.4). `person` + `date` is
 * exactly the index 0300 builds — `(person_id, entry_date_provisional) WHERE person_id IS
 * NOT NULL` — and dropping either one turns the one screen that reads this endpoint into
 * a sequential scan of every partition. Punches with no person are the other endpoint's
 * job, below.
 *
 * `date` is the ENTRY day (BR-5), not the punch's own local date: a 31-07 17:44 → 01-08
 * 06:00 shift answers on 31 July, and asking for 1 August must not return half of it. The
 * `paired` marker still follows effective event claims across entry dates, so T-6 cannot
 * offer the calendar-day OUT of an already-paired overnight shift.
 */
export const listPunchesQuerySchema = z.strictObject({
  person: id,
  date: dateString,
  /**
   * Off by default: the collapsed duplicates and the discarded noise are exactly what the
   * cleaning report is for, and a supervisor checking a man's day should not have to know
   * which of six identical 06:01 rows the engine kept. On, they are the evidence trail.
   */
  /** PD-294/PD-316: a URL carries only strings — `gridQuerySchema.exceptions_only`'s
   *  preprocessor (`grid.ts:100-103`), copied verbatim. */
  include_cleaned: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
})
export type ListPunchesQuery = z.infer<typeof listPunchesQuerySchema>

/**
 * ONE contract of the inspected person on the requested date, and whether that
 * contract-day is exempt from device attendance.
 *
 * PD-673 R9 / study §12.0 and §14: «معفى من البصمة» is the answer of the ONE dated,
 * per-contract predicate — `isFixedPayExempt(contract, date)`, the module every exempt-aware
 * path reads (`api/src/operations/attendance/facts/fixed-pay-exempt.ts`) — and the T-6
 * inspector has to be able to SHOW it. §14's own T-6 row is «exempt punches viewable with
 * no queue», and a screen cannot honour that while the day reads back as punches with no
 * attendance and no reason: the supervisor has no way to tell a day the system expected
 * punches on from a day it deliberately expects none.
 *
 * PER CONTRACT, never per person: OD-6 / §12.0 — one person may hold a fixed-pay contract
 * and an attendance-based one at once, so «is this man exempt?» has no single answer. A
 * person-level boolean would either hide the `يوميات` contract that still needs its
 * evidence, or claim an exemption for the monthly one the day does not have.
 *
 * `exempt: false` is a real answer and not an absence — it is precisely what says «this day
 * needs its punches», so the row is emitted for every contract LIVE on the date.
 */
export const contractExemptRowSchema = z.strictObject({
  contract_id: id,
  exempt: z.boolean(),
})
export type ContractExemptRow = z.infer<typeof contractExemptRowSchema>

/**
 * The day read's contract-days, one row per contract of the person that is LIVE on the
 * requested date (the same half-open `[effective_from, effective_to)` window the predicate
 * and the roster use).
 *
 * A Zod schema rather than a bare type because this is the one field a screen parses before
 * rendering: `exempt` drives a sentence the supervisor acts on, and a hand-typed truthy
 * check would render «معفى من البصمة» off a string, a `1`, or a missing key.
 */
export const contractsExemptSchema = z.array(contractExemptRowSchema)
export type ContractsExempt = z.infer<typeof contractsExemptSchema>

/**
 * The person-day view. `pairs` travels with `rows` because the question this endpoint is
 * always asked in support of — "why is this man's day short?" — is answered by which
 * punches DID NOT become a pair, and a client that received punches alone would have to
 * re-run §2.6's state machine to find out, which is the one computation this system must
 * never have two implementations of.
 */
export type PunchListResponse = {
  rows: readonly PunchDayEventRow[]
  total_row_count: number
  totals: {
    kept: number
    collapsed_duplicate: number
    discarded_noise: number
    /** Punches with no pair on either side — the §2.5 orphan count, per day, per person. */
    unpaired: number
    /** Σ of the day's closed pairs, EXACT (FR-ATT-14). Rounding is station D, not here. */
    device_time: SecondsObject
  }
  pairs: readonly PunchPairRow[]
  /**
   * PD-673 R9 — the exempt answer for this person-day, per contract. ADDITIVE: a client that
   * ignores it renders exactly as before, and a client that reads it must never infer it.
   *
   * It rides THIS read, and not `GET /contracts/exempt-conflicts`, because that endpoint is
   * HR's REMEDIATION report — «every contract whose person is flagged exempt while the dated
   * predicate fails» — while this one is what a supervisor is looking at right now, and the
   * two answer different questions. The permission follows `attendance.punch.manage`, the
   * code this route already carries, so no new capability and no new role is introduced.
   */
  contracts_exempt: ContractsExempt
}

/** The two `RESOLUTION_STATUSES` that mean "a person must look", as a checked subset. */
export const HUMAN_RESOLUTION_STATUSES = [
  'quarantined',
  'foreign_candidate',
] as const satisfies readonly ResolutionStatus[]

/**
 * `GET /punches/unresolved?device=&period=`.
 *
 * "Unresolved" here means the two states a HUMAN has to settle, not the `unresolved`
 * literal — a punch sitting in `resolution_status = 'unresolved'` is one the resolver has
 * not reached yet, which is a pipeline fact and not a queue. 0300's partial index says the
 * same thing: it covers `('quarantined', 'foreign_candidate')` and nothing else.
 *
 * `period` is required for partition pruning, and `device` is the `device.id` (what
 * `GET /devices` hands the screen), which the repository translates to `device.serial`
 * because `punch_event` carries the serial and no device FK.
 *
 * `strictObject` for the reason `listImportsQuerySchema` gives: a dropped filter on a
 * QUEUE shows work that is not there and hides work that is.
 */
export const unresolvedPunchesQuerySchema = z.strictObject({
  device: id.optional(),
  /**
   * REPORTED — this filter has no `site_id` column behind it. `punch_event` DOES carry
   * `legal_entity_id` (0300:145-146, NOT NULL), so CONVENTIONS §3's mandatory scope
   * predicate has a column here and is owed rather than excused; what the table has no
   * column for is the SITE. So `?site=` can only be answered by joining
   * `import_batch.site_id`, which is NULLABLE. A csv_upload that named a device instead of
   * a site therefore produces punches that a site-filtered queue cannot see at all — an
   * unresolved punch that no filter reaches is the aging signal below silently reading
   * zero. The repository must decide whether a NULL-site batch is excluded or an error,
   * and say which; do not let it default.
   */
  site: id.optional(),
  period: periodString,
  status: z.enum(HUMAN_RESOLUTION_STATUSES).optional(),
  ...pageQuerySchema.shape,
})
export type UnresolvedPunchesQuery = z.infer<typeof unresolvedPunchesQuerySchema>

/**
 * The bulk-clear surface: §2.3 clears foreign candidates "in bulk per device + period", so
 * the totals have to state the size of what is about to be cleared over the WHOLE filter
 * and not over the page (INV-9). The per-badge rollup deliberately is not here — phase 1
 * already owns it as `unresolved_badge_sighting` / `GET /identity/unresolved-badges`, and
 * a second per-badge count computed from a different predicate is a second answer.
 */
export type UnresolvedPunchListResponse = {
  rows: readonly PunchEventRow[]
  total_row_count: number
  totals: {
    quarantined: number
    foreign_candidate: number
    distinct_badges: number
    distinct_devices: number
    /** The aging signal: how long the oldest of these has been waiting (§1.6, ≤3 days). */
    earliest_punched_at: string | null
    latest_punched_at: string | null
  }
}

/* ────────────────────────────────────────────────────────── the cleaning report */

/**
 * One thing the engine did. §5.3.3 says "every action is itemised in a cleaning report
 * attached to the import batch" and this is that item — the report IS the table, and a
 * test asserts no punch leaves `kept` without one of these.
 */
export type CleaningActionRow = {
  id: string
  import_batch_id: string
  rule: CleaningRule
  action: CleaningActionKind
  /**
   * The parameter VALUE — «3 minutes», «20 hours» — not the rule id, because the rule set
   * it came from may have been superseded by the time somebody reads the report, and the
   * question a reader has is "by what margin", never "under which version".
   */
  parameter_value: string | null
  /** The rule that supplied it, when one did. Null when the PRD default was used. */
  rule_id: string | null
  /**
   * The punches touched. Ids WITHOUT their `punched_at`, which is all 0300 stores — so
   * rendering a report row's punches costs one index probe per partition per id (PD-106).
   * A report over a busy batch is the one screen where that adds up.
   */
  punch_event_ids: readonly string[]
  detail: Record<string, unknown>
  at: string
}

/** `GET /imports/{id}/cleaning-report` — the actions of one rule, with their punches. */
export type CleaningRuleGroup = {
  rule: CleaningRule
  /**
   * Stated once per group because §2.5's table gives each rule exactly one action. Nothing
   * enforces it: 0300 CHECKs `rule` and `action` independently, so a writer CAN store
   * `(orphan, paired)` and this one field would then speak for rows that disagree. The
   * grouper must assert it and refuse to collapse a rule whose actions differ.
   */
  action: CleaningActionKind
  /** The value that was in force. Two distinct values for one rule means two rule sets ran. */
  parameter_values: readonly string[]
  action_count: number
  /** Punches touched by this rule — the number the operator argues with. */
  punch_count: number
  actions: readonly CleaningActionRow[]
}

/**
 * A punch a human has to settle, with everything needed to settle it in one payload.
 *
 * `review_item_id` is resolved through `review_queue_item.subject_ref`: 0300 gives
 * `punch_event` no back-reference to its queue item, so the API joins the other way.
 */
export type QuarantinedPunch = {
  punch: PunchEventRow
  review_item_id: string | null
  /** The linked queue subject; the opaque id remains only in the action link. */
  review_item_subject?: string | null
  /** Phase 1's `unresolved_badge_sighting`, when the badge produced one (screen E-4). */
  sighting_id: string | null
  /**
   * For `ambiguous_badge` the resolver found MANY — naming them is the whole difference
   * between a queue item somebody can clear and one they can only stare at (§2.4).
   */
  candidate_person_ids: readonly string[]
}

/**
 * The counts. Named after what they ARE and not after the July corpus, because the corpus
 * numbers (48 same-state adjacencies of which 45 are collapsible, 13 noise pairs, 148
 * unpaired, 1,318 vs 14) are what these fields should EQUAL in the gate's replay, and a
 * field called `duplicates_48` is a field nobody can assert against next month.
 *
 * QUOTE THOSE FROM `TRANSACTION_JULY.expected`, NEVER FROM THIS COMMENT (PD-131). They sat
 * here as «49, 13, 172» for a phase while `enums.ts:122`, one file away, already said 148 —
 * a doc comment is precisely the artifact that goes stale without failing anything, and
 * this one sits directly above the type `c1` asserts against.
 *
 * The identity the gate checks (INV-9, "aggregates account for the full set"):
 *   `punch_events_inserted = kept + duplicates_collapsed + noise_punches_discarded`
 * and, for the sources where ONE ROW IS ONE PUNCH (`biotime_export`, `biotime_pull`,
 * `csv_upload`):
 *   `parsed_rows = punch_events_inserted + punch_events_already_present + rows_rejected`.
 *
 * THE SECOND IDENTITY DOES NOT HOLD FOR `filo_xls` AND MUST NOT BE ASSERTED THERE. §2.3's
 * sheet is one row per badge-day carrying First Check In AND Last Check Out, so an accepted
 * row synthesises UP TO TWO punch events — 112 in-only, 100 out-only and 1 both-sided in
 * the August corpus is 213 rows and 214 punches. Written down because the gate replays that
 * exact file, and a test that asserts the closed form on it fails on a correct importer.
 * `punch_events_inserted + punch_events_already_present ≥ parsed_rows − rows_rejected` is
 * what holds everywhere; the equality is a per-source assertion.
 *
 * A summary that does not close where it is supposed to close is a summary hiding a punch.
 */
export type CleaningSummary = {
  /**
   * Rows the parser read out of the file. Mirrors `import_batch.row_count`, 1,560 on the
   * July corpus, and the number the second identity above is written on.
   */
  parsed_rows: number
  /**
   * PD-130's third count: LINES IN THE FILE, 1,708 on the July corpus — 1 title + 1 window
   * line + 37 section headers + 37 column-header rows + 72 blanks sitting above the 1,560
   * the parser kept. `gate.md:31` asks for THIS number («every row of the file, hidden and
   * filtered rows included»); `parsed_rows` is what keeps the identity closed. Both are
   * true of one file, which is why they are two fields.
   *
   * NEVER CONFLATE THE GAP WITH THE UNPAIRED COUNT: 1,708 − 1,560 = 148, and 148 is also
   * `TRANSACTION_JULY.expected.unpaired_naive`. Two unrelated facts wearing one number —
   * an author who asserts `rows_rejected === 148` finds it apparently corroborated twice
   * and has proved nothing about either.
   */
  physical_rows: number
  /**
   * Rows that REACHED `ingest()` as a `PunchRow` and were then refused — `l5`'s
   * out-of-declared-window rejection, and nothing else (`l5:373-378`: two rows in, one punch
   * persisted, `rows_rejected` 1).
   *
   * SETTLED 6 SEP 2026, because this comment previously said the opposite («rows no
   * `PunchRow` could be made from at all») and the two readings are incompatible. A source
   * line the PARSER could build no `PunchRow` from is carried as an `ImportWarning` and
   * counted in NEITHER `row_count` NOR `rows_rejected`: `l8:290-305` hands `ingest()` a
   * warning naming row 7 with no `PunchRow` behind it, and `l8:333` still demands
   * `row_count === 2`. An author who closed the identity the obvious way — folding parser
   * failures in here — breaks `l8`; one who kept this comment's old meaning leaves `l5`'s
   * rejections uncounted forever. Both files are green only under the reading above.
   */
  rows_rejected: number
  /** New natural keys. For a re-pull of an overlapping window this is far below `parsed_rows`. */
  punch_events_inserted: number
  /** Already there. The whole point of the natural key, and the number that proves it worked. */
  punch_events_already_present: number
  kept: number
  /** Same-state inside the window (3 min default). The later punch moves; neither is deleted. */
  duplicates_collapsed: number
  /** Sub-minute in/out pairs (5 min default) — BOTH punches move, hence punches not pairs. */
  noise_punches_discarded: number
  noise_pairs_discarded: number
  pairs_created: number
  /** In-with-no-out. Always queued, never dropped, never credited a guess (C6). */
  unpaired_punches_queued: number
  /** Out with no pending in. */
  orphan_outs_queued: number
  /** > 20 h. Paired and flagged; never auto-closed. */
  over_20h_spans_flagged: number
  /** Punch State disagreed with the alternation. Monitored, not corrected (§2.5). */
  punch_state_breaches_monitored: number
  /** FILO's night split rejoined: an out-only row at D to the in-only row at D−1 (§2.3). */
  filo_night_repairs: number
  punches_quarantined: number
  foreign_candidates: number
  department_string_mismatches: number
  parse_warnings: number
}

/**
 * `GET /imports/{id}/cleaning-report`: the actions grouped by rule, the punches a human
 * must settle, and the counts.
 *
 * `total_row_count` counts `rows`, as INV-9 requires and as `quarantined_total_row_count`
 * already does for the second list below — a `total_row_count` that counts a DIFFERENT
 * entity than the list it sits beside is the one thing the detective test for INV-9 cannot
 * see, because it reads exactly this pair. The number a busy month actually needs — eight
 * groups over three thousand actions — is `action_total_row_count`, and it is a separate
 * field for that reason rather than a redefinition of the shared one.
 */
export type CleaningReportResponse = {
  import_batch_id: string
  status: ImportStatus
  rows: readonly CleaningRuleGroup[]
  /** Rule groups in `rows`. Not paged today; INV-9 wants it stated anyway. */
  total_row_count: number
  /** Σ `CleaningRuleGroup.action_count` — the `cleaning_action` rows behind every group. */
  action_total_row_count: number
  totals: CleaningSummary
  quarantined: readonly QuarantinedPunch[]
  quarantined_total_row_count: number
  warnings: readonly ImportWarning[]
}

/* ─────────────────────────────────────────────────────────────────── the pair */

/** Every column of `punch_pair` (0300). Station B: exact seconds, on the entry day. */
export type PunchPairRow = {
  id: string
  legal_entity_id: string
  /**
   * Null for a from-to entry typed by a supervisor (PD-12, PD-108): the pair is the fact
   * and there are no punches behind it. The `punched_at` half travels with the id because
   * the FK is composite — a partitioned table's reference carries its partition key.
   */
  in_event_id: string | null
  in_event_punched_at: string | null
  out_event_id: string | null
  out_event_punched_at: string | null
  /** Denormalised so the grid, phase 4's midnight split and the geographic check never join. */
  in_at: string
  /** Null while the pair is open — an in with no out YET, which is not the same as an orphan. */
  out_at: string | null
  /** BR-5: the day the shift STARTED, in Asia/Amman, across midnight and across month end. */
  entry_date: string
  /**
   * EXACT (FR-ATT-14), and null while the pair is open. Named for the column, as
   * `BreakdownEntry.required_seconds` is; the aggregates above use `{ seconds }`.
   *
   * Unlike `crosses_midnight` below, this is NOT generated — the writer supplies it and
   * `punch_pair_duration_is_exact` REFUSES anything but
   * `EXTRACT(EPOCH FROM (out_at - in_at))::int`. So a service that rounds on the way in is
   * rejected, and a service that omits it on a closed pair is rejected too; neither is
   * quietly filled in.
   */
  duration_seconds: number | null
  /**
   * PD-673 §14: `POST /punches/pairs/{id}/replace` demands `expected_version`
   * (`segment.ts:274`), and the service REFUSES a body whose version is not the row's
   * current one (`conflict-resolution.service.ts:889-898`) — a pair carries a real
   * `version` column that a replace bumps.
   *
   * It is here because a screen cannot invent a concurrency token: without it, T-6's
   * «استبدال الزوج» would have to send a constant, which is last-writer-wins on
   * money-bearing data (PD-288, the same rule that refuses to default a record version).
   */
  version: number
  /**
   * GENERATED in the database so that "renders once, on its entry day" (§2.12) is a
   * property of the data rather than of whichever renderer is asking.
   *
   * It IS the Amman day, and deliberately so: 0300 computes
   * `(out_at AT TIME ZONE 'Asia/Amman')::date <> (in_at AT TIME ZONE 'Asia/Amman')::date`,
   * not the bare `::date` that would read the session's zone (UTC, CONVENTIONS §3) and
   * answer about the wrong midnight for every evening shift in the corpus.
   * `timezone(text, timestamptz)` is IMMUTABLE, which is what lets it stand in a generated
   * column at all; the STABLE one is `timezone(text, timetz)`. Verified against the
   * running postgres:16: 21:30 → 02:00 Amman is true, 02:00 → 05:00 Amman is false, and
   * ناجح's 31-07 17:44 → 01-08 06:00 is true.
   *
   * Never null: an open pair short-circuits on `out_at IS NOT NULL` and stores false, so
   * "no out yet" and "did not cross" arrive as the same value — read `out_at` for the
   * difference, not this.
   */
  crosses_midnight: boolean
  pairing_method: PairingMethod
  /** PD-673 R1. WHO VOUCHES for the interval — beside `pairing_method` (the HOW). */
  origin: SegmentOrigin
  confidence: PairConfidence
  person_id: string | null
  /** Set by attribution (§2.7), which runs after pairing. Null until it does. */
  employment_contract_id: string | null
  import_batch_id: string | null
  /** `review_queue_item.id`, unconstrained in 0300 — no FK exists in either direction. */
  review_item_id: string | null
  reason_code_id: string | null
  reason_code: string | null
  reason_name_ar: string | null
  note: string | null
  created_by: string | null
  created_by_name_ar: string | null
  created_at: string
}

/**
 * `POST /punches/pair` — T-6's three deliberate repairs: join two device events, type a
 * missing OUT beside a device IN, or type a missing IN beside a device OUT. The typed OUT
 * body retains `out_at` for existing callers. A one-sided repair is stored as
 * `manual_completion`; a two-device repair is stored as `manual_pair`.
 */
const manualRepairFields = {
  reason_code_id: id,
  note: reasonText.nullable().default(null),
}

/** T-6 joins two device events, or completes exactly one missing side with an ISO instant. */
export const manualPairSchema = z.union([
  z.strictObject({ in_event_id: id, out_event_id: id, ...manualRepairFields }),
  // The two DEPRECATED arms: a browser that built the ISO itself. They stay accepted so a
  // client built against the old contract keeps working (WS-F removes them), and the
  // deprecation is a server-side concern, not a reason to refuse a working repair.
  z.strictObject({ in_event_id: id, out_at: instantString, ...manualRepairFields }),
  z.strictObject({ out_event_id: id, in_at: instantString, ...manualRepairFields }),
  // WS-D §20: the typed side takes a CLOCK and the SERVER composes the instant, through the one
  // composer (PD-272). The browser was building an ISO with its own timezone knowledge, on a
  // tablet whose clock is the thing under suspicion, and a daylight-saving or offset mistake in
  // that string was indistinguishable from a real punch time. A supervisor typing `06:00` means
  // six in the morning in the plant's own timezone; the server is the only thing that knows
  // which instant that is.
  //
  // `ends_next_day` IS THE 24-HOUR SPELLING, on the same R1 terms as every other segment: an
  // early OUT already means the next day by the ordering rule, so a 06:00 → 06:00 coverage
  // completion — the R-12 case — is equal clocks PLUS this flag and is never inferred.
  z.strictObject({
    in_event_id: id,
    out_at: timeString,
    ends_next_day: z.boolean().optional(),
    ...manualRepairFields,
  }),
  z.strictObject({
    out_event_id: id,
    in_at: timeString,
    ends_next_day: z.boolean().optional(),
    ...manualRepairFields,
  }),
])
export type ManualPairInput = z.infer<typeof manualPairSchema>

/**
 * What the repair answers with. The `cleaning_action` comes back in the same payload
 * because a repair that produced no itemised row would be the silent correction this whole
 * phase is built against — the screen shows the operator the row their click just wrote.
 */
export type ManualPairResult = {
  pair: PunchPairRow
  cleaning_action: CleaningActionRow & { actor_id: string }
  attribution: { outcome: 'attributed' | 'ambiguous'; record_id: string | null }
  record: {
    id: string
    source_flag: SourceFlag
    device_seconds: number
    payable_seconds: number
  } | null
  resolved_review_item_ids: string[]
}
