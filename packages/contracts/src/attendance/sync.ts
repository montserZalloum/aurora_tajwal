import { z } from 'zod'
import { dateString, id, secondsObject } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import type { AttendanceType, SecondsObject } from '../common.js'
import {
  adjustRecordSyncSchema,
  manualEntrySyncSchema,
} from './record.js'
import type { GridTotals, SuggestedFillRow } from './grid.js'
import type { SuggestedSegment } from './segment.js'
import { dailySheetStatus, instantString } from './enums.js'
import type {
  AttendanceDayKind,
  DailySheetStatus,
  SegmentOrigin,
  SourceFlag,
  SyncCommandKind,
  SyncResult,
} from './enums.js'

/**
 * The offline surface (PRD §7.2, spec §1.3 and §2.15) and the daily sheet (FR-ATT-7, §1.3,
 * T-2/T-9) — migration `0305_daily_sheet_sync.sql`.
 *
 * The case this module exists for is Shidiya: a four-and-a-half-hour drive, «ما فيها بث»,
 * and a supervisor who has to produce a signed sheet at the end of the shift whether or not
 * there is a network. Everything below follows from that one sentence.
 *
 * TWO RULES GOVERN THIS FILE, and both are written out in full at the schema they bind:
 *
 *   THE CONFLICT RULE (`syncOutboxSchema`) — the server is authoritative; a command whose
 *   person-day moved centrally since the slice was cut is NOT applied, it is queued with
 *   both versions; last-writer-wins is prohibited on money-bearing data.
 *
 *   THE STALENESS RULE (`SyncReferenceSliceResponse`) — degrade, never refuse. A refusal
 *   sends the supervisor back to paper, and paper is what this system was bought to end.
 *
 * A THIRD RULE IS NOT ENFORCEABLE FROM A CONTRACT and is written here so the client keeps
 * it: THE OUTBOX IS SACRED AND THE CACHE IS DISPOSABLE. They live in two separate IndexedDB
 * databases (§7) because iPadOS evicts PWA storage, and a slice that vanished costs a
 * refresh while a command that vanished costs a man his day.
 *
 * THE COMMAND PAYLOADS ARE NOT REDECLARED HERE. `manual_entry` carries `manualEntrySchema`
 * and `adjustment` carries `adjustRecordSchema`, byte for byte the bodies of
 * `POST /attendance/manual` and `PUT /attendance/{id}` — an offline capture is the SAME
 * intention arriving late, and a second definition of it is a second place for PD-12's
 * from-to rule to be quietly relaxed. What the envelope adds is only what an offline
 * command lacks: the URL it has no way to be sent to, the clock the server did not take,
 * and the slice that stood in for the database.
 */

/* ------------------------------------------------------------------ primitives */

/**
 * A client-generated replay key — a ULID from `app/src/api/client.ts`, which already
 * accepts a caller-supplied key «so a RETRY is a retry» and was built for exactly this.
 *
 * It is the PRIMARY KEY of `sync_outbox_receipt` and therefore the thing standing between a
 * dropped connection and a double-paid day. The floor is 16 characters and not `id`'s 1
 * because two tablets that both invent `"1"` collide in a table that never deletes, and the
 * second man's command comes back `duplicate` carrying somebody else's receipt.
 */
export const idempotencyKey = z.string().min(16).max(128)

/**
 * The tablet's own installation id. NOT `device.id` — that is a biometric terminal with a
 * serial and a poll interval (§1.3, A-15); this is a PWA install, generated on first run
 * and persisted BESIDE the outbox in the same durable store, so a cache eviction cannot
 * orphan a device from its own receipts.
 */
export const deviceClientId = z.string().min(8).max(128)

/** A free-text note on a signature. Deliberately not `reasonText`: a note is optional and a
 *  reason is mandatory, and collapsing the two is how «تعديل» became a reason code. */
const noteText = z.string().min(1).max(2000).nullable().default(null)

/**
 * §7.2's default: seven days before a cached slice is called stale. Configurable per the
 * PRD, and T-11 today hard-codes it as `const STALE_WINDOW_DAYS = 7` in the screen — which
 * means the customer changing it changes nothing until somebody redeploys the app. Every
 * response below carries the effective value so the tablet READS it rather than knows it.
 */
export const DEFAULT_STALENESS_WINDOW_DAYS = 7

/**
 * When the warning starts. §2.15 says T-11 warns as the age «approaches» the window **while
 * a connection still exists** — in town, before the drive, the only moment a warning is
 * actionable at all. «Approaching» had to become a number or it would have stayed a
 * sentence, and a sentence cannot render a badge or decide whether to offer the refresh.
 */
export const DEFAULT_STALENESS_WARNING_DAYS = 5

/* ------------------------------------------------------------------- row types */

/**
 * `sync_reference_slice` — what a tablet was given, and WHEN.
 *
 * `generated_at` is load-bearing three times over: it is the age T-11 renders, it is the
 * instant conflict detection measures a central edit against, and it is the input to the
 * staleness verdict. `roster_version_hash` is what makes the re-validation on sync a
 * COMPARISON rather than a hope — it separates «the roster moved under this capture» from
 * «the roster was always this and the supervisor typed something else».
 *
 * `payload_key` points at the object store rather than at a query, because a tablet must be
 * able to be handed exactly the bytes it was handed before; a slice re-derived from today's
 * tables is a different slice wearing the same id, and the whole of conflict detection
 * rests on the id meaning one fixed thing.
 */
export type SyncReferenceSliceRow = {
  id: string
  legal_entity_id: string
  site_id: string
  /** Null = the whole site. One supervisor covering four departments carries one slice. */
  department_id: string | null
  generated_at: string
  payload_key: string | null
  roster_version_hash: string
  employee_count: number
  covers_from: string
  covers_to: string
  /** The `device_client_id` this slice was cut for, when it was cut for one. */
  issued_to: string | null
}

/**
 * `sync_outbox_receipt` — one row per idempotency key, forever.
 *
 * THE RECEIPT IS WHAT CLEARS THE TABLET'S OUTBOX. Not an HTTP 200, and not a local guess:
 * the failure being designed against is a tablet that believed a reply it never received,
 * dropped the command, and drove back to Amman with a day that exists nowhere.
 *
 * `applied_at` is null on every result but `applied`, and `conflict_queued` additionally
 * carries no `attendance_record_id` — a conflict applied NOTHING. 0305's
 * `sync_outbox_receipt_conflict_applied_nothing` CHECK is what makes «never
 * last-writer-wins» impossible to violate quietly rather than merely discouraged: the row
 * that would record the violation cannot be written in the transaction that commits it.
 */
export type SyncOutboxReceiptRow = {
  idempotency_key: string
  device_client_id: string
  command_kind: SyncCommandKind
  /** When the server took the command, which is not when the supervisor typed it. */
  received_at: string
  applied_at: string | null
  result: SyncResult
  conflict_queue_item_id: string | null
  attendance_record_id: string | null
  daily_sheet_id: string | null
  /** The device's clock at capture. It travels with the receipt because «when did this
   *  happen» cannot be reconstructed from `received_at` three days later. */
  captured_at: string
  /** The slice it was captured against — «what did the man know», the second question
   *  always asked of an offline capture, and the one nobody can answer afterwards. */
  reference_slice_id: string | null
  rejection_reason: string | null
}

