import { z } from 'zod'
import { dateString, id, periodString, reasonText } from '../common.js'
import type { AttendanceType, SecondsObject } from '../common.js'
import type { ClassificationCoverage } from '../classification/coverage.js'
import { pageQuerySchema } from '../pagination.js'
import type { RosterDaySource } from '../rostering/projection.js'
import type { AttendanceSegment, SuggestedSegment } from './segment.js'
import type { SuggestedSegmentNullReason } from './enums.js'
import type {
  AttendanceDayKind,
  PasteRowStatus,
  QueueKind,
  QueueSeverity,
  SourceFlag,
} from './enums.js'

/**
 * T-1's monthly grid, the paste diff, the suggested fill, and the two comparison
 * views (T-13, T-14). Spec §2.10, §2.12, §2.17 and the §4 API rows.
 *
 * THE PAYLOAD EXISTS TO EMPTY THE SCREEN OF ARITHMETIC. The 871-line prototype
 * computes, in the browser, over the rows it happens to be rendering: every row
 * total, every person total, every day column total, the four KPI numbers, the
 * >16 h / >24 h person-day alerts, the locked columns, المطلوب, the BR-5a
 * midnight split, the Ctrl+D suggestion, and — worst — the §5.3.8 split of hours
 * into authorised and unauthorised overtime, which is phase 4's job and is not a
 * thing a screen may decide. Its own footer text already claims «محسوب مركزياً
 * (PRD-INV-9)» while it is doing the opposite. Every field below exists so that a
 * specific `useMemo` can be deleted, and the comment on it says which:
 *
 *   `overrides` / `effectiveCell`  → the cells arrive from the server; a write
 *                                    INVALIDATES AND REFETCHES and never patches a
 *                                    cell in place, because a write moves facts the
 *                                    client cannot recompute (a typed 0 on a work
 *                                    day may become `غياب`; accepting an
 *                                    out-of-roster day changes payability).
 *   `rowTotals` / `sumTotals`      → `GridContractRow.totals`, `GridPersonGroup.totals`
 *   `dayTotals`                    → `GridResponse.column_totals`
 *   `totalActualAll` / `groupsWithAlerts` / the two count KPIs
 *                                  → `GridResponse.totals`, `total_row_count`,
 *                                    `total_person_count`, `groups_with_alerts`
 *   the `alerts16` / `alerts24` loop → `GridPersonGroup.alerts` (§2.9 sums over ALL
 *                                    contracts and statements of the person, including
 *                                    ones this department's filter hides — the client
 *                                    cannot see them and its answer is therefore wrong,
 *                                    not merely duplicated)
 *   `columnLocked(day)`            → `GridResponse.locked_days`
 *   the 50/50 BR-5a halving in the tooltip → `GridCell.midnight_split`
 *   `buildGridRows` and the whole seed-data fallback → this response
 *
 * WHAT STAYS IN THE CLIENT: the density metrics, the focus model, F2/Enter/Tab/
 * arrows/Ctrl+D, the tint and underline lookup tables (they key off the enums in
 * `./enums.js`), and the diff dialog's rendering. Presentation, and nothing else.
 *
 * HOURS ARE STRINGS HERE AND ONLY HERE. Durations cross the wire as integer
 * `{ seconds }` everywhere else in this system (CONVENTIONS §3, `secondsObject`);
 * spec §4 makes the grid the exception — «hours are strings with 1 dp or null» —
 * and `hoursString` in `./enums.js` is that primitive. The reason is 14,136 cells:
 * a client-side seconds→hours conversion is 14,136 chances to round differently
 * from the totals footer above it, and `lint:money` exists because that class of
 * arithmetic is how the previous vendor's numbers drifted.
 *
 * THE ONE DECIMAL PLACE IS A SERVER OBLIGATION AND NOTHING HERE ENFORCES IT. Every
 * hours field below is a plain `string` on a plain TS response type, which validates
 * nothing, and `hoursString`'s regex is `^\d+(\.\d)?$` — it accepts «11» and «0» as
 * readily as «11.5» and «0.0». So the same recorded zero can reach a cell as «0» from
 * one query and «0.0» from another, which is INV-7's ambiguity arriving through the
 * back door. Until that regex is tightened to `^\d+\.\d$` the guarantee lives in the
 * grid service and its test; this paragraph records what is owed, it does not describe
 * something the types do.
 *
 * A SIGNED duration is the one thing `hoursString` cannot carry (its regex has no
 * minus sign), so the deviations in T-13 and T-14 cross as `{ seconds }` — the only
 * DURATION shape in this package that can be negative (`moneyString` takes a sign too,
 * but no duration other than `secondsObject` does). That asymmetry is deliberate and is
 * flagged here rather than papered over with a `direction` field.
 */

/* ------------------------------------------------------------------ T-1 · the grid */

/**
 * `GET /attendance/grid?department=&period=`.
 *
 * ONE DEPARTMENT AT A TIME, deliberately. §7.1 measures first paint at 456 × 31 =
 * 14,136 cells, which is one shutdown department; a site-wide grid is a different
 * screen with a different budget and is not this one. The prototype's «القسم = الكل»
 * option therefore has no server behind it (see the handoff note) — a filter that
 * silently returns a truncated grid is worse than one that is not offered.
 *
 * There is NO cursor and NO page size, and that absence is load-bearing: virtualization
 * is a rendering technique (TanStack virtualizer over the flat group/row list), not a
 * pagination scheme, and INV-9's totals are over the full set anyway. A paged grid
 * would put a second, smaller truth on screen beside the totals.
 */
export const gridQuerySchema = z.strictObject({
  department: id,
  period: periodString,
  /**
   * The prototype's «الاستثناءات فقط» checkbox, moved server-side where it belongs:
   * the predicate reads out-of-roster days, absences, adjustments, unauthorised
   * overtime and the person-day alerts, and the last of those is invisible to the
   * client (§2.9). Filtering narrows the ROWS; it never narrows the totals, which
   * stay over the full department (INV-9).
   */
  exceptions_only: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
})
export type GridQuery = z.infer<typeof gridQuerySchema>

/**
 * One day of one contract. PRD §6.4.1's four facts, in their precedence order, plus
 * the six a write path needs — `record_id`, `version`, `locked`, `out_of_roster`,
 * `out_of_roster_accepted_at`, `times_unknown`.
 *
 * The four facts occupy four different visual channels and never compete:
 *   1. `hours`            the value      — the cell's text
 *   2. `kind`             the tint       — the background
 *   3. `adjusted`         the corner mark
 *   4. `source`           the underline
 *
 * `cells` is DENSE — one entry per day of the month, index 0 = day 1 — because the
 * client indexes by `day - 1`, the column totals align by position, and a paste block
 * is matched BY POSITION. A sparse array would silently shift a man's month by a day.
 */
