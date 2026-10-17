import type {
  AcceptOutOfRosterInput,
  AdjustRecordInput,
  ApplyPasteInput,
  AssignQueueItemInput,
  AttendanceMetricsQuery,
  AttendanceMetricsResponse,
  AttendanceWriteResult,
  CleaningSummary,
  CreateAuthorizationRequest,
  CreateDeviceInput,
  DeferQueueItemInput,
  DeviceAlertRuleListResponse,
  DeviceHealthQuery,
  DeviceHealthResponse,
  DeviceBadgeListResponse,
  DeviceListResponse,
  DevicePullRow,
  DeviceRow,
  EscalateQueueItemInput,
  GeographicCheckOutcome,
  GridQuery,
  GridResponse,
  ImportResult,
  ImportSourceKind,
  ImportWarning,
  ListAuthorizationsQuery,
  ListDeviceBadgesQuery,
  ListDevicesQuery,
  ManualEntryInput,
  MismatchQuery,
  MismatchResponse,
  OvertimeAuthorizationListResponse,
  OvertimeAuthorizationRow,
  PairingMethod,
  PasteApplyResult,
  PasteDiffPreview,
  PasteInput,
  PayableTrace,
  PersonDayAlert,
  PersonMonthQuery,
  PersonMonthResponse,
  PunchEventRow,
  PunchRow,
  PunchSourceResult,
  PunchSourceWindow,
  PutAlertRulesInput,
  PutTravelMatrixInput,
  QueueQuery,
  ResolutionReason,
  ResolutionStatus,
  ResolveQueueItemInput,
  RetireDeviceInput,
  ReviewQueueActionResult,
  ReviewQueueItemDetail,
  ReviewQueueListResponse,
  RevokeAuthorizationInput,
  RosterVsActualQuery,
  RosterVsActualResponse,
  SuggestQuery,
  SuggestResponse,
  TravelMatrixQuery,
  TravelMatrixResponse,
  TravelMatrixWriteResult,
  TriggerDevicePullInput,
  UnauthorisedOvertimeListResponse,
  UnauthorisedOvertimeQuery,
  UpdateDeviceInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'

/**
 * operations/attendance — the module's PUBLIC API (PRD §2.3, CONVENTIONS §1).
 *
 * The two importers and the port they share · identity resolution on the entry day ·
 * cleaning · pairing · attribution to (person, contract, entry day) · the payable layer and
 * its trace · the person-day alerts · the T-1 grid, paste and المقترح · the review queue and
 * its SLA job · overtime authorisation and the coverage phase 4 calls · devices and the
 * travel matrix. Everything another module may call goes through this file; nothing outside
 * `operations/attendance/` imports one of its internals.
 *
 * WHY THE SIGNATURES ARE HERE BEFORE THE IMPLEMENTATIONS. The orchestrator writes the
 * contracts and the failing tests; the lanes make the tests green (ORCHESTRATION §1). The
 * interfaces and the factory signatures land with the specs so that every phase-3 spec is
 * red because the behaviour is missing and never because the file does not compile — an
 * unresolved import is not a red test, it is an uncollectable suite, and a suite that never
 * runs proves less than a `404`.
 *
 * AND WHY THERE IS SO LITTLE OF IT. A symbol is declared here only when a named spec file
 * would FAIL TO COMPILE without it — which is to say only where the thing under test has no
 * HTTP surface at all (a parser compared pair for pair against the corpus, a pg-boss cron,
 * a coverage reader phase 4 calls directly), or where the assertion is about which RULE ran
 * rather than about a response body. Everything else in phase 3 is reached over HTTP, and
 * until its lane registers a controller it answers `404` in the real error envelope, which
 * is the correct red. Registering a controller that threw would turn fifty-one of those
 * correct 404s into 500s and change what every one of them proves.
 *
 * The ingestion report port is also public because the fixed reports surface reads its
 * cleaning report through the service that owns it (R-11). HTTP-only import operations
 * remain behind their attendance controllers.
 */

/* ─────────────────────────────────────────────────────── T05 · ingestion */

/**
 * Everything the runner needs that the ROWS do not carry, because a `PunchRow` is
 * deliberately ignorant: it has no batch, no legal entity, no person and no site, and
 * `punch.ts` explains why — «a parser that could set `person_id` would be a parser that
 * could auto-create a person, and INV-18 exists because v1.0's did».
 *
 * `deviceId` and `siteId` are BOTH optional and both may be present. PD-141: when a
 * `csv_upload` names a device and a site and they disagree, the DEVICE wins — the serial is
 * the only thing that was physically at the site, and `device.site_id` is what §2.2 uses to
 * attach a site to an export that carries none.
 *
 * `warnings` comes in rather than out because the runner is handed already-parsed rows
 * (that is the whole point of the port: six corpus specs feed `TRANSACTION_JULY.punches`,
 * which is JSON, and `spec.md` §6 says the workbook is never the test input). The parser's
 * L8 recoveries — the mangled Latin name, the stray diacritic, the text date — have to
 * reach `import_batch.warnings` somehow, and the only path left is this argument.
 */
export type IngestContext = {
  legalEntityId: string
  sourceKind: ImportSourceKind
  /**
   * The device the punches came off. Wins over `siteId` when the two disagree (PD-141).
   *
   * OPTIONAL HERE, CONDITIONALLY MANDATORY IN THE DATABASE: `import_batch_filo_names_a_device`
   * (0300:104-105) is `CHECK (source_kind <> 'filo_xls' OR device_id IS NOT NULL)`, because the
   * FILO sheet carries no device identity in any of its ten columns and the importer must
   * synthesise `punch_event.device_serial` from this batch's device. A `filo_xls` ingest with
   * no `deviceId` is a 23514, not a defaulted row. The implementing service (P3-T05) refuses
   * it before the INSERT so the error names the field rather than the constraint.
   */
  deviceId?: string | null
  siteId?: string | null
  /**
   * `sha256` of the bytes, and the whole of §5.3.7's idempotency.
   *
   * SAME SHAPE AS `deviceId`: `import_batch_file_has_checksum` (0300:98-99) is
   * `CHECK (source_kind = 'biotime_pull' OR checksum IS NOT NULL)` — «a file has a hash; a
   * pull does not», so anything that arrived as bytes must carry one and «nullable» cannot
   * quietly become «optional» for an upload. It is UNIQUE per legal entity, not globally
   * (`import_batch_checksum_per_entity`, 0300:110-112), which is what
   * `import-biotime-idempotent.spec.ts` turns on.
   */
  checksum?: string | null
  sourceFileKey?: string | null
  sourceFileName?: string | null
  /** Immutable template version used by a template-created batch; legacy direct imports omit it. */
  templateVersionId?: string | null
  /** Row 2 of a BioTime export. Null for FILO and CSV, which declare nothing (§2.2). */
  declaredWindow?: PunchSourceWindow | null
  warnings?: readonly ImportWarning[]
  /**
   * PD-130's third count — LINES IN THE FILE, 1,708 on the July corpus — travelling the same
   * road as `warnings`, and for the same reason: it is the PARSER's tally and the rows are
   * deliberately ignorant of it, so the port is the only channel between the two.
   *
   * IT CANNOT BE DERIVED IN `ingest()`. `max(source_row_no)` is exactly right for `c1` (1,708)
   * and exactly wrong for `l2`, whose CSV fixture ends on a blank spacer line — the last data
   * row is 1,707 while `l2:277-284` demands the file's true 1,708. A caller with no file
   * behind it (the corpus specs feeding `TRANSACTION_JULY.punches`, a `biotime_pull`) omits it
   * and `import_batch.physical_rows` keeps 0307's `DEFAULT 0`.
   *
   * Added 6 Sep 2026, in the orchestrator's own commit rather than in a lane's: this is the
   * one field wave 1A needed that T03a's surface did not carry, and `index.ts:569` («nothing
   * in a wave has a reason to edit this barrel») stays true because no lane edited it.
   */
  physicalRows?: number | null
  write: WriteContext
}

/**
 * The station-A writer: rows in, an `import_batch` and its `punch_event`s out (§2.2).
 *
 * It is a PORT and not a controller because the corpus specs have no file to upload.
 * `createImportSchema` takes the bytes as a multipart part, and the six files that assert
 * against `Transaction_July_2026` hold already-parsed JSON — so the only way for `c1` to
 * exercise the real ingest path is to call this. Its return is `ImportResult` and not a
 * count precisely so that the duplicate case stays visible: re-feeding one file is a
 * `result: 'duplicate'` carrying the EXISTING batch, never a second batch and never a 409.
 */
export interface PunchSourceRunner {
  ingest(rows: readonly PunchRow[], ctx: IngestContext): Promise<ImportResult>
}

export { createImportService } from './ingestion/import.service.js'
export type { ImportService } from './ingestion/import.service.js'

/* ────────────────────────────────────────────────────────── T06 · FILO */

/** One pair the FILO importer reconstructed, in `filo-aug.json`'s own shape (§2.3). */
export type FiloRepairedPair = {
  in_event_id: string
  out_event_id: string
  /** BR-5: the day the shift STARTED. For a night repair that is D−1, not D. */
  entry_date: string
  duration_seconds: number
  pairing_method: Extract<PairingMethod, 'filo_row' | 'filo_night_repair'>
}

/**
 * What §2.3's night re-pairing produced, and what it could not join.
 *
 * The residue is returned rather than swallowed because §2.3 is explicit that an unjoined
 * one-sided row becomes an `unpaired_punch` or an `orphan_out` queue item and is NEVER
 * dropped: 212 of the 213 FILO rows are one-sided, so a repairer that returned only its
 * successes would look perfect on a file it had almost entirely failed to pair.
 */
export type FiloRepairResult = {
  pairs: readonly FiloRepairedPair[]
  unpaired_in_event_ids: readonly string[]
  orphan_out_event_ids: readonly string[]
}

/**
 * The BIFF reader, exposed directly because `filo-verification-unit` compares its output
 * against `FILO_AUG.pairs` PAIR FOR PAIR — an assertion no status code can carry.
 *
 * The dependency that reads `.xls` is P3-T06's to choose and to list; nothing is added here
 * (CONVENTIONS §2 puts ExcelJS in phase 8, and no xls reader is installed today).
 */
export interface FiloParser {
  parse(buffer: Buffer): PunchSourceResult
}

/**
 * §2.3's night re-pairing: an out-only row at D joins the in-only row at D−1.
 *
 * `FiloRepairedPair.pairing_method` admits BOTH `filo_night_repair` and `filo_row` because the
 * shape is shared with `FiloParser`, which is what emits the second — but this interface only
 * ever produces `filo_night_repair`. The distinction is the whole of the c2/c4 ruling: a row
 * carrying BOTH sides is a same-day `filo_row` pair the importer forms, and cleaning may then
 * discard it as noise; a night shift arrives as two one-sided rows and is what `repair()`
 * joins. `filo-aug.json` holds **15 `filo_night_repair` + 1 `filo_row`**, and the one
 * `filo_row` is TEJ465 (2026-08-14, 16:51 → 16:52, 60 s) — c2's noise pair. A spec asserting
 * «16 pairs» silently counts a piece of device noise as a repaired night shift; assert
 * `filoPairsBy('filo_night_repair').length === 15`.
 */
export interface FiloRepairer {
  repair(events: readonly PunchEventRow[]): FiloRepairResult
}

/* ──────────────────────────────────────────── T07 · resolution, cleaning, pairing */

/**
 * What `resolve()` decided about ONE punch.
 *
 * 0300:238-240 grants the app role UPDATE on SIX columns of `punch_event` — `cleaning_state,
 * person_id, resolution_status, resolution_reason, foreign_evidence, entry_date_provisional`.
 * This type carries the four that resolution owns; `cleaning_state` belongs to `CleaningEngine`
 * below and `foreign_evidence` is written beside the verdict rather than being part of it.
 *
 * It is a verdict about identity and never about a person's employment: `resolved`,
 * `quarantined` with a reason, or `foreign_candidate`. INV-18's whole content is that none
 * of these may create a person, and the type has no field with which to try.
 */
export type Resolution = {
  person_id: string | null
  resolution_status: ResolutionStatus
  resolution_reason: ResolutionReason | null
  /** The provisional entry day the resolution was judged ON (BR-5), never `punched_at`. */
  entry_date_provisional: string
}

/**
 * §2.4 — identity resolution runs on the ENTRY DAY, never on `punched_at`.
 *
 * `on` is that day and it is a parameter rather than something the service derives, because
 * the two cases the v1.1 correction exists for are exactly the cases where the two dates
 * differ: a 06:00 out-punch whose badge validity ended at midnight must still resolve
 * against the 17:44 in-punch's day, and a badge reassigned on the 1st must not take a
 * 31st→1st shift with it. `resolution-entry-date.spec.ts` asserts both, and it can only
 * assert them if the day it is judging on is something a caller can state.
 */
export interface ResolutionService {
  resolve(event: PunchEventRow, on: string): Promise<Resolution>
}

/**
 * §2.5 — the declared cleaning rules, run over one batch. Never silent: every action is a
 * `cleaning_action` row naming its rule AND the parameter value that moved the punch, which
 * is what `no-silent-cleaning.spec.ts` reads.
 *
 * `runNo` exists because `POST /imports/{id}/rerun` re-runs cleaning over the SAME punches
 * (a rule parameter changed, not the file), and a second run's actions have to be
 * distinguishable from the first's or the report shows one batch cleaned twice.
 */
export interface CleaningEngine {
  clean(batchId: string, runNo?: number): Promise<CleaningSummary>
}

/**
 * Which of the two pairing rules ran. PD-119: 263 pairs cross midnight under the naive state
 * machine and 265 under §2.6's «oldest pending in within the 20 h window», and they differ
 * because a forgotten check-out leaves an in-punch pending across a day boundary — which is
 * BR-5, and BR-5 is money. A count asserted without its rule asserts nothing.
 *
 * AND NOT WITHOUT ITS CLEANING STATION EITHER (PD-128). Those two numbers describe a scan of
 * the FILE, before any cleaning. They do not survive the pipeline together: **148 unpaired
 * dies at station A** (collapse the same-state duplicates and it becomes 101) while **263
 * SURVIVES station A and dies at station B** (discard the noise pairs and it becomes 264). An
 * author who implements duplicate-collapse only will reproduce 263, conclude the gate is
 * right and the rule is wrong, and tune the pairing engine to a number that came from
 * somewhere else. There is deliberately no `preCleaning` flag on `PairingService`: this
 * service reads `punch_event`, which can hold only 1,557 of the corpus's 1,560 rows — three
 * are byte-identical and the natural key refuses them — so it measures 45 and 145, never 48
 * and 148. The file's own counts are asserted against `TRANSACTION_JULY.expected`; the
 * system's are asserted here, as a residue that is `≤` the file's with a `cleaning_action`
 * row accounting for every difference.
 */
export type PairingRule = 'naive' | 'oldest_plausible'

/**
 * Station B's outcome, with the rule that produced it on the same object.
 *
 * The counts share their names with `CleaningSummary`'s station-B fields on purpose — they
 * are the same facts, and a summary that spelled `orphan_outs_queued` a second way is a
 * summary somebody reconciles by hand. `crosses_midnight` is here as well as being a
 * generated column on `punch_pair` because PD-119's assertion is about the RUN, not about a
 * table that may hold the residue of an earlier one.
 */
export type PairingSummary = {
  rule: PairingRule
  pairs_created: number
  crosses_midnight: number
  unpaired_punches_queued: number
  orphan_outs_queued: number
  over_20h_spans_flagged: number
}

/**
 * §2.6 — exact seconds, on the entry day.
 *
 * TWO ARGUMENTS, and there is no third. The ledger's proposed `preCleaning` flag was
 * REJECTED by PD-128: a service reads `punch_event`, which holds 1,557 rows because 0300's
 * natural key refuses the three byte-identical duplicates, so a pre-cleaning mode would
 * measure 45/145 and not the file's 48/148 — and `c1` would be red for a second and
 * different reason. The file's numbers are asserted against
 * `TRANSACTION_JULY.expected`; the database's are asserted through this service; neither is
 * converted into the other.
 */
/**
 * Narrows a pipeline pass to some of a batch's per-badge streams (`streams.ts` groups on
 * `raw_badge` alone, and every §2.5/§2.6 rule runs per stream, so one stream's pass is the
 * same pass the whole batch would give it). Used when a new badge identifier re-resolves
 * only the punches it covers (`reprocessBadge`); absent, a pass covers the whole batch.
 */
export type BatchStreamScope = {
  rawBadges: ReadonlySet<string>
  /** Optional reader boundary for badge reprocessing; omitted for ordinary whole-batch passes. */
  deviceSerials?: ReadonlySet<string>
}

export interface PairingService {
  pair(batchId: string, rule: PairingRule, scope?: BatchStreamScope, runNo?: number): Promise<PairingSummary>
}

/* ─────────────────────────────────────── T08 · attribution, payable, alerts */

/**
 * Which of §2.7's four steps decided the contract — the chain `attribution-chain.spec.ts`
 * walks, named so the test can assert WHICH rule matched rather than only that one did.
 */
export type AttributionStep = 'work_code' | 'roster_window' | 'sole_active_contract'

/**
 * §2.7's three endings, and they are a union because they are genuinely different events.
 *
 * A record was upserted, or nobody could say whose day this was and a supervisor has been
 * asked. Step 4's configurable fallback is OFFERED in the queue item and never applied
 * here: attributing a man's hours to a contract on a guess is the failure this whole chain
 * exists to prevent.
 *
 * RE-012: a chain that resolved a contract (steps 1-3) but whose (department, entry_date)
 * is an already-CLOSED `accounting_period` never reaches `upsertAttributedRecord` at all —
 * the closed month's attendance/payroll inputs stay exactly as they were. This is the
 * backstop `attributeAndPay()` (import.service.ts) relies on for import, rerun AND badge
 * reprocess alike, since all three call `attribute()` through this one chain.
 */
export type AttributionOutcome =
  | {
      outcome: 'attributed'
      record_id: string
      previous_record_id: string | null
      employment_contract_id: string
      entry_date: string
      step: AttributionStep
    }
  | { outcome: 'ambiguous'; queue_item_id: string; candidate_contract_ids: readonly string[] }
  /**
   * WS-C3 · the EXEMPT OVERLAP. The four-step chain answered whose day this is and the
   * answer was then refused as attendance: the pair overlaps an effective segment of a
   * fixed-pay exempt contract, which R7 exempts from `segment_conflict` and R9 exempts from
   * pricing. The pair is left UNATTRIBUTED evidence — kept, outside every reader, no record,
   * no item — so 1151's exclusion constraint never sees it and the import commits.
   *
   * It is its own outcome and NOT `ambiguous` because nothing is waiting on a supervisor:
   * no ticket is raised, so no one will ever be prompted, and reporting it as pending work
   * would be a lie. It is NOT a frozen-period refusal because the month is open.
   */
  | {
      outcome: 'left_unattributed'
      punch_pair_id: string
      employment_contract_id: string
      entry_date: string
    }
  | {
      outcome: 'period_closed'
      employment_contract_id: string
      entry_date: string
      department_id: string
      year_month: string
    }
  | {
      outcome: 'period_proposed'
      employment_contract_id: string
      entry_date: string
      department_id: string
      year_month: string
    }
  | {
      outcome: 'client_final'
      employment_contract_id: string
      entry_date: string
      department_id: string
      daily_sheet_id: string
    }

/** FR-EMP-15 — one pair to one (person, contract, entry day), or to a supervisor. */
export interface AttributionService {
  attribute(pairId: string): Promise<AttributionOutcome>
}

/**
 * §2.8 — station D, and the ONLY thing permitted to move `payable_seconds` past 0301's
 * trigger.
 *
 * It returns the trace and not the number because the number alone is unfalsifiable: `c7`'s
 * entire assertion is the shape of this output — the rounding step with its granularity,
 * the `applied_at` branch, the adjustments in `at` order, and `record.ts:547`'s
 * out-of-roster gate step. Rounding happens HERE and never at station B; the device minutes
 * are potential court evidence (FR-ATT-14, AD-3).
 */
export interface PayableService {
  /**
   * PRECONDITION: `recordId` is TRUSTED. `loadRecord` (`records/payable.service.ts`) is a bare
   * `WHERE ar.id = $1` and takes the entity from the joined contract, so this method scopes
   * NOTHING. Every caller MUST have resolved the id under its own legal-entity predicate first —
   * `grid/grid-support.ts`'s `scopedByLegalEntity` online, the batch's entity on the ingestion
   * path. Passing an HTTP path id straight through is a cross-entity WRITE of `payable_seconds`,
   * past `attendance_payable_only_by_layer()`, not merely a cross-entity read (PD-237).
   *
   * Enforced today by `api/test/gates/p3/tenancy-probe.spec.ts`'s probes for T11b's two by-id
   * routes ONLY. A new caller — T11c's paste-apply, P3-T24c's pipeline call — owes its own probe
   * (PD-179).
   *
   * Not widened to take a scope, deliberately: `WriteContext` carries no legal entity at all, so a
   * `WriteContext | ScopeContext` union would have a dead arm the compiler could not catch; and
   * `payable()` is a STATION, so once P3-T24c calls it from `upload()` there is no request context
   * to pass and the pipeline would have to synthesise a fake one.
   */
  payable(recordId: string): Promise<PayableTrace>
}

/**
 * §2.9 — the alerts computed on the PERSON's day, across every contract and statement.
 *
 * Two methods and not one because they answer different questions from different evidence:
 * the day sum is arithmetic over one person's records (عتويل's 16 h days are real and must
 * not trip a row-level alert), while the geographic check is a comparison of two records at
 * two sites against `travel_time_matrix`. Neither ever rejects anything automatically — a
 * badge-sharing or clock-drift explanation exists and only a human has it.
 */
export interface AlertsService {
  /**
   * The legal entity is a PARAMETER, never read out of the data: both reads key on `person_id`,
   * which is global (`0103:32`), and `employment_contract` (`0103:145-146`) carries its own
   * independent `legal_entity_id` with no composite FK to the person's, so one person's rows can
   * span entities and `rows[0]` would decide the ticket's entity — and its SLA — by physical row
   * order (PD-231). Every read inside is `AND legal_entity_id = $n`.
   */
  personDay(personId: string, entryDate: string, legalEntityId: string): Promise<readonly PersonDayAlert[]>
  geographic(personId: string, entryDate: string, legalEntityId: string): Promise<GeographicCheckOutcome>
}

/* ────────────────────────────────────────────────────── T09 · the review queue */

/** §2.13 and §4 — «إجراءات تحت التحقق». Every action is audited; `resolve` validates its
 *  `resolution_kind` against `RESOLUTION_KINDS_BY_QUEUE_KIND` (PD-116), not against a list
 *  written beside the screen. */
export interface QueueService {
  list(ctx: ScopeContext, query: QueueQuery): Promise<ReviewQueueListResponse>
  get(id: string, ctx: ScopeContext): Promise<ReviewQueueItemDetail>
  assign(id: string, input: AssignQueueItemInput, ctx: WriteContext): Promise<ReviewQueueActionResult>
  defer(id: string, input: DeferQueueItemInput, ctx: WriteContext): Promise<ReviewQueueActionResult>
  escalate(id: string, input: EscalateQueueItemInput, ctx: WriteContext): Promise<ReviewQueueActionResult>
  resolve(id: string, input: ResolveQueueItemInput, ctx: WriteContext): Promise<ReviewQueueActionResult>
}

/* ─────────────────────────────────────── T10 · overtime authorisation */

/**
 * §2.14 and §4. `create` takes the whole multipart request as ONE object because 0303's
 * ordering is part of the contract — the stored object first, the row second, in one
 * transaction — and `CreateAuthorizationRequest.document` is non-nullable so that INV-21's
 * «a row without `document_key` is impossible» is a type error before it is a 422.
 */
export interface OvertimeAuthorizationService {
  create(request: CreateAuthorizationRequest, ctx: WriteContext): Promise<OvertimeAuthorizationRow>
  revoke(id: string, input: RevokeAuthorizationInput, ctx: WriteContext): Promise<OvertimeAuthorizationRow>
  list(ctx: ScopeContext, query: ListAuthorizationsQuery): Promise<OvertimeAuthorizationListResponse>
  unauthorised(
    ctx: ScopeContext,
    query: UnauthorisedOvertimeQuery,
  ): Promise<UnauthorisedOvertimeListResponse>
}

/**
 * Re-exported because `authorisation.ts`'s own doc says so — «Implemented in the attendance
 * module and exposed through its `index.ts`» — and because phase 4 must never read
 * `overtime_authorization` itself, or §2.14's ordering rule would exist in two places.
 */
export type { OvertimeCoverageReader } from '@tajwal/contracts'

/* ─────────────────────────────────────── T11 · the grid, paste, المقترح */

/**
 * §2.12 and §4's `/attendance/*` reads and writes.
 *
 * `manualEntry`, `adjust` and `acceptOutOfRoster` sit on the grid service rather than on a
 * service of their own because they are the three ways a cell changes and they share the
 * grid's totals path: `AttendanceWriteResult` carries the record, its adjustment and the
 * recomputed `PayableTrace` together, so a screen never has to ask twice and never renders
 * a number the trace has not caught up with.
 */
export interface GridService {
  grid(ctx: ScopeContext, query: GridQuery): Promise<GridResponse>
  personMonth(ctx: ScopeContext, query: PersonMonthQuery): Promise<PersonMonthResponse>
  mismatch(ctx: ScopeContext, query: MismatchQuery): Promise<MismatchResponse>
  rosterVsActual(ctx: ScopeContext, query: RosterVsActualQuery): Promise<RosterVsActualResponse>
  manualEntry(input: ManualEntryInput, ctx: WriteContext): Promise<AttendanceWriteResult>
  adjust(recordId: string, input: AdjustRecordInput, ctx: WriteContext): Promise<AttendanceWriteResult>
  acceptOutOfRoster(
    recordId: string,
    input: AcceptOutOfRosterInput,
    ctx: WriteContext,
  ): Promise<AttendanceWriteResult>
}

/**
 * Paste from Excel — and the two methods are the invariant, not a convenience.
 *
 * `preview` APPLIES NOTHING (CONVENTIONS §4: no bulk change without a preview). It returns
 * the diff and the diff's id; `apply` takes that id and writes only the `change` rows. One
 * method that did both would be the bulk endpoint that only says «ok», which this project
 * calls a defect in writing.
 */
export interface PasteService {
  /** `scope` (PD-264): the preview reproduces the RENDERED grid order through the grid's own scoped
   *  read, so position matching lands on the row the supervisor saw — never on its neighbour. */
  preview(input: PasteInput, ctx: WriteContext, scope: ScopeContext): Promise<PasteDiffPreview>
  apply(diffId: string, input: ApplyPasteInput, ctx: WriteContext, scope: ScopeContext): Promise<PasteApplyResult>
}

/** §2.10's «المقترح»: phase 2's roster walk, read-only. A 12 h shift suggests 12, not 8. */
export interface SuggestService {
  suggest(ctx: ScopeContext, query: SuggestQuery): Promise<SuggestResponse>
}

/* ──────────────────────────────────────── T12 · devices and the travel matrix */

/** §2.16 and §4's `/devices*` and `/metrics/attendance`. A device is retired, never
 *  deleted (INV-10): the serial keeps resolving punches and only T-12 stops watching it. */
export interface DeviceService {
  list(ctx: ScopeContext, query: ListDevicesQuery): Promise<DeviceListResponse>
  /** `GET /devices/badges` — which badges are enrolled on a device, and whose (A-15). */
  badges(ctx: ScopeContext, query: ListDeviceBadgesQuery): Promise<DeviceBadgeListResponse>
  create(input: CreateDeviceInput, ctx: WriteContext): Promise<DeviceRow>
  update(id: string, input: UpdateDeviceInput, ctx: WriteContext): Promise<DeviceRow>
  retire(id: string, input: RetireDeviceInput, ctx: WriteContext): Promise<DeviceRow>
  health(ctx: ScopeContext, query: DeviceHealthQuery): Promise<DeviceHealthResponse>
  pull(id: string, input: TriggerDevicePullInput, ctx: WriteContext): Promise<DevicePullRow>
  alertRules(ctx: ScopeContext): Promise<DeviceAlertRuleListResponse>
  putAlertRules(input: PutAlertRulesInput, ctx: WriteContext): Promise<DeviceAlertRuleListResponse>
  metrics(ctx: ScopeContext, query: AttendanceMetricsQuery): Promise<AttendanceMetricsResponse>
}

/** `GET/PUT /travel-matrix`. Symmetric and audited; it is the evidence the geographic
 *  implausibility check reads, so a write to it is a change to what the system will flag. */
export interface TravelMatrixService {
  get(ctx: ScopeContext, query: TravelMatrixQuery): Promise<TravelMatrixResponse>
  put(input: PutTravelMatrixInput, ctx: WriteContext): Promise<TravelMatrixWriteResult>
}

/* ─────────────────────────────────────────────────────────── free functions */

/**
 * §2.13's hourly pg-boss job (P3-T09) and §4's completeness report (P3-T10).
 *
 * THEY ARE RE-EXPORTS AND NO LONGER BODIES (sub-wave B). Both used to live here as throwing
 * functions fifteen lines apart, which made this file the one place two lanes of one wave
 * would both have to edit — against this barrel's own rule, stated below, that nothing in a
 * wave has a reason to open it. Each now lives in a file its own lane already owns by
 * `tasks.md`, and the doc block that explained it moved with it.
 */
export {
  escalateOverdueQueueItems,
  escalateOverdueQueueItemsReturning,
  type EscalatedQueueItem,
} from './queues/escalation.job.js'
/** §2.16's silent-alert half (P3-T31, PD-332): raises one `silent` alert per breaching polled
 *  device and clears the ones no longer breaching, at `asOf`. No scheduler (PD-278) and no HTTP
 *  route — `device-silence-reconcile.spec.ts` calls it here, as `queue-sla-escalation` calls
 *  the escalation job. Throws `owedBy` until the T31 lane fills it in. */
export { reconcileDeviceSilence } from './devices/silence.job.js'
/** §2.13's contract-month `roster_mismatch` detector (P3-T33, PD-312). A job/post-
 * ingestion surface, never a comparison GET side effect. PD-546 gives it its production
 * callers: the post-import hook and the hourly sweep, finished months only. */
export { detectRosterMismatches } from './grid/roster-mismatch-detector.job.js'
export {
  detectRosterMismatchesForPeriods,
  finishedPeriods,
  scheduleRosterMismatchDetectionAfterImport,
  sweepRosterMismatches,
  whenRosterMismatchDetectionIdle,
} from './grid/roster-mismatch-trigger.js'
export { otPolicyReport } from './authorisation/policy-report.js'

/**
 * §2.15's offline replay writing this module's own table (P3-T13, sub-wave B).
 *
 * `surfaces/sync` replays commands whose payloads ARE `manualEntrySchema` and
 * `adjustRecordSchema` — the same inputs `GridService` takes online — so the composition
 * lives in ONE place here rather than once per surface. `offline/offline-capture.ts` carries
 * the full argument, and P3-T11 is briefed to build `manualEntry`/`adjust` on these.
 */
export { applyOfflineAdjustment, applyOfflineManualEntry, composeFromTo } from './offline/offline-capture.js'
/** PD-264: the one row order T-1 renders and the paste matches against. Exported so `paste.service.ts`
 *  reuses it and no second implementation of the exceptions filter exists. */
export { orderedGridContracts } from './grid/grid.service.js'
export type { OfflineCaptureContext } from './offline/offline-capture.js'

/**
 * The attendance write subscription (P4-FIX-12a): the five interactive/replay writers run
 * this inside their own transaction, and the classification module registers the one
 * consumer at boot — so attendance never imports classification (the allowed direction is
 * classification → attendance). Deliberately NOT the batch import
 * (`records/record-upsert.ts` / `records/attribution.service.ts`): a device file is
 * thousands of records and is classified by a scoped run, not one run per record
 * (spec §2.9).
 */
export { attendanceRecordWriteHooks } from './records/write-hooks.js'
export { lockPersonSegments } from './segments/segment-arrival.js'
export type { AttendanceRecordWriteEvent } from './records/write-hooks.js'
export { attendanceSheetChangeHooks, publishAttendanceSheetChange, setAttendanceSheetChangeCause, withAttendanceSheetChangeBatch } from './records/sheet-change-hooks.js'
export type { AttendanceSheetChangeEvent, AttendanceSheetChangeCause, AttendanceSheetKey, WorkflowEditAudit } from './records/sheet-change-hooks.js'
export { mayEditViaWorkflow, registerWorkflowEditAuthorityResolver, authorizeWorkflowEdit, workflowEditAuditBlock } from './workflow-edit-authority.js'
export type { WorkflowEditAuthorityRequest, WorkflowEditGrant, WorkflowEditAuthorityResolver } from './workflow-edit-authority.js'
export {
  classificationRequestHooks,
  enqueueClassificationRequestScopes,
} from './ingestion/classification-requests.js'
export type {
  ClassificationRequestHookEvent,
  ClassificationRequestScope,
  EnqueuedClassificationRequestScope,
  EnqueueClassificationRequestsOptions,
} from './ingestion/classification-requests.js'

/**
 * The overtime authorisation hook point (P4-FIX-12c, spec §2.9).
 *
 * `overtime_authorization` is not one of 0201's enqueue tables and its scope × date range is
 * finer than the queue's (contract, period) grain, so a create/revoke declares this registry
 * and the classification module registers the one consumer at boot — the same shape as the
 * record write subscription above. Re-exported here because a module that wants to subscribe
 * goes through this barrel (CONVENTIONS §1).
 */
export { overtimeAuthorisationHooks } from './authorisation/authorisation-hooks.js'
export type { OvertimeAuthorisationEvent } from './authorisation/authorisation-hooks.js'

/**
 * The device-alert hook point (P6-T08, spec §2.11, §7.7/0304's own comment "phase 6
 * routes them into the notification centre"). `silence.job.ts` runs this inside its own
 * transaction, once per `device_alert` row it actually raises; the workflow module
 * registers the one consumer at boot — the allowed direction stays workflow →
 * attendance, the same shape the write-hook/overtime registries above use.
 */
export { deviceAlertHooks } from './devices/device-alert-hooks.js'
export type { DeviceAlertEvent } from './devices/device-alert-hooks.js'

/**
 * Raising a review-queue item, and resolving the `queue_sla` behind it.
 *
 * EXPORTED BECAUSE A SECOND MODULE NOW DETECTS. `raiseQueueItems` was `cleaning/`'s private
 * writer while the only detectors were the importer's; P3-T13 raises `sync_conflict` and
 * `stale_reference_disagreement` from `surfaces/sync`, and CONVENTIONS §1 routes a
 * cross-module import through this file. `QueueService` deliberately has no `raise` method —
 * raising is a detector's act and settling is a human's, which is why they are different
 * surfaces owned by different tasks.
 *
 * `resolveQueueSlaForEntity` rather than `resolveQueueSlaFor`: the batch-keyed form has no
 * answer for a detector with no `import_batch` behind it. Both resolve the SAME rule through
 * `resolveQueueSla`, so §3's per-kind fallback stays in one place (PD-122).
 */
export { raiseQueueItems } from './cleaning/review-queue-writer.js'
export type { QueueItemSla, QueueItemWrite } from './cleaning/review-queue-writer.js'
export { resolveQueueSlaForEntity } from './cleaning/parameters.js'

/**
 * `drainAttendanceOutOfRoster` (P3-T11c) — 0301's `out_of_roster` cache drain.
 *
 * A RE-EXPORT, not a body (PD-180's shape, applied here before sub-wave C so no lane opens
 * this barrel to reach it). The doc that explained it moved with it, into
 * `grid/out-of-roster-drain.ts`, which also carries the private throwing helper: nothing
 * else in this file used it.
 */
export { drainAttendanceOutOfRoster } from './grid/out-of-roster-drain.js'

/** Shared read-only admissibility rules for manual grid and sibling attendance paths. */
export {
  assertManualWrite,
  checkManualWrite,
  manualWriteRefusalText,
} from './grid/manual-write-rules.js'
export type {
  ManualWriteInput,
  ManualWriteInterval,
  ManualWriteRefusal,
  ManualWriteVerdict,
} from './grid/manual-write-rules.js'

/* ─────────────────────────────────────────────────────────────── the factories */
//
// One factories file per wave-1 lane, re-exported here once by the orchestrator before the
// wave starts (`operations/rostering/index.ts` is phase 2's precedent). A controller imports
// its service factory from THIS file; the lane replaces only the body of its own
// `*.factories.ts`. Nothing in a wave has a reason to edit this barrel.

export { createPunchSourceRunner } from './ingestion.factories.js'
export { createFiloParser, createFiloRepairer } from './filo.factories.js'
export {
  createCleaningEngine,
  createPairingService,
  createResolutionService,
} from './cleaning.factories.js'
export {
  createAlertsService,
  createAttributionService,
  createPayableService,
} from './records.factories.js'
export { createQueueService } from './queues.factories.js'
export { queueItemSubject } from './queues/subject-label.js'
export {
  closeClearedQueueItems,
  missingQueueRechecks,
  pendingQueueRecheck,
  queueRecheckFor,
  recheckQueueItems,
  registerQueueRechecks,
  scheduleQueueRecheck,
  whenQueueRecheckIdle,
  SYSTEM_ACTOR,
  type ClearedQueueItem,
  type OpenQueueItem,
  type QueueRecheck,
  type RecheckFilter,
} from './queues/auto-close.js'
export { rosterMismatchRecheck } from './grid/roster-mismatch-trigger.js'
export {
  createOvertimeAuthorizationService,
  createOvertimeCoverageReader,
} from './authorisation.factories.js'
export { createGridService } from './grid.factories.js'
// Attendance day facts (attendance-policy review, 24 Sep 2026): the ONE place a rostered day
// is judged present / absent / pending and lateness is counted, by the resolved policies.
export { attendanceDayFacts, summariseAttendanceDays, sumAttendanceSummaries } from './facts/day-facts.js'
export type { AttendanceDayFactsQuery } from './facts/day-facts.js'
export {
  assertDailySheetReady,
  computeDailySheetReadiness,
  readDailySheetReadiness,
} from './daily-sheet-readiness.js'
// PD-673 R9 / §12.0 — the ONE fingerprint-exempt predicate. Re-exported so every
// exempt-aware caller (payroll, billing, SS, the data-quality report) reaches the same
// dated, per-contract answer through this module rather than re-deriving one.
export {
  fixedPayExemptVerdict,
  fixedPayExemptVerdicts,
  isFixedPayExempt,
  personIsFullyExempt,
  fullyExemptPeople,
} from './facts/fixed-pay-exempt.js'
export type {
  ExemptFailureReason,
  FixedPayExemptVerdict,
  PersonDate,
} from './facts/fixed-pay-exempt.js'
// PD-673 R3/R7 — the ONE effective-segment predicate (attributed, not superseded, not
// held, complete). R3 says every reader asks this, so a second copy cannot drift.
export {
  effectiveSegmentPredicate,
  effectiveSegmentPredicateForDay,
  loadEffectiveSegments,
  loadSupersededSegments,
} from './segments/effective-segments.js'
// PD-673 R5's ONE derivation (`grid/suggested-segments.ts`) — the same answer
// `POST /attendance/suggest` reads, re-exported for the sync surface, which has to cut the
// reference slice offline and may NOT keep a second implementation of a suggestion. The
// refusal half matters as much as the segment half: `SyncRosterDay.suggested_segments` is
// `null` for exactly the days this function names a reason for, and a null the slice
// invented locally would be a suggestion nobody refused.
export { suggestedSegmentsForDate } from './grid/suggested-segments.js'
export type { SuggestedSegmentsForDay } from './grid/suggested-segments.js'
export { createPasteService } from './paste.factories.js'
export { createSuggestService } from './suggest.factories.js'
export { createDeviceService } from './devices.factories.js'
export { createTravelMatrixService } from './travel-matrix.factories.js'