/**
 * `daily_sheet` — the piece of paper the site actually produces, one per (department, day).
 *
 * The client signature columns are phase 6's and are here in phase 3 on purpose: T-9 has to
 * render the second signature block as PENDING rather than as absent, because a printed
 * sheet with one signature block reads as a sheet that needs one signature.
 */
export type DailySheetRow = {
  id: string
  legal_entity_id: string
  site_id: string
  department_id: string
  sheet_date: string
  /** Null = the default layout. See `DailySheetPrintView.template`: nothing in phase 3's
   *  migrations is on the other end of this id. */
  template_id: string | null
  status: DailySheetStatus
  supervisor_signed_by: string | null
  supervisor_signed_at: string | null
  client_signed_by: string | null
  client_signed_at: string | null
  document_key: string | null
  note: string | null
  created_at: string
  updated_at: string
}

export const dailySheetRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  site_id: id,
  department_id: id,
  sheet_date: dateString,
  template_id: id.nullable(),
  status: dailySheetStatus,
  supervisor_signed_by: id.nullable(),
  supervisor_signed_at: instantString.nullable(),
  client_signed_by: id.nullable(),
  client_signed_at: instantString.nullable(),
  document_key: z.string().nullable(),
  note: z.string().nullable(),
  created_at: instantString,
  updated_at: instantString,
})

/* ------------------------------------------------------- GET /sync/reference-data */

/**
 * `GET /sync/reference-data?site=&department=&as_of=&covers_days=&device_client_id=&label=`.
 *
 * `covers_days` is not in the spec's API row, and the slice does not work without it. §1.3
 * gives `sync_reference_slice` a `covers_from`/`covers_to` RANGE, the API row offers only a
 * single `as_of`, and the entire premise is a tablet that will be out of contact for days:
 * a one-day slice means the supervisor who drove to Shidiya on Sunday has no roster for
 * Monday, and «degrade, never refuse» becomes «refuse on day two». Defaulted to 1, so the
 * single-day call the spec describes behaves exactly as written.
 *
 * `device_client_id` and `label` are PD-445: when the tablet's own install id
 * (`deviceClientId` above) is present, the route enrols it on first contact — one
 * `sync_device_client` row upserted in the caller's entity before the slice is cut — and the
 * fresh slice is `issued_to` that device; `label` names the tablet (1–120 chars) and is kept
 * from a later contact that omits it. Both optional: without `device_client_id` PD-306's
 * shape stands unchanged (`issued_to` null, no device row).
 */