export type GridCell = {
  day: number
  date: string
  /**
   * FACT 1, and PRD-INV-7 lives in this one field: `null` is NO RECORD AT ALL and
   * `"0.0"` is a recorded zero-hour day. They are different answers to «did this man
   * work?» — the first says nobody knows, the second says somebody checked. The grid
   * renders nothing for `null` and «0.0» in grey for the zero, every count predicate
   * reads row existence and `kind` rather than the number, and the DB says the same
   * thing (no row vs. `payable_seconds = 0`, 0301). A payload that mapped `null` to 0
   * would erase the distinction the whole schema was built to keep.
   *
   * This is `payable_seconds` rendered — device seconds after the rounding rule and
   * the adjustment chain (§2.8) — never `device_seconds`. The exact seconds are NOT
   * on the cell: they are one field behind `record_id`, and shipping them 14,136
   * times would invite exactly the client-side arithmetic this payload exists to end.
   */
  hours: string | null
  /**
   * FACT 2, the tint. Phase 4's `day_classification` owns it from the moment it
   * lands; phase 3 derives it from the roster day and the record and returns it here
   * so no client re-derives a classification from `hours`.
   */
  kind: AttendanceDayKind
  /**
   * FACT 3, the corner mark. A fact about the ADJUSTMENT CHAIN, not about who typed
   * the value: §2.8 — «the corner mark renders when any adjustment of kind ≠ grace
   * exists». Grace is automatic, adds no hours (`from_seconds = to_seconds`, by CHECK
   * in 0301) and must NOT mark the cell, or every late arrival in the corpus grows a
   * triangle and the mark stops meaning anything. The prototype's editor sets this
   * itself on every commit; it may not — the server computes it.
   */
  adjusted: boolean
  /** True when the record has a correction, repair, or discretion adjustment. */
  corrected: boolean
  /**
   * FACT 4, the underline: solid آلي · dashed يدوي · dotted مقترح · double مرحّل (FR-ATT-11).
   *
   * `null` EXACTLY WHEN `record_id` IS, and for the reason `hours` is: `source_flag` is
   * `NOT NULL` on a ROW (0301) and a blank cell has no row (INV-7). A non-nullable field
   * here would oblige the server to name a source for a day nobody recorded, and the
   * underline lookup would draw a solid «آلي» beneath an empty cell — a claim that the
   * machine said something about a day it said nothing about. `PersonMonthDayCell.source`
   * in `./record.js` is `SourceFlag | null` for the same reason, and T-1 and T-4 must not
   * disagree about one day of one contract.
   */
  source: SourceFlag | null
  /**
   * BR-5. A night shift is ONE record on the day it started and renders once, on that
   * day, with the crescent marker — including across month end (ناجح, 31-07 17:44 →
   * 01-08 06:00, is a July record). Without this flag the last row of a month and the
   * first row of the next both look like ordinary days and the hours appear twice.
   */
  crosses_midnight: boolean
  /**
   * DS-59. TWO SOURCES, AND THEY ARE NOT THE SAME LOCK: the column is locked when the
   * period is closed (`GridResponse.locked_days`), and a single cell is locked when
   * its own sheet has been signed (§5, T-2: after signing, the sheet is DS-59 locked) —
   * that is the ONLY cell lock in phase 3 (PD-143; the «record has left `captured`» clause
   * that used to stand here was PD-143's overturned reading, PD-244). So a cell can be locked in an open column, and
   * the header must read `locked_days` while the cell reads this. The prototype
   * derives both from one hardcoded expression and reads neither.
   */
  locked: boolean
  /**
   * FR-ATT-6 / §2.10. A record on a date no `work` pattern day covers. It is EVIDENCE
   * the moment it is captured — never suppressed, never auto-counted — and becomes
   * payable hours only once a supervisor makes the positive decision below.
   */
  out_of_roster: boolean
  /**
   * §5.3.8(1) and 0301's `out_of_roster_accepted_by/at`. `null` on an out-of-roster
   * cell is the THIRD STATE the prototype cannot represent: captured, visible, and not
   * accepted. Distinguishing it from «accepted» is the entire reason the two columns
   * exist, and T-1 renders the accept action against this field (violet-50 either way,
   * dimmed until it is set).
   */
  out_of_roster_accepted_at: string | null
  /**
   * The record behind the cell, or `null` — which is exactly the blank case, and is
   * how the F2 editor knows which write it is making: no record → `POST
   * /attendance/manual` (a new from-to entry, `source_flag = يدوي`); a record → `PUT
   * /attendance/{id}` (an adjustment with a kind, a reason and a note). The prototype
   * conflates them and stamps `adjusted: true` on both.
   */
  record_id: string | null
  /**
   * §2.15's optimistic concurrency — 0301's `attendance_record.version`, bumped by the
   * trigger and by no writer (PD-111). `null` with `record_id`.
   *
   * IT IS HERE BECAUSE THIS CELL IS THE READ THAT FEEDS THE WRITE. `adjustRecordSchema`
   * (`./record.js`) accepts `expected_version` precisely so the caller can send back the
   * version it saw, and `AttendanceRecordExistsDetails` carries it on the 409 for the same
   * reason. A grid payload that omits it leaves T-1's F2 editor with nothing to send, and
   * an edit with no `expected_version` is last-writer-wins on money-bearing data — the one
   * outcome §2.15 names and forbids. The paste apply and the offline replay compare against
   * the same number, so this is not a desktop-only convenience.
   */
  version: number | null
  /**
   * §2.10, kept on the record (`suggested_seconds`, 0301) even after the value is
   * edited, so the diff and the corner mark can still say what the roster expected.
   * `null` on rest days and public holidays — «no suggestion» is an answer, and it is
   * why Ctrl+D must skip those days instead of filling them with a nominal 8.
   */
  suggested_hours: string | null
  /**
   * Spec §8. A totals-only site (Cementra) records a day sum with no clock times. The
   * concurrency and geographic checks degrade to the day sum on these rows AND SAY SO,
   * and — the part T-1 cares about — the F2 editor's from-to fields are impossible
   * here (PD-12 has no times to capture), so the cell must be able to tell the editor
   * to fall back before the user has typed anything.
   */
  times_unknown: boolean
  /**
   * BR-5a, phase 4. `null` until it lands, and the tooltip says «التفصيل الكامل في
   * التتبّع» rather than inventing one. The prototype currently HALVES the cell's hours
   * 50/50 when the next day is a public holiday and prints that as if it were the
   * split — a fabricated number in a tooltip beside a real one.
   */
  midnight_split: GridMidnightSplit | null
  /** The adjustment's or the manual entry's note, for the tooltip. */
  note: string | null
  /**
   * PD-673 R1, study §14: the day's EFFECTIVE segments, in the order they happened
   * (`in_at` ascending, then `pair_id`, so a split shift is stable across reads).
   *
   * EFFECTIVE, AND ONLY EFFECTIVE: attributed to THIS contract on THIS `entry_date`, not
   * superseded, and (from WS-B) not held by a `segment_conflict`. A superseded pair and a
   * held device segment are EVIDENCE (R2: «no path deletes a `punch_pair`… the superseded
   * segment and its events stay readable as evidence») and they are deliberately NOT on the
   * cell — a cell that listed them beside the effective ones would show a supervisor two
   * shifts and one set of hours, and the hours would be the sum of one of them. The
   * superseded ones are on T-4 behind `include_superseded=true` (study §14: «plus the
   * superseded evidence on demand»), which is the drawer, not the grid.
   *
   * `[]` ON A BLANK CELL, NOT `null`. It is an empty LIST rather than a null because the
   * question «does this day have segments?» and the question «does this day have a
   * record?» are different, and `record_id` already answers the second: INV-7 lives in
   * `hours` (`null` = no record, `"0.0"` = a recorded zero) and this field must not
   * blur it. A legacy totals-only day has a record, a `hours` string and NO segments —
   * an empty list there is the truth, and it is exactly what tells the F2 editor it is on
   * a `times_unknown` cell with no clocks to edit (PD-126's totals-only sites).
   */
  segments: readonly AttendanceSegment[]
  /**
   * `segments.length`, and it is a FIELD rather than a convenience because the grid is
   * DENSE: 14,136 cells carry a `segments` array, and a client that has to call `.length`
   * on a possibly-absent array to decide whether to draw the `08:00–12:00 · 14:00–18:00`
   * row is a client that will eventually draw an empty row on a blank day (§16: a day can
   * hold several complete segments, and a split day is ORDINARY, not an exception). It is
   * denormalised on purpose: one integer beside one array costs nothing and removes a
   * branch from the render path of every cell on the screen.
   */
  segment_count: number
  /**
   * PD-673 R1 / study §14: THE PERSON-DAY HAS AN OPEN `unpaired_punch` OR `orphan_out` for
   * this date — evidence that is not a segment and not paid (R6).
   *
   * IT IS TRUE ON A CELL WITH NO SEGMENTS, which is the whole point: a lone IN at 06:00 is
   * the day a supervisor has to open T-6 for, and a grid that renders it as an ordinary
   * blank has hidden the one day on the row that cannot close itself. It is also true when
   * effective segments DO exist, because the two can coexist (§15: a device segment held by
   * an open `segment_conflict` leaves the approved segments and payable unchanged) — so
   * this is NOT derivable from `segments.length` and is not the negation of anything on the
   * cell.
   *
   * GRANULARITY IS THE PERSON-DAY, and honestly so. `review_queue_item.subject_ref` for
   * these two kinds carries ONLY `{ punch_event_id }` (`queue.ts:95-98`, written by
   * `pairing.service.ts:384, :400`); the item names no contract, and `punch_event` itself
   * has no contract column. So the predicate joins the item to its punch and matches
   * `person_id` + `entry_date_provisional` — the same two-branch `UNION` `day-facts.ts`'s
   * `loadHoldingItems` already uses (`day-facts.ts:224-237`), so T-1 and T-4 can never
   * disagree about whether a person-day is held. A man with two contracts on a date sees
   * the flag on both rows; that is the true answer, because the repair belongs to him and
   * not to a contract.
   */
  has_open_evidence: boolean
  /**
   * PD-673 R9 / study §12.1 and §14: THIS CONTRACT IS FINGERPRINT-EXEMPT ON THIS DAY, so the
   * cell reads «معفى من البصمة» with nothing to fill (§12.1: T-1/T-2/T-3/T-10 show exempt rows
   * that way, and Ctrl+D skips them because «no suggestion» is the answer there, not a nominal
   * 8 to fill down the column).
   *
   * IT IS THE ONE DATED, PER-CONTRACT PREDICATE — `isFixedPayExempt(contract, date)`, read from
   * `facts/fixed-pay-exempt.ts` and from nowhere else. NOT `person.fingerprint_exempt`, which is
   * an UNDATED person flag that 16 people in dev carry while their resolved policy still pays
   * from classified attendance (`packages/contracts/src/rules/templates/fingerprint_exempt_policy.ts`
   * defaults to `standard`): a grid that read the flag would label five `يوميات` workers exempt
   * when their pay is attendance-based (§12.0, §12.0b). The pay-kind clause matters just as
   * much — a flagged person on a `daily` contract is a CONFIGURATION CONFLICT and is attendance-
   * based until the data is fixed.
   *
   * PER CONTRACT, NOT PER PERSON (§12.0), which is why it sits on a CONTRACT row's cell rather
   * than on the person group: one man holding a `شهري` and a `يوميات` employment sees the flag
   * on the first row and not on the second, and both rows are his. `has_open_evidence` is the
   * opposite grain and says so on its own comment — the repair belongs to the man, the
   * exemption belongs to the engagement.
   *
   * PER DAY, NOT PER ROW, because the resolved `fingerprint_exempt_policy` is DATED: a contract
   * that becomes exempt mid-month, or stops being exempt when a rule is retired, has a row whose
   * days genuinely disagree with each other, and a row-level flag would have to be either the
   * first day or the last (the roster-mismatch detector's `exemptAllMonth` is that reduction,
   * made deliberately, at `roster-mismatch-detector.job.ts:63-64`).
   *
   * IT IS NOT DERIVABLE FROM ANYTHING ELSE ON THE CELL, and the combination is the point (R9):
   * an exempt day carries `contract_exempt: true` TOGETHER WITH `hours: null`, `record_id: null`,
   * `segments: []` and no suggestion — «nothing is created to compensate for a missing punch»,
   * so a blank cell on an exempt row is CORRECT rather than missing. A cell that had to infer
   * the flag from the absence of hours would also call every rest day and every not-yet-worked
   * day exempt. The reverse is true as well: real punches the exempt person made still arrive as
   * evidence (§12.1, R2), so `segments` may be non-empty under a `true` flag without contradicting
   * it — the exemption is about what is REQUIRED and PRICED, never about hiding what happened.
   *
   * ADDITIVE, AND THE GRID READ HAS NO RUNTIME SCHEMA TO BREAK. Every Zod schema in this file
   * sits on a REQUEST (`gridQuerySchema`, `pasteSchema`, `applyPasteSchema`), and the response
   * types are plain TS — the header paragraph above says exactly that («a plain `string` on a
   * plain TS response type, which validates nothing»), so there is no `gridCellSchema` entry
   * here to carry a `.default(false)`, and a payload written before this field simply does not
   * have the key. Nothing parses a response on the way out, so adding it cannot make an older
   * body fail to parse; the readers that must tolerate its ABSENCE are the client's, and the
   * cell never has to guess: the server that builds it always writes the boolean.
   */
  contract_exempt: boolean
}

/** The BR-5a division of one crossing shift between the two days it touches (phase 4). */
export type GridMidnightSplit = {
  /** The public-holiday side of midnight. */
  holiday_hours: string
  /** The ordinary side. */
  basic_hours: string
  /** The day the holiday half falls on — the reason the split exists at all. */
  holiday_date: string
}

/**
 * The seven totals of PRD §6.4.1's `TOTALS_COLS`, in render order. One shape at all
 * three levels — contract row, person group, whole department — because they are the
 * same quantities over different sets and a second shape is a second rounding rule.
 *
 * SIX OF THE SEVEN ARE NULLABLE, AND THE UI RENDERS «—», NEVER 0. §2.12 is explicit:
 * basic / OT / rest / holiday come from phase 4's classification and are `null` until
 * it lands. A zero would be a claim — «this man earned no overtime» — where the truth
 * is «nothing has classified this month yet», and a payroll reviewer cannot tell those
 * apart once they are both `0`. The prototype has no null path at all: it computes
 * them itself, which is how a screen came to re-implement §5.3.8's authorised /
 * unauthorised split in a `useMemo`. `matloub` is the sixth, nullable for a different
 * reason given on the field. Only `actual` — the quantity this phase computes — is
 * always a number.
 */
export type GridTotals = {
  /** Σ payable hours over the set. Always present — this phase computes it. */
  actual: string
  /**
   * المطلوب: phase 2's `RequiredHours` projection (PH-excluded, the FR-ROS-4 absence
   * reduction applied), rendered. READ-ONLY BY CONSTRUCTION — CONVENTIONS §4 forbids a
   * write path to a projection and INV-2 forbids the stored column names it would need;
   * this field is the projection's value passing through, and no request body in this
   * package accepts it. It is the same quantity `GET /required-hours` returns as
   * `{ seconds }`; the grid carries the display string for the reason at the top of
   * this file.
   *
   * `null` WHEN NO ASSIGNMENT SEGMENT COVERS THE PERIOD, and that is not the same as
   * zero required hours. `PersonMonthTotals.required` (`./record.js`) is nullable for
   * exactly this and says why — «a real answer (`BreakdownEntry.source = 'none'`) and
   * not a zero» — and `GridContractRow.pattern_code` is already nullable, so the row
   * that produces this null exists in the type beside it. A non-nullable `matloub`
   * would print «0.0 مطلوب» against a man nobody has rostered, which reads as a
   * finished answer and is the same blank-versus-zero error INV-7 covers on the cells.
   */
  matloub: string | null
  /** Phase 4. Hours below the nominal shift length. */
  basic: string | null
  /** Phase 4, §5.3.8: overtime a `تفويض` covers. */
  ot_authorised: string | null
  /** Phase 4, §5.3.8: overtime nothing covers yet — recorded, priced, and not hidden. */
  ot_unauthorised: string | null
  /** Phase 4. Hours worked on `راحة` and `جمعة` days. */
  rest: string | null
  /** Phase 4. Hours worked on `عطلة رسمية` days. */
  holiday: string | null
}