export const syncReferenceDataQuerySchema = z.strictObject({
  site: id,
  /** Omitted = the whole site. */
  department: id.optional(),
  /** The first day the slice covers. Defaults server-side to today in Asia/Amman. */
  as_of: dateString.optional(),
  /** A URL carries only strings and `zodBody` does no coercion, so the int coerces HERE
   *  (PD-300, PD-294's rule — added under P3-T26 before the route was registered): a
   *  string of digits becomes `Number(v)`, anything else passes through for Zod to refuse. */
  covers_days: z.preprocess(
    (v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.int().min(1).max(31).default(1),
  ),
  /** PD-445: the tablet enrols on first contact when this is present; omitted keeps
   *  PD-306's shape (`issued_to` null, no `sync_device_client` row touched). */
  device_client_id: deviceClientId.optional(),
  /** PD-445: the tablet's label, 1–120 chars, kept on a later contact that omits it. */
  label: z.string().trim().min(1).max(120).optional(),
})
export type SyncReferenceDataQuery = z.infer<typeof syncReferenceDataQuerySchema>

/**
 * One employee in scope — the cohort T-10 lists. Enough to identify a man and no more: the
 * slice sits in a DISPOSABLE store on a tablet that leaves the compound, and §7's audit
 * rule treats person-identifying reads as events precisely because they travel.
 */
export type SliceEmployee = {
  person_id: string
  name_ar: string
  job_no: string
  job_title_ar: string | null
  /** The `ATTENDANCE_TYPES` union, not a bare string — the same correction `GridContractRow`
   *  makes, and for the same reason: T-10 indexes a tone map with this value. */
  attendance_type: AttendanceType
}

/**
 * The row unit is a CONTRACT, not a person (§2.12, BR-23). A man in two departments has two
 * contracts, two rosters and two independent days, and a slice keyed by person cannot
 * represent the second one at all.
 */
export type SliceContract = {
  employment_contract_id: string
  person_id: string
  department_id: string
  site_id: string
  department_name_ar: string
  /** Phase 2's assigned pattern over the covered range — what the suggestion came from,
   *  shown beside the row so «why does it say 12» is answerable with no network. */
  pattern_code: string | null
  pattern_name_ar?: string | null
  /**
   * §8: Cementra records daily totals with no clock times. The capture screen has to know
   * this BEFORE it renders a from-to editor the site cannot fill — and the tablet cannot
   * ask, which is why the site profile travels in the slice rather than being looked up.
   */
  times_unknown: boolean
}

/**
 * One (contract, date) of phase 2's walk with its suggestion already computed — and it is
 * `SuggestedFillRow`, the SAME shape `POST /attendance/suggest` returns online, because it
 * is the same `suggest(contract, date)` answering. A second offline shape for one
 * computation is a second place for «a 12-hour shift suggests 12, not 8» to be lost.
 *
 * `date` and `version` are the additions: the online endpoint is per-date and says so on its
 * envelope (`SuggestResponse.date`), while a slice covering a week has to carry the day on
 * the row — and see `version` below for why the second one is not optional.
 *
 * `suggested_seconds: null` IS AN ANSWER and the important one — §2.10 gives no suggestion
 * on a `راحة` or `عطلة رسمية` day. Offline it is even more load-bearing than in the grid:
 * T-10 pre-loads the fill, and a null quietly read as 0 pre-loads an absence.
 */
/**
 * `Omit<…, 'segments' | 'reason'>` IS A DELIBERATE RENAME, and WS-A wrote the first half of
 * this comment to be finished by WS-D. It has.
 *
 * `SuggestedFillRow` gained the two PD-673 R5 fields for `POST /attendance/suggest`, and the
 * sync slice would otherwise inherit them by intersection under the ONLINE names. WS-D took
 * that decision deliberately (R11, §14: «`manual_entry` payload = the segment shape; the
 * slice carries suggested segments»), and took it as a RENAME rather than an intersection:
 * the offline row says `suggested_segments`, so a client that reads the online field name
 * against an offline row gets `undefined` — «this surface has no such field» — instead of a
 * value whose version and freshness it was never told about.
 *
 * THE PRICE OF THE FIELD IS PAID IN ONE PLACE, ON PURPOSE. The whole slice is covered by
 * PD-306/PD-308's `roster_version_hash`, so a field ADDED to it changes the hash of every
 * already-queued command and makes an unplugged tablet reject work it performed correctly.
 * That is why the hash carries a VERSION, why the version is bumped here, and why a stored
 * slice under an older version is treated as «must refresh» rather than compared as if it
 * were equal (`sync.service.ts`'s `rosterHashVersion`, `ROSTER_VERSION_HASH_VERSION`). No
 * migration is involved: the version travels INSIDE the hash value, because `sync_reference_slice`
 * has no column for it and this lane does not add tables to a cut-over already in flight.
 *
 * THE OMISSION OF `reason` IS STILL DELIBERATE, and it is not an oversight. A refusal reason
 * (`window_length_mismatch`, `windows_disagree`, the rest of WS-A's closed list) answers «why
 * can the roster not name clocks»; T-10 shows a shift row, and a blank one reads as «nothing
 * to fill» — the right answer for a `راحة` day and a lie for a work day whose window
 * disagrees. `suggested_segments: null` below already says «nothing is proposed»; saying
 * WHICH of the ten reasons it is comes with the reason list WS-A wrote for the online row.
 */
export type SliceRosterDay = Omit<SuggestedFillRow, 'segments' | 'reason'> & {
  date: string
  /**
   * `attendance_record.version` for the `record_id` `SuggestedFillRow` already carries —
   * `null` exactly when that is, and for the same reason.
   *
   * IT IS WHAT MAKES AN OFFLINE ADJUSTMENT POSSIBLE AT ALL. §2.15 detects a conflict «by
   * `attendance_record.version`»; `GridCell.version` is on the grid for precisely this and
   * says so in its own comment — «the paste apply and the offline replay compare against
   * the same number». A tablet four and a half hours from a network has no other way to
   * have seen one, so without it `expected_version` is unanswerable offline and every
   * replayed adjustment applies blind: last-writer-wins on money-bearing data, the one
   * outcome §2.15 names and forbids. The slice is the read that feeds the write, exactly
   * as the grid is online.
   */
  version: number | null
  /**
   * WS-A's `suggestedSegmentsForDate` answer for THIS contract-day, under the offline name.
   *
   * `null` IS AN ANSWER, and it is the same answer the online row gives: the roster names no
   * clocks for this day. A rest day, a public holiday, a day with no shift type, a day whose
   * window length disagrees with `roster_seconds` and a day this person is not rostered all
   * answer `null`, and none of them is answered by an empty array.
   *
   * IT IS THE OFFLINE SEGMENT ARM'S ONLY SOURCE, which is what makes it load-bearing rather
   * than decorative: R11 makes the offline capture a segment write (§14's Sync row, and
   * `manual_entry`'s payload is the segment shape), so a supervisor working from a slice that
   * carried only a TOTAL would be typing a segment set with nothing in front of them — the
   * fabricated-hours failure the suggestion exists to prevent. T-10 has no other way to know
   * when the roster expects somebody to arrive.
   *
   * NOT DERIVED FROM `suggested_seconds`, and the two may disagree honestly: a boundary
   * half-day carries six suggested hours beside a window that cannot be expressed, so a row
   * can read `suggested_seconds: { seconds: 21600 }` and `suggested_segments: null` at once.
   * `suggest.service.ts:131-135` already says this in words and the rule is copied here
   * rather than re-derived, because two answers that agree by accident is the failure this
   * pair exists to make visible.
   */
  suggested_segments: readonly SuggestedSegment[] | null
  /**
   * PD-673 R9 / §12.1: is this contract-day FIXED-PAY EXEMPT, under the one dated, per-contract
   * predicate (`isFixedPayExempt`)? ADDITIVE, and the answer to «why is there nothing to fill
   * here».
   *
   * T-10 SHOWS IT, AND THE ROW IS GREYED. §12.1 names T-1/T-2/T-3/T-10 together: an exempt
   * contract-day is «معفى من البصمة» with nothing to fill and no suggestion offered. On T-1,
   * T-2 and T-3 that signal is `GridCell.contract_exempt`; the offline slice had no such field
   * until now, and `T10OfflineCapture.tsx` therefore passed a hard `contractExempt={false}` —
   * which is the honest-looking lie that greys out exactly the wrong rows. An exempt person who
   * is not rostered that day proposes nothing anyway, so «no proposal» cannot stand in for
   * «exempt», and neither can «no hours»: a tablet is holding a roster, not a payroll.
   *
   * IT IS NOT DERIVED FROM `suggested_segments`. An exempt contract-day may still carry roster
   * clocks (the roster rosters everybody), and a stray punch may have paired into a segment
   * that R9 keeps as evidence. The predicate is configuration — the person flag, the contract's
   * pay kind, the resolved `fingerprint_exempt_policy` on THAT date — and nothing about this
   * row's data can answer it.
   */
  contract_exempt: boolean
}

/**
 * Reason codes, cached because an offline adjustment cannot be filed without one and a
 * «mandatory reason» that degrades to free text offline is not mandatory. `applies_to` is
 * carried so the tablet can narrow the list: an absence reason offered on an overtime edit
 * is a reason code nobody can read back.
 */
export type SliceReasonCode = {
  id: string
  code: string
  name_ar: string
  applies_to: readonly string[]
  requires_note: boolean
}

/**
 * Approved leave per person-day. Without it the tablet marks an approved absence as غياب,
 * the supervisor signs it, and the correction arrives a month later inside a payroll
 * dispute — which is the exact sequence FR-ATT-7 was bought to stop.
 */
export type SliceLeaveDay = {
  person_id: string
  employment_contract_id: string | null
  date: string
  leave_type_id: string
  leave_type_name_ar: string
}

/**
 * `GET /sync/reference-data` — the slice, AND ITS OWN AGE.
 *
 * THE AGE IS ON THE RESPONSE BECAUSE THE TABLET'S CLOCK IS NOT EVIDENCE. A device that has
 * been off the network for ten days is a device whose clock nobody has checked for ten
 * days, and freshness derived from an unchecked clock is the single number deciding whether
 * a supervisor is shown a suggestion or a warning. `server_time` is here for the same
 * reason from the other direction: T-11 can show the drift instead of hiding it, and
 * `clock_drift` is already a `DEVICE_ALERT_KINDS` value for the terminals.
 *
 * THE STALENESS RULE, in full (§7.2, §2.15):
 *
 *   `stale` is the server's verdict AT `generated_at`. As days pass with no network the
 *   tablet recomputes it from `generated_at` + `staleness_window_days`, and that is the ONE
 *   local derivation this design permits — there is no server to ask, which is the premise.
 *
 *   PAST THE WINDOW, CAPTURE STILL WORKS, entirely. A refusal «sends the supervisor back to
 *   paper» (PRD §7.2, verbatim), and the four-and-a-half-hour drive means the refusal is
 *   discovered at the site and answerable nowhere.
 *
 *   WHAT DEGRADES: the suggested fill is rendered GREYED WITH ITS AGE and is NOT
 *   pre-applied — the supervisor types every number himself — and the record that results
 *   carries `stale_reference = true` with `source_flag = 'يدوي'` instead of `'مقترح'`. The
 *   staleness is ON THE RECORD, not only on the screen: a screen state is gone by the time
 *   payroll asks why a number is what it is, and `attendance_record.stale_reference` (0301)
 *   is still there.
 *
 *   ON SYNC, stale captures are RE-VALIDATED against the authoritative roster: the server
 *   re-walks `suggest(contract, entry_date)` and compares it to the `suggested_seconds` the
 *   device actually saw (carried on the command — see `syncCommandSchema`), and any
 *   disagreement raises a `stale_reference_disagreement` item rather than being trusted.
 *   Trusting it is how a roster change made in Amman is overwritten in silence by a cache
 *   from the week before.
 *
 *   T-11 WARNS AS THE AGE APPROACHES `warning_at_days` WHILE A CONNECTION STILL EXISTS,
 *   with a one-tap refresh. A staleness warning first shown at the site is a warning
 *   delivered to the one person who can do nothing about it.
 */
export type SyncReferenceSliceResponse = {
  reference_slice_id: string
  site_id: string
  department_id: string | null
  covers_from: string
  covers_to: string
  generated_at: string
  /**
   * PD-306's sha-256 over the canonical `roster_days`, with the RULE'S VERSION IN FRONT OF
   * IT: `'v<version>:<64 hex>'` — the spelling `approved_fingerprint` already uses on this
   * branch for the same reason. It is one string because that is what the column is, and the
   * version cannot be a second column: the value already has to travel to a device that holds
   * it in IndexedDB, and a hash whose rule changed underneath a stored copy is worse than no
   * hash at all.
   *
   * A device holding a value from an EARLIER version must treat it as «refresh me», never
   * as a hash it can compare against a new one: the two digests were taken over different
   * input lists, so equality between them is an accident and inequality says nothing. The
   * server applies the same rule to a capture (`processManualEntry`), which is what makes
   * R11's `suggested_segments` safe to add — WS-A's reason for withholding it
   * (`SliceRosterDay`'s own comment) was exactly that an unversioned change would make an
   * unplugged tablet reject work it performed correctly.
   */
  roster_version_hash: string

  /** The server's own now, so clock drift is visible rather than assumed away. */
  server_time: string
  /** The slice's age at the moment of this response — nonzero whenever an existing slice is
   *  re-served from `payload_key` rather than cut fresh. Integer seconds like every other
   *  duration in this system (CONVENTIONS §3, INV-5), never decimal days. */
  age: SecondsObject
  /** The same age in whole days, because the window, the badge and «عمر شريحة الروستر» on
   *  T-11 are all in days. One client-side division is one chance to disagree with the
   *  server about which side of the window a slice is on — the same argument that puts
   *  `hoursString` on a grid cell next to its seconds. */
  age_days: number
  /** The effective `staleness_window_days`: configuration, not a client constant. */
  staleness_window_days: number
  /** The age at which T-11 starts warning, while a connection still exists. */
  warning_at_days: number
  /** The server's verdict at `generated_at`; recomputed locally as days pass, see above. */
  stale: boolean

  employees: readonly SliceEmployee[]
  contracts: readonly SliceContract[]
  roster_days: readonly SliceRosterDay[]
  reason_codes: readonly SliceReasonCode[]
  leave_days: readonly SliceLeaveDay[]

  /**
   * INV-9 in its offline form. The slice is not a page of one list, so this is not a single
   * `total_row_count`; it is the count of every collection, computed server-side over the
   * full set, so the tablet can prove that the slice it STORED is the slice it was SENT.
   * A truncated cache is how a man silently stops appearing on his own department's sheet,
   * and IndexedDB under storage pressure truncates without raising anything.
   */
  counts: {
    employees: number
    contracts: number
    roster_days: number
    reason_codes: number
    leave_days: number
  }
}

/* -------------------------------------------------------------- POST /sync/outbox */

/**
 * `POST /daily-sheets/{id}/sign` — the supervisor's signature (FR-ATT-7), and THE ONE
 * COMMAND PAYLOAD THIS MODULE OWNS: `manual_entry` and `adjustment` reuse `record.ts`,
 * while the sheet is this file's own table. It is declared here, ahead of the command
 * union, because the outbox replays this exact body as a `sheet_sign`.
 *
 * There is NO `signed_at` here, and there must not be: online it is `now()`, offline it is
 * the command's `captured_at`. THOSE ARE NOT THE SAME GUARANTEE, and the difference is
 * stated rather than blurred — an offline `captured_at` IS an instant the device chose, and
 * that is precisely why the receipt keeps `received_at` beside it, why `signed_offline`
 * rides on the list row, and why the audit event records both (§2.15). What must never
 * exist is a THIRD instant this body could carry, chosen by a client that is online and has
 * the server's clock one round trip away.
 *
 * `signed_by` below is a claim of the same kind. The server resolves it against the
 * session's own legal entity, site and supervisor role BEFORE writing it: 0305 puts no
 * foreign key on `daily_sheet.supervisor_signed_by`, so this contract is the only place
 * that obligation is written down, and an unchecked id here is a signature attributed to a
 * man who never saw the sheet.
 *
 * The client representative's signature is phase 6's and is NOT this endpoint. 0305's
 * `daily_sheet_client_signed_needs_supervisor` CHECK keeps the order: the client cannot
 * sign a sheet the supervisor has not.
 */
export const signSheetSchema = z.strictObject({
  /**
   * Null = the session's own user. Present when a shared tablet is signed by someone other
   * than the account that will later replay the outbox — the normal case on a site with one
   * device and three shifts, and the reason this is a field rather than an inference.
   */
  signed_by: id.nullable().default(null),
  /** PD-652/655: destinations selected for the sheet's preparer-origin hand-over. */
  route: z.array(id).default([]),
  note: noteText,
})
export type SignSheetInput = z.input<typeof signSheetSchema>

/** Recent department dates whose daily sheet has not been signed by its preparer. */
export const unsignedSheetDaysQuerySchema = z.strictObject({
  department_id: id,
  through_date: dateString,
  days: z.preprocess((value) => value === undefined ? 7 : Number(value), z.int().min(1).max(31)),
})
export type UnsignedSheetDaysQuery = z.infer<typeof unsignedSheetDaysQuerySchema>
export const unsignedSheetDaysResponseSchema = z.strictObject({
  department_id: id,
  date_from: dateString,
  date_to: dateString,
  count: z.int().nonnegative(),
})
export type UnsignedSheetDaysResponse = z.infer<typeof unsignedSheetDaysResponseSchema>

/**
 * Which payload schema each command kind carries — a TABLE, for the same reason
 * `RESOLUTION_KINDS_BY_QUEUE_KIND` is one: `satisfies Record<SyncCommandKind, …>` turns
 * «somebody added a fourth kind to `enums.ts` and gave it no payload» into a compile error.
 * A fourth kind with no command behind it is not hypothetical — it is what the prototype
 * ships today (T-11's «بصمة يدوية», OB-4, which no endpoint accepts).
 *
 * WS-F: BOTH payload arms here are the LEGACY-parse shapes (`manualEntrySyncSchema`,
 * `adjustRecordSyncSchema`), not the HTTP ones. This map answers «what may a device still be
 * carrying», and study §23's risk row is explicit that a tablet holding a pre-cut-over
 * `seconds` command gets a parked `sync_conflict` and never a batch-level 400 — which is only
 * true if the envelope still PARSES the arm it is going to park. The online schemas
 * (`manualEntrySchema`, `adjustRecordSchema`) are the ones the writers on this build use.
 */
export const SYNC_COMMAND_PAYLOAD_SCHEMAS = {
  manual_entry: manualEntrySyncSchema,
  adjustment: adjustRecordSyncSchema,
  sheet_sign: signSheetSchema,
} as const satisfies Record<SyncCommandKind, z.ZodType>

/**
 * One command in the outbox, discriminated on `kind` — the same discipline as
 * `resolveResultSchema` in `identity.ts`, and worth more here, where this parser is the
 * last thing standing between a cache that survived an eviction and the payroll intake.
 *
 * `payload` IS THE ONLINE REQUEST BODY, unchanged. Everything beside it is what an online
 * call gets from somewhere the tablet has no access to:
 *
 *   `captured_at`         the clock. The server took the command on Friday; the supervisor
 *                         typed it on Tuesday. Both facts land on the record (§1.2), and
 *                         the audit event records both.
 *   `reference_slice_id`  the database. It names the instant the device's knowledge stopped,
 *                         which is the only input conflict detection and the staleness
 *                         re-validation have.
 *   the target fields     the URL. `PUT /attendance/{id}` and `POST /daily-sheets/{id}/sign`
 *                         address their subject in the path, and a command sitting in
 *                         IndexedDB has no path.
 */
export const syncCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    idempotency_key: idempotencyKey,
    kind: z.literal('manual_entry'),
    captured_at: instantString,
    reference_slice_id: id,
    /**
     * `suggested_seconds` and `accepted_suggestion` USED TO RIDE HERE, beside the payload.
     * PD-140 moved them INSIDE `manualEntrySchema`, because the online create path needed
     * exactly the same two facts and there was nowhere to put them: `POST /attendance/manual`
     * could not express «the supervisor accepted the suggestion» at all, and `'مقترح'` was
     * therefore unreachable except through this offline envelope — a desktop screen routed
     * through the PWA's surface, which is backwards (R-23).
     *
     * They are NOT declared in both places. Two statements of one number let the server
     * choose which one the operator meant, which is the hazard `adjustRecordSchema`'s own
     * superRefine refuses in words one file away. The rationale that used to live here still
     * holds and now sits on the payload's fields: §2.15's «re-validated against the
     * authoritative roster» needs TWO numbers — what the device's cached slice SHOWED, and
     * what a fresh `suggest(contract, entry_date)` walk answers on replay — because a
     * re-walk with nothing to compare against agrees with itself every time, which is the
     * failure dressed as a pass.
     *
     * The wrapping note also still holds: `SuggestedFillRow.suggested_seconds` is a raw
     * integer (the grid's one documented exception) while every duration crossing the wire
     * in a REQUEST is `{ seconds }` (CONVENTIONS §3, INV-5). The device wraps the integer
     * it cached; it does not convert it, and there is nothing here to round.
     */
    payload: manualEntrySyncSchema,
  }),
  z.strictObject({
    idempotency_key: idempotencyKey,
    kind: z.literal('adjustment'),
    captured_at: instantString,
    reference_slice_id: id,
    /**
     * The URL of `PUT /attendance/{id}`. The device holds it from the slice:
     * `SliceRosterDay` is a `SuggestedFillRow`, and that shape carries `record_id` for
     * every day of the range that already has a record. What still cannot be expressed is
     * an adjustment to a record THIS SAME OUTBOX is about to create — deliberately, because
     * chaining a correction onto an unsent capture is a second intention that belongs
     * inside the capture.
     */
    attendance_record_id: id,
    /**
     * `adjustRecordSchema.expected_version` is REQUIRED of every caller, online and
     * offline, and no envelope field here re-states it — a second declaration of the
     * conflict rule's one input is a second place for it to be relaxed. §2.15's «detected
     * by `attendance_record.version`» is a comparison and not a sentence because the
     * parser refuses the payload without the number.
     *
     * The device has it: `SliceRosterDay.version` travelled in the slice it captured
     * against, beside the `record_id` this command is addressed to. That is the whole
     * reason the slice carries a version at all — offline there is no grid cell to read it
     * off and no 409 to learn it from, and an adjustment with nothing to compare is
     * last-writer-wins on money-bearing data.
     */
    payload: adjustRecordSyncSchema,
  }),
  z.strictObject({
    idempotency_key: idempotencyKey,
    kind: z.literal('sheet_sign'),
    captured_at: instantString,
    reference_slice_id: id,
    /**
     * The URL of `POST /daily-sheets/{id}/sign`, resolved by identity instead: the sheet
     * the supervisor signed may not exist on the server at all — he built it from a cached
     * slice at a site with no network. `daily_sheet UNIQUE (department_id, sheet_date)` is
     * what makes this pair an identity rather than a search, and it is why the constraint
     * is on the department and the day rather than on a generated id.
     */
    department_id: id,
    sheet_date: dateString,
    /**
     * The signature INSTANT is the command's own `captured_at` — the moment the supervisor
     * signed, not the moment the tablet found a network four hours later — so
     * `signSheetSchema` has no time field and must not grow one.
     */
    payload: signSheetSchema,
  }),
])
export type SyncCommandInput = z.infer<typeof syncCommandSchema>