/** A row is a CONTRACT, not a person (PRD §6.4.1) — a man with two contracts has two rows. */
export type GridContractRow = {
  employment_contract_id: string
  /** For the row's second, smaller site dot: one person's contracts can sit at two sites. */
  site_id: string
  department_id: string
  department_name_ar: string
  job_title_ar: string
  /**
   * The `ATTENDANCE_TYPES` union from `common.ts`, not a bare string. The prototype
   * types it `string` and casts at the render site to index its tone map; a value the
   * map has no key for renders untinted and nobody notices.
   */
  attendance_type: AttendanceType
  /** Phase 2's assigned pattern for the period — shown beside the row, and what `matloub` came from. */
  pattern_code: string | null
  pattern_name_ar?: string | null
  /** One per day of the month, dense, index 0 = day 1. */
  cells: readonly GridCell[]
  totals: GridTotals
}

/**
 * A person-day alert, computed over ALL contracts and statements of the person on that
 * date (§2.9) — including contracts at sites this department's grid does not show.
 * عتويل's 16-hour days come from two contracts and trip no row-level rule; the
 * prototype's version sums the rows it is rendering and therefore misses exactly the
 * case the alert was written for.
 *
 * `kind` is NARROWED FROM `QueueKind` and `review_queue_item_ids` names the open items,
 * so the badge on the group header is a link to T-7 and not a dead-end string. The
 * prototype's alerts are free-form Arabic sentences stored in the row.
 *
 * The narrowing is `record.js`'s `PersonDayAlertKind` pattern — «taken from `QUEUE_KINDS`
 * rather than restated … `Extract` is what stops the two lists drifting» — plus the two
 * concurrency kinds §2.9 also raises on the person's day. The full twenty-kind union
 * would admit `unknown_badge` or `unpaired_punch` onto a person-group badge, and neither
 * of those is a statement about a person's day at all.
 */
export type GridPersonAlert = {
  kind: Extract<
    QueueKind,
    | 'over_16h_person_day'
    | 'over_24h_person_day'
    | 'attribution_ambiguous'
    | 'geographic_implausibility'
  >
  severity: QueueSeverity
  /** The days of the month it fired on — the badge count is `days.length` and its title lists them. */
  days: readonly number[]
  /** The open items behind it, when the detector raised any. Empty while phase 4 owns the kind. */
  review_queue_item_ids: readonly string[]
}

/** One person: the header row, its alerts, its totals, and its contracts. */
export type GridPersonGroup = {
  person_id: string
  /** `person.master_job_number` is nullable (`0103_identity.sql:34`, UNIQUE, no NOT NULL). Null renders
   *  as an em dash, exactly as `PersonMonthResponse.job_no` already does — `''` would be a fabricated
   *  value INV-7 forbids for hours and forbids here for the same reason (PD-243). */
  job_no: string | null
  name_ar: string
  /** The site dot belongs to the GROUP header (PRD §6.4.1), which is why it is here. `null` when
   *  the person's contracts sit at DIFFERENT sites — never a silently-picked first (PD-247). */
  site_id: string | null
  /** The group's own row count — INV-9 at this level. `rows.length` may be filtered; this is not. */
  contract_count: number
  /** §2.9's person-day findings: `over_16h_person_day`, `over_24h_person_day`, and concurrency. */
  alerts: readonly GridPersonAlert[]
  totals: GridTotals
  rows: readonly GridContractRow[]
}

/**
 * One day column of the footer. `hours` is the department's day total; `headcount` is
 * how many men were present — and a recorded zero IS NOT A HEAD, which is the second
 * half of INV-7 and the reason these are two numbers rather than one.
 */
export type GridColumnTotal = {
  day: number
  date: string
  hours: string
  headcount: number
  /** Echoes `locked_days` for the header cell, so the footer and the header cannot disagree. */
  locked: boolean
}

/**
 * The T-1 payload. Spec §4's sketch, plus the four numbers the KPI strip claims are
 * «عبر كل الصفوف المطابقة للفلترة — لا المعروضة فقط (PRD-INV-9)» and today computes
 * over the rendered window.
 */
export type GridResponse = {
  department_id: string
  department_name_ar: string
  period: string
  /** 0408 coverage over the grid department's live contract-month set (PD-542). */
  classification_coverage: ClassificationCoverage
  /** So the client stops deriving the month's length beside a payload that already knows it. */
  days_in_month: number
  /**
   * DS-59: the days of this period whose column is closed. The prototype hardcodes
   * `day <= 10 && month === 8` in TWO places — the cells and the header — and reads
   * neither from the other. Per-cell `locked` still exists and is not redundant: a
   * signed sheet locks one cell inside an open column.
   */
  locked_days: readonly number[]
  groups: readonly GridPersonGroup[]
  column_totals: readonly GridColumnTotal[]
  /** INV-9. CONTRACT rows over the whole filtered set, not the rendered window — the footer's «عقد». */
  total_row_count: number
  /** The «أشخاص» KPI: groups over the whole filtered set. */
  total_person_count: number
  /** The «تنبيهات تجاوز الساعات» KPI: groups with at least one alert. */
  groups_with_alerts: number
  /** INV-9's `totals`: the seven quantities over every row in scope. */
  totals: GridTotals
  /** When the server computed it — TanStack's staleness marker and the audit's timestamp. */
  generated_at: string
  trace_id?: string
}

/* ------------------------------------------------------------- T-1 · paste from Excel */

/**
 * `POST /attendance/paste` — CONVENTIONS §4's «no bulk change without a preview», and
 * the FIRST CALL WRITES NOTHING. It parses, matches by position, validates cell by
 * cell, and answers with a diff; `POST /attendance/paste/{diff_id}/apply` writes, and
 * only the `change` rows. A bulk endpoint that just says «ok» is a defect, and the
 * customer's own habit is to paste a month of a supervisor's spreadsheet in one go.
 *
 * `block` is RAW CLIPBOARD TEXT and is deliberately not parsed by the schema: a cell
 * may hold `"11.5"`, `"0"`, `""`, `"06:00-18:00"` (§2.12's from-to form), Arabic-Indic
 * digits, or rubbish. Whether a cell is valid is a per-row VERDICT the diff reports —
 * `invalid` with a note the user can read — not a 422 that rejects the other 149 cells
 * because one of them held a stray heading.
 */
export const pasteAnchorSchema = z.strictObject({
  employment_contract_id: id,
  /** Day of month. The block's first column lands here and runs rightward. */
  day: z.int().min(1).max(31),
})
export type PasteAnchor = z.infer<typeof pasteAnchorSchema>

export const pasteSchema = z.strictObject({
  department: id,
  period: periodString,
  anchor: pasteAnchorSchema,
  /**
   * Row-major: `block[r][c]` is the cell `r` rows below the anchor's contract and `c`
   * days to its right. Bounded at 31 columns because a block wider than the month
   * cannot be matched by position, and at 1,000 rows because §7.1's largest real paste
   * is 456 × 31 and an unbounded `string[][]` is a way to hand the diff engine a
   * megabyte of clipboard.
   */
  block: z
    .array(z.array(z.string().max(64)).min(1).max(31))
    .min(1)
    .max(1000),
  /**
   * The filter the grid was rendered under, echoed back so the server can reproduce the
   * ROW ORDER the user was looking at. This is the whole safety of position matching:
   * «one row below the anchor» means a different contract when «الاستثناءات فقط» is on,
   * and a paste that lands a man's month on his neighbour is the failure this endpoint
   * exists to make impossible. The diff then names the contract on every row, so the
   * user confirms against identities and not against an ordering promise.
   */
  exceptions_only: z.boolean().default(false),
  /** Optional during preview so the diff can report `ReasonRequired` per changing cell. */
  reason_code_id: id.nullable().default(null),
  note: reasonText.nullable().default(null),
})
/** Request input permits the preview's reason/note fields to be omitted before selection. */
export type PasteInput = z.input<typeof pasteSchema>

/**
 * One cell of the block, matched to one (contract, day), with a verdict.
 *
 * PRECEDENCE, as the diff assigns it: `locked_conflict` > `invalid` > `change` > `same`.
 * A locked day is reported as locked even when the pasted value is also nonsense,
 * because reopening the period is the action either way and telling the user the value
 * is invalid would send them to fix the wrong thing.
 */
export type PasteDiffRow = {
  employment_contract_id: string
  /** The diff is multi-contract; without a name on the row the dialog cannot say whose month it is. */
  person_name_ar: string
  /** Nullable, as on every other surface (PD-243): `person.master_job_number` has no NOT NULL. */
  job_no: string | null
  day: number
  date: string
  /** The cell exactly as the clipboard held it, so an `invalid` verdict can show what was rejected. */
  raw: string
  /** Current payable hours. `null` = the cell is blank today — INV-7, and the dialog prints «فارغ». */
  before: string | null
  /** What applying would set. `null` when nothing parsed (`invalid`) or nothing would change. */
  after: string | null
  status: PasteRowStatus
  /** Every shared manual-write refusal that applies to this cell. */
  refusal_codes: readonly string[]
  /** Why — «تتجاوز 24 ساعة/يوم», «اليوم ضمن نطاق شهر مقفل», and so on. Always set for a non-`same` row. */
  note: string | null
  /**
   * The record the row would touch, or `null` for a day with no record — which decides
   * the write the apply step makes: an adjustment on an existing record, or a new
   * manual entry. It is also the field that exposes the open question below.
   */
  record_id: string | null
  /**
   * §2.12's from-to form: `"06:00-18:00"` parsed to its two wall-clock ends. `null`
   * when the cell held a bare number.
   *
   * PD-12 is binding — manual entry is from-to, never total hours — so a NUMERIC cell
   * on a day with NO record has no times to write, and the spec does not say where they
   * would come from. Both halves of the pair are here so the apply step never re-parses
   * the string a second time and never reaches a different answer than the one the user
   * confirmed.
   */
  parsed_in_at: string | null
  parsed_out_at: string | null
}

/**
 * What `POST /attendance/paste` answers with. `written: false` always — the field is
 * here for the same reason `DeclarationImportPreview.written` is: a preview that only
 * documents that it wrote nothing is a preview somebody eventually changes.
 */
export type PasteDiffPreview = {
  diff_id: string
  department_id: string
  period: string
  anchor: PasteAnchor
  reason_code_id: string | null
  note: string | null
  rows: readonly PasteDiffRow[]
  /** INV-9. Cells in the block, not rows on this page — the dialog's footer counts «خلية».
   *  = matched cells + `out_of_range_cell_count` (PD-265). */
  total_row_count: number
  /**
   * Cells of the pasted block that fell outside the grid — below its last row or past its last
   * day (PD-265). COUNTED, never silently dropped: the toast reads «تم تجاهل M خلية خارج النطاق»
   * off it, and `total_row_count` still equals the block's cell count.
   */
  out_of_range_cell_count: number
  /**
   * INV-9's `totals`, by verdict. The confirm button reads «تطبيق N خلية متغيّرة» from
   * `change` and the toast reads «تم تجاهل M» from the other three, so both come from
   * the server's count of the set it validated rather than from a filter over the page.
   */
  totals: PasteDiffCounts
  /**
   * The diff is server-held state, and it expires. A user who confirms twenty minutes
   * later must be told the world moved rather than applying a comparison against a
   * month that has since been signed.
   */
  expires_at: string
  written: false
}