/**
 * `POST /sync/outbox {device_client_id, commands[]}` — the replay.
 *
 * COMMANDS APPLY IN ORDER, and the order is the array's. Two adjustments to one record
 * commute only by accident; a `sheet_sign` that overtook the entries it seals would lock a
 * sheet against its own contents. The device sends oldest-first, and an outbox larger than
 * the cap goes as several SEQUENTIAL requests — never in parallel, which would put the
 * ordering back in the hands of whichever TCP connection won.
 *
 * THE CONFLICT RULE, in full (§2.15, PRD §7.2, migration 0305):
 *
 *   THE SERVER IS AUTHORITATIVE. A tablet that captured Tuesday's hours against Monday's
 *   roster does not get to overwrite a correction somebody made centrally on Wednesday.
 *
 *   A CONFLICT IS the same person-day having been edited centrally since the slice's
 *   `generated_at`, DETECTED BY `attendance_record.version` — the column 0301's trigger
 *   bumps on every write so that no writer can forget to. The command's
 *   `reference_slice_id` supplies the instant; `payload.expected_version` supplies the
 *   value; the two together are why this is a check and not an assumption.
 *
 *   ON CONFLICT THE COMMAND IS NOT APPLIED. Not applied-and-flagged, not merged: the
 *   receipt is `conflict_queued`, `applied_at` and `attendance_record_id` stay null, and
 *   `sync_outbox_receipt_conflict_applied_nothing` refuses the row that would claim
 *   otherwise. The rest of the batch continues — one contested day does not cost the other
 *   455 men their week.
 *
 *   A `sync_conflict` REVIEW-QUEUE ITEM HOLDS BOTH VERSIONS in its `evidence` — the offline
 *   value with its `captured_at` and its actor, the server value with its `updated_at` and
 *   its actor, side by side — keyed by `subject_ref.idempotency_key` so a tablet replaying
 *   ten times over a bad connection raises ONE item. Its id returns to the device as
 *   `conflict_item_id`. It is settled through the normal queue actions with
 *   `resolution_kind ∈ {server_version_kept, offline_version_applied}`, audited, by a human.
 *
 *   LAST-WRITER-WINS IS PROHIBITED ON MONEY-BEARING DATA. Attendance hours are
 *   money-bearing: they become basic, overtime, an invoice line and a payslip. T-11's two
 *   local buttons («اعتماد المحلي» / «اعتماد الخادم») mutate local state only and are a
 *   UI-level last-writer-wins contradicting the rule the same screen quotes; wiring T-11
 *   means rendering the pair read-only and routing the decision to
 *   `POST /review-queue/{id}/resolve`.
 */
export const syncOutboxSchema = z.strictObject({
  device_client_id: deviceClientId,
  /**
   * Ordered oldest-first. Capped so one request cannot carry a month: a week of the 456-man
   * shutdown department is ~3,200 commands, which is several batches — and a batch that
   * half-applies on a timeout is recoverable only because every command in it is idempotent
   * by key, which is the property the cap is protecting rather than compromising.
   */
  commands: z.array(syncCommandSchema).min(1).max(1000),
})
export type SyncOutboxInput = z.infer<typeof syncOutboxSchema>

/**
 * One receipt, per key, as the replay returns it.
 *
 * The four `SyncResult` values are not interchangeable, and ALL FOUR CLEAR THE OUTBOX ROW:
 * `applied` wrote it, `duplicate` means a first receipt already exists and this attempt
 * wrote nothing, `conflict_queued` means a human now holds it, `rejected` means it will
 * never apply. A command left in the outbox after any receipt is a command the tablet will
 * send forever.
 */
export type SyncOutboxResult = {
  idempotency_key: string
  result: SyncResult
  /** The `attendance_record` written. Present only on `applied`, and only for
   *  `manual_entry` and `adjustment`. */
  record_id?: string
  /** The `daily_sheet` signed. Present only on an applied `sheet_sign`; 0305 gives it its
   *  own column because a sheet is not a record, and one field carrying two kinds of id is
   *  a field the first client to follow it gets wrong. */
  daily_sheet_id?: string
  /** The `sync_conflict` item holding both versions. Present iff `conflict_queued`. */
  conflict_item_id?: string
  /** Why the server refused: the BR-16 discretion ceiling with no override, a closed
   *  period, a contract that had ended before `entry_date`. Present iff `rejected`, and
   *  rendered on T-11 beside the command — a rejection the supervisor cannot read is a
   *  rejection he answers by sending it again. */
  rejection_reason?: string
}