/**
 * The verdicts, counted — `Record<PasteRowStatus, number>` and NOT four hand-written keys,
 * because those four keys ARE `PASTE_ROW_STATUSES` and a second copy of a closed vocabulary
 * is the thing `./enums.js` exists to prevent («a second copy of `punch_state` is a second
 * chance to write `'checkin'`»). `PASTE_ROW_STATUS_LABELS` is the same shape for the same
 * reason. A fifth verdict added in `enums.ts` then fails to compile here instead of quietly
 * going uncounted — which is what INV-9's «over the full set» means when the set is
 * partitioned by verdict and the confirm button's number comes off the partition.
 */
export type PasteDiffCounts = Record<PasteRowStatus, number>

/**
 * `POST /attendance/paste/{diff_id}/apply` (the id is the path parameter, so it is not
 * repeated here; `Idempotency-Key` is a header, CONVENTIONS §4).
 *
 * A REASON CODE IS MANDATORY. §2.12 says each applied row is written «as a manual entry
 * or adjustment with the paste as its reason», §2.8 makes reason and note mandatory for
 * a discretionary adjustment, and the prototype hardcodes `RC-05` — «تعديل بموجب اعتماد
 * العميل», a code whose `requiresDoc` is true — with no document behind it, on every
 * cell of every paste anyone has ever confirmed. Requiring the field here is what forces
 * the confirm dialog to ask.
 */
export const applyPasteSchema = z.strictObject({
  reason_code_id: id,
  note: reasonText.nullable().default(null),
  /**
   * The number of `change` rows the user saw on the button. If the department moved
   * underneath the preview — another supervisor edited a cell, the period closed — the
   * apply is refused with a 409 rather than writing a set nobody previewed. Without it
   * «no bulk change without a preview» holds only for as long as nobody else is working.
   */
  expected_change_count: z.int().min(0),
})
export type ApplyPasteInput = z.infer<typeof applyPasteSchema>

/** What the apply answers with: the rows it wrote, and what it did with the rest. */
export type PasteApplyResult = {
  diff_id: string
  /** Only the `change` rows — one entry each, carrying the record the write created or moved. */
  rows: readonly {
    employment_contract_id: string
    day: number
    date: string
    record_id: string
    before: string | null
    after: string
    /** `true` when the row created a record, `false` when it adjusted one — the two write paths. */
    created: boolean
  }[]
  total_row_count: number
  /** Carried over from the preview so the toast can repeat the out-of-range count (PD-265). */
  out_of_range_cell_count: number
  /** The same four counts as the preview, so the toast can say what was skipped and why. */
  totals: PasteDiffCounts
  trace_id: string
}

/* --------------------------------------------------------------- T-1 · suggested fill */

/**
 * `POST /attendance/suggest?department=&date=` — §2.10's «المقترح», and Ctrl+D's source.
 *
 * IT WRITES NOTHING. The suggestion is phase 2's roster walk read out loud
 * (`transition_day_override` first, then the assigned `pattern_day`), and accepting it
 * is a separate, explicit act that creates a record with `source_flag = مقترح` and the
 * `suggested_seconds` recorded. The prototype computes the suggestion itself as
 * «شفتات ? 12 : 8», which is wrong the moment a pattern has a 10-hour day, wrong on a
 * transition day, and silently right often enough that nobody would find out.
 */
export const suggestQuerySchema = z.strictObject({
  department: id,
  date: dateString,
  /** One contract, for a single-cell suggestion; omitted for Ctrl+D's fill down the column. */
  contract: id.optional(),
})
export type SuggestQuery = z.infer<typeof suggestQuerySchema>

/** One contract's answer for one date. */
export type SuggestedFillRow = {
  employment_contract_id: string
  person_id: string
  name_ar: string
  /**
   * `null` IS AN ANSWER, and it is the important one: §2.10 gives no suggestion on a
   * `راحة` or `عطلة رسمية` day, and Ctrl+D must skip those cells rather than fill them.
   * `{ seconds }` AND NOT A BARE NUMBER. This is `attendance_record.suggested_seconds`
   * (0301), and `AttendanceRecordRow.suggested_seconds` and
   * `PersonMonthDayCell.suggested_seconds` in `./record.js` both answer that same column
   * as `SecondsObject | null`. One column may not cross the wire in two shapes inside one
   * package — «the wrapper is the unit and the suffix is the column» (`record.js`) — or a
   * client written against T-4 divides a `{ seconds }` object by 3600 here. The KEY still
   * matches spec §4's row; only the unit is made explicit.
   */
  suggested_seconds: SecondsObject | null
  /** The same quantity as the cell would render it, so accepting does not re-derive the text. */
  suggested_hours: string | null
  /** Why: `عمل` suggests the pattern's own hours; `راحة`/`عطلة رسمية` explain the `null`. */
  kind: AttendanceDayKind
  /** Which pattern said so — the `<WhyThisNumber>` link, and the reason a 12-hour shift suggests 12. */
  pattern_code: string | null
  pattern_name_ar?: string | null
  /**
   * Where the walk found the day: `override` = `transition_day_override` (read FIRST),
   * `segment` = the covering assignment's pattern day, `none` = no segment covered the
   * date. Same three words as `rostering/projection.ts`'s `BreakdownEntry.source`,
   * because it is the same walk answering.
   */
  source: RosterDaySource
  /** A cell already holding a record — the fill skips it, and the toast says how many it skipped. */
  record_id: string | null
  /**
   * PD-673 R5: the segments the roster SUGGESTS for this contract-day, or `null` when it
   * will not offer one. Added BESIDE the unchanged `suggested_seconds` — that field keeps
   * its value and its type, because Ctrl+D fills seconds today and WS-D owns replacing it.
   *
   * THE TWO CAN DISAGREE, and today they do not have to: `suggested_seconds` comes from
   * `rostering_suggested_seconds()` (0299:103-109, `day_kind = 'work'` only), while these
   * segments additionally require a WINDOW whose length equals `roster_seconds`. A boundary
   * half-day is the measured case — 74/74 in 2026-09 return a 12 h window for a 6 h day
   * (spike §3.5) — so it is a work day with a suggestion of six hours and a `null` segment
   * set. That is not an inconsistency to fix in this workstream; it is the honest
   * difference between «the roster has an opinion about how many hours» and «the roster can
   * name two clocks», and a client that fills seconds from the first and draws a from-to
   * editor from the second is showing the user both.
   *
   * A 24 h coverage window is ONE segment whose `out_at` is the next day at the same clock
   * (R1), which `crosses_midnight` marks so a client does not render it as zero hours.
   */
  segments: readonly SuggestedSegment[] | null
  /**
   * WHY `segments` IS `null`, from the closed list in `./enums.js`. `null` exactly when
   * `segments` is `null`, and a screen can branch on it instead of showing a bare
   * «لا يوجد اقتراح» for a work day whose clocks simply are not expressible.
   *
   * NOT WRITTEN ON THE SYNC SLICE. `SliceRosterDay` extends `SuggestedFillRow`
   * (`sync.ts:290`) and the offline slice is covered by PD-306/PD-308's `roster_version_hash`
   * — adding a field here changes the shape every offline client hashes. That is WS-D's
   * deliberate change to make, and doing it here would invalidate a stored hash for every
   * queued command.
   */
  reason: SuggestedSegmentNullReason | null
}