/**
 * What `POST /sync/outbox` answers with.
 *
 * INV-9 applies to a replay exactly as to a list: the four counts account for every command
 * sent, computed server-side over the whole batch. A tablet reconciling `total_row_count`
 * against the number of commands it put on the wire is the only check that catches a batch
 * the server truncated, and a truncated batch is a lost day nobody is looking for.
 */
export type SyncOutboxReplayResponse = {
  device_client_id: string
  /** In the order the commands were sent, which is the order they were applied. */
  rows: readonly SyncOutboxResult[]
  total_row_count: number
  /**
   * Keyed by `SYNC_RESULTS` rather than by four hand-written keys, for the same reason
   * `by_status` below is a `Record<DailySheetStatus, …>`: a fifth result added to
   * `enums.ts` has to be a compile error here, not a count that quietly goes missing from
   * the reconciliation a tablet does before it clears its outbox.
   */
  totals: Record<SyncResult, number>
  /** The server's now, stamped once for the whole replay: T-11's «آخر مزامنة ناجحة» is a
   *  server instant reconciled against a local attempt log, not a device timestamp. */
  synced_at: string
  /** NOT optional. CONVENTIONS §4: every money-producing response carries one, and a replay
   *  that applied a manual entry IS the money — the same reason `AttendanceWriteResult` and
   *  `PasteApplyResponse` (the other bulk write path) both require it. */
  trace_id: string
}

/* -------------------------------------------------------------- GET /sync/status */

/**
 * `GET /sync/status?device_client_id=` — what the SERVER believes about this tablet.
 *
 * The device already knows its own outbox depth, its own replay progress and its own
 * attempt log, including the attempts the server never saw. This endpoint supplies only the
 * half the device cannot know, and T-11 renders the merge of the two.
 */
export const syncStatusQuerySchema = z.strictObject({
  device_client_id: deviceClientId,
  /** Only receipts at or after this instant — the tablet asks for what it missed rather
   *  than re-downloading a table that never deletes. */
  since: instantString.optional(),
  /** The status list follows the canonical page size and 1-based page contract. */
  ...pageQuerySchema.shape,
})
export type SyncStatusQuery = z.infer<typeof syncStatusQuerySchema>

/**
 * The status response: receipts, last sync, and every number on T-11 that is the server's
 * to answer.
 *
 * Of the screen's five KPIs, outbox depth and the progress bar are local by definition,
 * «تعارضات بانتظار المراجعة» and the staleness window are the server's, and
 * `last_synced_at` is both — the server's last accepted replay, reconciled against a local
 * log that also holds the attempt which never arrived. Carrying the slice's age here rather
 * than making the client re-fetch the slice is what lets the one-tap refresh decide whether
 * it needs to pull anything at all, over the connection that is about to be lost.
 */
export type SyncStatusResponse = {
  device_client_id: string
  /** Receipts, newest first. INV-9 counts over the whole history, not over the page. */
  rows: readonly SyncOutboxReceiptRow[]
  total_row_count: number
  /** The four `SYNC_RESULTS` counts, keyed by the enum and not restated, plus the one
   *  number that is not a receipt count at all. */
  totals: Record<SyncResult, number> & {
    /**
     * `sync_conflict` items from this device still `open` — «تعارضات بانتظار المراجعة». A
     * count of UNRESOLVED QUEUE ITEMS and not of receipts: a conflict outlives its receipt,
     * and the receipt count would go on rising as the conflicts are settled.
     */
    open_conflicts: number
  }
  /** The last replay this device completed, as the SERVER recorded it. Null for a tablet
   *  provisioned and never synced — a real state on day one, and one the screen renders as
   *  «لم تتم مزامنة» rather than as an epoch date. */
  last_synced_at: string | null
  server_time: string
  /**
   * The freshest slice issued to this device, with its age already computed — the same
   * numbers `SyncReferenceSliceResponse` carries, for the same reason: the tablet's clock
   * is not evidence. Null when the server has issued this device no slice.
   */
  latest_reference_slice: {
    reference_slice_id: string
    generated_at: string
    roster_version_hash: string
    covers_from: string
    covers_to: string
    age: SecondsObject
    age_days: number
    stale: boolean
  } | null
  staleness_window_days: number
  warning_at_days: number
}

/* ------------------------------------------------------------------ daily sheets */

/**
 * `GET /daily-sheets?department=&date=`.
 *
 * Every filter optional, and the data scope applied in the repository regardless
 * (CONVENTIONS §4) — a sheet list without a scope predicate is a list of other clients'
 * sites. `from_date`/`to_date` exist because T-9's client-representative flow opens on «the
 * sheets of last week», and a screen that can only ask for one day asks seven times.
 */