/**
 * A list, so INV-9 applies even though the spec sketches a bare array: the Ctrl+D toast
 * reports how many cells it filled, and that count has to come from the set the server
 * evaluated, not from the window the client was rendering.
 */
export type SuggestResponse = {
  department_id: string
  date: string
  rows: readonly SuggestedFillRow[]
  total_row_count: number
  totals: {
    /**
     * Σ of the non-null suggestions — what accepting the whole column would add. An
     * AGGREGATE, so `{ seconds }` without exception: `punch.js` states the house rule
     * verbatim — «row types name the DDL column …; aggregates cross the wire as
     * `{ seconds }` (`SecondsObject`), the way `RequiredHoursResponse.required` does».
     */
    suggested_seconds: SecondsObject
    /** Contracts with a suggestion, and contracts the roster deliberately had none for. */
    with_suggestion: number
    without_suggestion: number
  }
}

/* ------------------------------------------------- T-13 · the three-way mismatch (§2.17) */

/**
 * The band T-14 applies per day, which has no slider at all (P3-T30, PD-311). Until PD-546 it
 * was also T-13's band when a request named no `tolerance_seconds`; T-13 and the §2.13
 * detector now resolve `grace_policy.roster_mismatch_tolerance_hours` per contract-month
 * instead, because a 4 h band on a month flagged most of the workforce. FOUR HOURS, because it
 * is the only number for this band anywhere in the tree: the review-queue seed's own
 * `roster_mismatch` evidence carries `tolerance_hours: 4` (`api/db/seed/p3/queue.ts`). No
 * rule kind carries it (spec §3's five kinds), no column carries it, and `spec.md` §2.17
 * says only «a configurable tolerance» — so it is a contract constant on the model of
 * `DEFAULT_STALENESS_WARNING_DAYS` (`sync.ts`), NOT a `rule` parameter, until the owner
 * says otherwise. Tagged unconfirmed (ORCHESTRATION §6 step 4). A comparison is «beyond»
 * the band when `|deviation| > tolerance`, STRICTLY (PD-311; the prototype's own verdict at
 * `T13RosterMismatch.tsx` was `Math.abs(delta) > tolerance`, and the boundary is asserted).
 */
export const DEFAULT_MISMATCH_TOLERANCE_SECONDS = 14_400

/**
 * `GET /attendance/mismatch?period=&tolerance=` — assigned pattern hours · client-declared
 * coverage · actual, per contract-month, with a configurable tolerance and a
 * `roster_mismatch` item beyond it.
 *
 * THERE ARE THREE NUMBERS AND ONLY TWO OF THE THREE GAPS ARE FINDINGS. The gap between
 * the pattern and what the client declared is BR-24's MARGIN — `rostering/declaration.ts`
 * is emphatic that it is «a MAPPING WITH AN INTENTIONAL GAP, not a reconciliation», and
 * Maint's 24-of-39 on 12×2 against 39 monthly contracts is both correct at once. A screen
 * that renders it as a discrepancy is a screen that will get somebody to close it, and
 * closing it costs the margin. So the deviations below are actual-vs-roster and
 * actual-vs-declared, and there is deliberately no third field for the pair that is not
 * a defect.
 */
export const mismatchQuerySchema = z.strictObject({
  period: periodString,
  /** The `scope` of the spec's query row, spelled out: any one narrows the set, none means all in scope. */
  site: id.optional(),
  department: id.optional(),
  person: id.optional(),
  contract: id.optional(),
  /**
   * The tolerance band, in integer seconds (T-13's slider is in hours). Omitted = each
   * row's own `grace_policy.roster_mismatch_tolerance_hours`, resolved per contract (PD-546);
   * a request that names one is answering «what would this threshold have found», which is
   * what the slider is for.
   *
   * PD-294: a URL carries only strings, so the preprocessor turns an INTEGER string
   * (`'150000'`) into the number and leaves everything else — `'abc'`, `'1.5'`, `'-1'` —
   * for the schema to refuse. Garbage is never coerced into a number.
   */
  tolerance_seconds: z.preprocess(
    (v) => (typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : v),
    z.int().min(0).max(360_000).optional(),
  ),
  /** «التعارضات فقط» — narrows the rows, never the totals (INV-9). The `exceptions_only`
   *  preprocessor (`gridQuerySchema`, above) verbatim: a URL carries only strings (PD-294). */
  mismatch_only: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
  ...pageQuerySchema.shape,
})
export type MismatchQuery = z.infer<typeof mismatchQuerySchema>

/** One contract-month, three ways. */
export type MismatchRow = {
  employment_contract_id: string
  person_id: string
  /** PD-243: `string | null` on EVERY surface — `master_job_number` is nullable (`0103:34`). */
  job_no: string | null
  name_ar: string
  site_id: string
  /**
   * NULLABLE, BOTH OF THEM. `employment_contract.department_id` is nullable
   * (`identity.js`), 0301's `attendance_record.department_id` is nullable, and this
   * endpoint is NOT department-scoped — `scope` may name a site, a person or a contract.
   * `PersonMonthContractStrip` types the same pair `string | null`. A non-null type here
   * is a server obliged to invent a department for a contract that has none, and the
   * invented one is the one a reviewer would chase.
   */
  department_id: string | null
  department_name_ar: string | null
  period: string
  pattern_code: string | null
  pattern_name_ar?: string | null
  pattern_label_ar: string | null
  /** Phase 2's `RosterHours` — what the PATTERN demanded, PH-inclusive, no absence concession. */
  roster_hours: string
  /**
   * The client's declared coverage for the contract's department, apportioned to the
   * contract. `null` when the client declared nothing for the period — which is a real
   * state (most departments) and must not read as a declared zero.
   */
  declared_hours: string | null
  /** Σ `payable_seconds` over the month. */
  actual_hours: string
  /**
   * SIGNED, and therefore `{ seconds }`: `hoursString` has no minus sign, and a
   * deviation is the one quantity on this screen that is routinely negative (a man who
   * worked less than his pattern). `actual − roster`.
   */
  deviation_vs_roster: SecondsObject
  /** `actual − declared`; `null` when nothing was declared. Tadamon's 260 vs 310 is this field. */
  deviation_vs_declared: SecondsObject | null
  /** Whether the row is beyond the band — computed server-side against `tolerance` below. */
  beyond_tolerance: boolean
  /**
   * The band this row was judged against (PD-546): the request's `tolerance_seconds` when it
   * named one, otherwise the contract's resolved `grace_policy.roster_mismatch_tolerance_hours`
   * — the value the §2.13 detector raises its `roster_mismatch` item against.
   */
  tolerance: SecondsObject
  /**
   * The JPMC reference case, preserved at month granularity: the days of the month the
   * man worked on a pattern rest day. A contract-month row cannot otherwise show it,
   * and it is the situation the three-way comparison was written for.
   */
  rest_days_worked: readonly number[]
  /** The `roster_mismatch` item raised for the row, when the detector raised one (§2.13). */
  review_queue_item_id: string | null
}