export const listDailySheetsQuerySchema = z
  .strictObject({
    /** Keep the source sheet set to sites assigned to this client. */
    client: id.optional(),
    department: id.optional(),
    site: id.optional(),
    /** One day — the spec's own `?date=`. Mutually exclusive with the range; see below. */
    date: dateString.optional(),
    from_date: dateString.optional(),
    to_date: dateString.optional(),
    status: dailySheetStatus.optional(),
    ...pageQuerySchema.shape,
  })
  .superRefine((query, ctx) => {
    // The same discipline `adjustRecordSchema` applies to `to_seconds` versus `in_at`/
    // `out_at`: two statements of one range let the server pick which the caller meant,
    // and a server that picks is a server whose answer cannot be predicted from the
    // request. A sheet list is the screen a client representative signs from — «the
    // sheets of last week» silently answered with one day is a signature missing six.
    if (
      query.date !== undefined &&
      (query.from_date !== undefined || query.to_date !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'send either date or from_date/to_date, never both — one range per request',
        path: ['date'],
      })
    }
    // `dateString` is `yyyy-MM-dd`, so this comparison is the calendar one.
    if (
      query.from_date !== undefined &&
      query.to_date !== undefined &&
      query.from_date > query.to_date
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'from_date must not be after to_date — an inverted range answers with an empty ' +
          'list, which reads as «no sheets» rather than as «you asked backwards»',
        path: ['to_date'],
      })
    }
  })
export type ListDailySheetsQuery = z.infer<typeof listDailySheetsQuerySchema>

/** `signSheetSchema` is declared with the outbox commands above, because the outbox replays
 *  it verbatim and a const cannot be referenced before it exists. */

/**
 * A sheet as the list renders it: the row plus the numbers T-2 and T-10 show on the card
 * without opening it. Computed server-side — the prototype's outbox cards derive headcount
 * and total hours in the browser from the rows they happen to hold.
 */
export type DailySheetListRow = DailySheetRow & {
  department_name_ar: string
  site_name_ar: string
  /** Contracts on the sheet. The row unit is a contract, not a person (§2.12). */
  headcount: number
  /** Σ payable seconds over the sheet. Integer seconds; the print view carries the display
   *  hours as strings beside them, and neither is derived from the other on the client. */
  actual: SecondsObject
  /** Absences, approved leave, out-of-roster days and alerts — what a supervisor scans for
   *  before he signs, and the count T-10 shows as «استثناءات». */
  exception_count: number
  /** Open review-queue items touching this (department, day). A sheet signed over an open
   *  `sync_conflict` is a signature on a number still under dispute. */
  open_queue_item_count: number
  /** True when the signature arrived as a replayed `sheet_sign`. T-11's history and the
   *  audit event both need it distinguishable from a signature made at a desk. */
  signed_offline: boolean
}

export const dailySheetListRowSchema = dailySheetRowSchema.extend({
  department_name_ar: z.string().min(1),
  site_name_ar: z.string().min(1),
  headcount: z.int().nonnegative(),
  actual: secondsObject,
  exception_count: z.int().nonnegative(),
  open_queue_item_count: z.int().nonnegative(),
  signed_offline: z.boolean(),
})

/** INV-9 over the whole filtered set, never over the page. */
export type ListDailySheetsResponse = {
  rows: readonly DailySheetListRow[]
  total_row_count: number
  totals: {
    /** Every status, always all four keys — a status absent from a count map reads as zero
     *  in one client and as «unknown» in the next. */
    by_status: Record<DailySheetStatus, number>
    headcount: number
    actual: SecondsObject
    exception_count: number
  }
  /** `totals.actual` is Σ payable seconds over the filtered set, which is money-bearing —
   *  the same reason `GridResponse` carries one. CONVENTIONS §4. */
  trace_id?: string
}