/** The per-site rollup strip above the table, so the client stops re-summing the rows it has. */
export type MismatchRollupRow = {
  site_id: string
  site_name_ar: string
  row_count: number
  roster_hours: string
  declared_hours: string | null
  actual_hours: string
  /**
   * BOTH deviations, as on the row. Shipping only the declared one left the strip's
   * roster gap to be computed in the browser as `actual_hours − roster_hours` — a
   * subtraction of two DECIMAL STRINGS, which is precisely the arithmetic the module
   * header says this payload exists to delete and the class `lint:money` bans. `null` is
   * not a state here: a rollup always has a roster, even when nobody declared anything.
   */
  deviation_vs_roster: SecondsObject
  deviation_vs_declared: SecondsObject | null
  mismatch_count: number
}

export type MismatchResponse = {
  period: string
  /**
   * The request's band when it named one. `null` when it named none: each row then carries
   * its own resolved band in `row.tolerance` (PD-546), and a site or department override
   * means there is no single number to echo.
   */
  tolerance: SecondsObject | null
  rows: readonly MismatchRow[]
  total_row_count: number
  totals: {
    roster_hours: string
    declared_hours: string | null
    actual_hours: string
    deviation_vs_roster: SecondsObject
    deviation_vs_declared: SecondsObject | null
    /** The «تعارضات عند الحد الحالي» KPI, over the full set at the applied tolerance. */
    mismatch_count: number
  }
  rollup: readonly MismatchRollupRow[]
  trace_id?: string
}

/* ----------------------------------------------- T-14 · roster vs actual, both levels (§2.17) */

/**
 * `GET /attendance/roster-vs-actual?department=&period=` and `?person=&period=`.
 *
 * A COMPARISON VIEW, NOT AN ENTRY GRID. It looks like T-1 and shares none of its write
 * paths: two facing rows per contract — what the roster said each day, what actually
 * happened each day — and the deviation between them. Department level shows every
 * contract in the department; employee level shows one person's contracts for one month.
 * The level is decided by which id the caller names, so exactly one of the two is
 * required and naming both is a request with two different answers.
 */
export const rosterVsActualQuerySchema = z
  .strictObject({
    period: periodString,
    department: id.optional(),
    person: id.optional(),
    /** Show only the days that deviate — the same narrowing as T-1's exceptions filter.
     *  The `exceptions_only` preprocessor verbatim: a URL carries only strings (PD-294). */
    deviations_only: z.preprocess(
      (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
      z.boolean().default(false),
    ),
  })
  .superRefine((query, ctx) => {
    const named = [query.department, query.person].filter((value) => value !== undefined).length
    if (named !== 1) {
      ctx.addIssue({
        code: 'custom',
        message:
          'name exactly one of department (the department level) or person (the employee level)',
        path: ['department'],
      })
    }
  })
export type RosterVsActualQuery = z.infer<typeof rosterVsActualQuerySchema>

/**
 * One day, both facing rows at once — the roster's hours and the actual's, side by side,
 * because a payload that returned two parallel arrays would let them fall out of step by
 * one index and nobody would see it until a month was short a day.
 */
export type RosterVsActualDay = {
  day: number
  date: string
  /** What the assigned pattern demanded for the day. `"0"` on a rest day (PD-226's form): the roster said zero. */
  roster_hours: string
  /**
   * What was recorded. `null` = NO RECORD, distinct from `"0"` = a recorded zero (PD-226)
   * (INV-7). A comparison screen is exactly where conflating them produces a deviation
   * that is not real.
   */
  actual_hours: string | null
  /** Signed, so `{ seconds }` — see the module note. `null` where there is no record to compare. */
  deviation: SecondsObject | null
  /** The day's classification, so the cell tint matches T-1's and rest days read as rest days. */
  kind: AttendanceDayKind
  /** Beyond the tolerance — the highlighted cell. Server-side, at the applied band. */
  deviation_flagged: boolean
}

export type RosterVsActualRow = {
  employment_contract_id: string
  person_id: string
  /** PD-243: `string | null` on EVERY surface — `master_job_number` is nullable (`0103:34`). */
  job_no: string | null
  name_ar: string
  site_id: string
  /**
   * Nullable for the same reason as on `MismatchRow`, and here the EMPLOYEE level makes
   * it reachable rather than theoretical: `?person=` returns that man's contracts
   * whatever departments they do or do not name, and `RosterVsActualResponse.department_id`
   * is already `string | null` for exactly that request.
   */
  department_id: string | null
  department_name_ar: string | null
  attendance_type: AttendanceType
  pattern_code: string | null
  pattern_name_ar?: string | null
  /** Dense, one per day of the month, index 0 = day 1 — the same guarantee T-1's cells carry. */
  days: readonly RosterVsActualDay[]
  totals: {
    roster_hours: string
    actual_hours: string
    deviation: SecondsObject
    /** How many of the month's days are flagged — the row's own count, for the deviation column. */
    flagged_days: number
  }
}

export type RosterVsActualResponse = {
  /** Which question was answered — the request permits exactly one, and the answer says which. */
  level: 'department' | 'person'
  department_id: string | null
  person_id: string | null
  period: string
  days_in_month: number
  tolerance: SecondsObject
  rows: readonly RosterVsActualRow[]
  /** INV-9 — contracts in scope, whatever `deviations_only` left on screen. */
  total_row_count: number
  totals: {
    roster_hours: string
    actual_hours: string
    deviation: SecondsObject
    flagged_days: number
  }
  /** Per day, across every contract in scope: the department's roster line against its actual line. */
  column_totals: readonly {
    day: number
    date: string
    roster_hours: string
    actual_hours: string
    deviation: SecondsObject
    /** Men present that day — a recorded zero is not a head, as in T-1's footer. */
    headcount: number
  }[]
  trace_id?: string
}