export const listDailySheetsResponseSchema = z.strictObject({
  rows: z.array(dailySheetListRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({
    by_status: z.strictObject({
      open: z.int().nonnegative(),
      supervisor_signed: z.int().nonnegative(),
      client_signed: z.int().nonnegative(),
      locked: z.int().nonnegative(),
    }),
    headcount: z.int().nonnegative(),
    actual: secondsObject,
    exception_count: z.int().nonnegative(),
  }),
  trace_id: z.string().optional(),
})

/**
 * ONE SEGMENT AS THE PAPER SEES IT — PD-673 R1 / study §14, §16, §20 (T-9).
 *
 * `GridCell.segments` (`grid.ts`) carries `AttendanceSegment`, whose `in_at`/`out_at` are ISO
 * INSTANTS in the Amman offset and which carries `pair_id`. NEITHER SURVIVES TO PAPER: a
 * printed row shows `HH:mm` wall clocks, and nothing on a sheet can be clicked, so a ULID on
 * the print view is a piece of database vocabulary printed in front of a client who is being
 * asked to sign it. This is the SAME segment with the two screen-specific fields replaced —
 * clocks composed server-side (`ammanClock()`), no id.
 *
 * `origin` IS `AttendanceSegment.origin` UNCHANGED (the closed list in `./enums.ts`), because
 * a segment's WHO-VOUCHED is exactly what the signed sheet exists to show: R1 says an origin
 * «is shown wherever the segment is shown», and the print view is one of those places. The
 * CLIENT turns the value into Arabic (`T09SignedSheet.tsx`) — the enum key is never rendered.
 *
 * ORDER IS THE SERVER'S: `loadEffectiveSegments` returns `ORDER BY in_at`, so a split day
 * prints 08:00–12:00 before 14:00–18:00 with no client sort.
 */
export type DailySheetPrintSegment = {
  /** Amman wall clock `HH:mm` — CONVENTIONS §3, never UTC and never an instant. */
  in_at: string
  out_at: string
  /** The one closed list (`./enums.ts`); never a server message and never an enum key on paper. */
  origin: SegmentOrigin
  /** PD-673 R1: a segment may cross midnight and may last up to 24 h. The paper says SO. */
  crosses_midnight: boolean
}

/**
 * One line of the printed sheet — the same four facts a `GridCell` carries (§2.12), plus
 * the from-to a piece of paper has room for and a grid cell does not.
 *
 * `hours` is INV-7's field: **`null` is no record and `'0'` is a recorded zero** (the grid's
 * Decimal rendering drops the trailing `.0`, PD-325). On paper that distinction is the
 * difference between «nobody checked» and «somebody checked and he was not there», and a
 * sheet that prints both as an empty cell is precisely the artefact FR-ATT-7 exists to
 * replace.
 *
 * `basic`, `ot_authorised`, `ot_unauthorised`, `rest` and `holiday` are phase 4's split and
 * are `null` until it lands — rendered «—», never 0.
 *
 * THEY ARE THE `GridTotals` NAMES AND NOT A SHORTER SET OF THIS PAYLOAD'S OWN. The footer
 * under these rows IS `GridTotals` (see `DailySheetPrintView.totals`), so a row that prints
 * one «overtime» beneath a footer that splits authorised from unauthorised is a sheet whose
 * columns cannot be added up to its own total — in front of the client representative who
 * is being asked to sign it. §5.3.8 prices the two differently and JPMC's rest-day shifts
 * are a bucket of their own (§2.17), which is why `rest` is a column here and not folded
 * into `basic`. `record.ts` and `grid.ts` already spell the five this way; a sixth spelling
 * on the one payload that gets printed is the spelling a client quotes back.
 *
 * T-9's prototype computes them in the browser from a nominal day; that computation is
 * deleted when this payload arrives, because a printed number the client invented is a
 * number somebody will be asked to defend in front of the client.
 *
 * ## The three clocks facts a printed row carries, and why the scalars are no longer enough
 *
 * `in_at`/`out_at`/`crosses_midnight` above are ONE pair — MIN in, MAX out (`daily-sheet.
 * service.ts`'s own LATERAL). On a SPLIT day that pair is not what happened: 08:00–12:00 and
 * 14:00–18:00 collapse into «08:00 – 18:00», a 10-hour stretch the supervisor never worked
 * and nobody may sign. `segments` (PD-673 R1, §16) is what the paper prints instead, one
 * line each; the scalars stay for the legacy rows and for the API's own consumers.
 *
 * ## `contract_exempt` (PD-673 R9)
 *
 * A fixed-pay exempt contract needs NO segments (§12.0), so it arrives on the sheet with no
 * record and no clocks — and before this field the only honest words the print view had for
 * it were the same blank cell an absent worker gets. An empty cell in a signed sheet is a
 * claim («nobody checked»), and for an exempt person it is a false one: the day was checked
 * and the answer is «this worker is not measured by the clock». So the sheet SAYS it.
 *
 * It is a predicate ANSWER, not a copy of the person flag: `fixedPayExemptVerdicts` is the
 * dated, per-contract one (§12.0's three clauses), and a person flagged exempt on a
 * `يوميات` contract prints `false` — they are attendance-based that day.
 */
export type DailySheetPrintRow = {
  employment_contract_id: string
  person_id: string
  job_no: string
  name_ar: string
  job_title_ar: string | null
  /** The tint vocabulary. Phase 4's `day_classification` owns it once it lands; phase 3
   *  derives it from the roster day and the record so the sheet never re-derives it. */
  kind: AttendanceDayKind
  hours: string | null
  basic: string | null
  ot_authorised: string | null
  ot_unauthorised: string | null
  rest: string | null
  holiday: string | null
  /** Wall-clock `HH:mm`. Null on a totals-only site (`times_unknown`) and on an absence, and
   *  the sheet says WHICH — an empty pair with no explanation reads as data that went
   *  missing. */
  in_at: string | null
  out_at: string | null
  /** BR-5: a night shift is one record on the day it started. The sheet marks the crossing
   *  rather than printing six hours on the wrong day's paper. */
  crosses_midnight: boolean
  /**
   * THE DAY'S EFFECTIVE SEGMENTS, in the order they happened (`loadEffectiveSegments`, §14).
   *
   * Empty on a legacy totals-only day (`times_unknown`, R4 — «بلا أوقات») and on an absence,
   * and `[]` on a fixed-pay exempt contract (R9, `contract_exempt` below). A FIELD rather
   * than a convenience, because the three questions the sheet must answer are «what hours
   * happened», «does this day have segments at all» and «is this one of the exempt rows» —
   * and on a SPLIT DAY the first question has more than one answer. See
   * `DailySheetPrintSegment` for why the clocks are `HH:mm` here and ISO instants on
   * `GridCell.segments`.
   */
  segments: readonly DailySheetPrintSegment[]
  /**
   * PD-673 R9 — this contract passed the §12.0 fixed-pay-exempt predicate on this date. It
   * is FALSE for a person flagged exempt on a non-monthly contract (§12.0b: attendance-based
   * until the data is corrected), so it is a per-CONTRACT-DAY answer, never a copy of
   * `person.fingerprint_exempt`.
   */
  contract_exempt: boolean
  /** Solid آلي · dashed يدوي · dotted مقترح · double مرحّل (FR-ATT-11), printed as a legend
   *  entry: a client representative signing a sheet is entitled to see which hours a machine
   *  recorded and which a supervisor typed. */
  source: SourceFlag | null
  /** §2.8's corner mark: any adjustment of kind ≠ `grace`. Grace is automatic and adds no
   *  hours, and marking it would put a triangle on every late arrival in the corpus. */
  adjusted: boolean
  out_of_roster: boolean
  /** Captured offline against a slice past the window. The disclosure belongs on the paper
   *  and not only in the database — the man signing is being asked to vouch for it. */
  stale_reference: boolean
  note: string | null
  /** So the print view links back to the record for anyone reading it on a screen. */
  record_id: string | null
}

/**
 * One signature block. `signed_at === null` IS the pending state: there is no `pending`
 * literal, because 0305 ties `*_signed_by` and `*_signed_at` together with a CHECK and a
 * third vocabulary would be a third thing to keep in step with them.
 */
export type DailySheetSignature = {
  party: 'supervisor' | 'client'
  signed_by: string | null
  signed_by_name_ar: string | null
  /** The title printed under the name — «مشرف موقع — تجوال», «ممثل العميل المفوَّض». */
  signed_by_title_ar: string | null
  signed_at: string | null
}

/**
 * `GET /daily-sheets/{id}/print` — the print-ready HTML view's payload.
 *
 * PDF rendering is phase 8 (Playwright); this ships as a print view, per the spec's own
 * deviation table. `template` is the client's layout — JPMC's sheet is not Phosphate's —
 * and `null` is the default one.
 *
 * BOTH SIGNATURE BLOCKS ARE ALWAYS PRESENT, and throughout phase 3 the client one always
 * has `signed_at: null`. It renders PENDING — the dashed rule, «بانتظار التوقيع» — because
 * a sheet printed with one signature block reads as a sheet that needs one signature, and
 * this sheet needs two. Phase 6's portal fills the second and nothing about this shape
 * changes when it does, which is the whole reason for shipping the empty block now.
 */
export type DailySheetPrintView = {
  sheet: DailySheetRow
  /** `daily_sheet.template_id`, resolved. Null = the default layout. */
  template: { id: string; name_ar: string } | null
  client: { id: string; name_ar: string }
  site: { id: string; name_ar: string }
  department: { id: string; name_ar: string }
  rows: readonly DailySheetPrintRow[]
  /** INV-9 over the department's whole day, not over what fitted on the page: a printed
   *  sheet is paginated and its footer total must not be. */
  total_row_count: number
  /**
   * The same seven quantities as the grid's footer (`GridTotals`), computed by the same
   * server over the same records — because the sheet a client signs and the grid an
   * engineer reads must not be able to disagree about the day, and they will the moment
   * two payloads compute it twice.
   */
  totals: GridTotals & {
    headcount_present: number
    absent_count: number
    exception_count: number
  }
  signatures: {
    supervisor: DailySheetSignature
    /** Phase 6's. Pending throughout phase 3 — see above. */
    client: DailySheetSignature
  }
  /** When the view was rendered, printed in the footer: a sheet printed before a correction
   *  and the same sheet reprinted after it are two different pieces of paper, and once they
   *  are both on a desk this line is the only thing that tells them apart. */
  generated_at: string
  trace_id?: string
}
