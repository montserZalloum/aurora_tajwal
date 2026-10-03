import { z } from 'zod'
import type { AttendanceType, SecondsObject } from '../common.js'
import type { ClassificationCoverage } from '../classification/coverage.js'
import { dateString, id, periodString, reasonText, secondsObject, timeString } from '../common.js'
import type { RoundingParameters } from '../rules/templates/rounding.js'
import type { AttendanceDayFact, AttendanceMonthSummary } from './day-facts.js'
import { adjustmentKind } from './enums.js'
import type { AttendanceSegment } from './segment.js'
import { segmentInputsSchema } from './segment.js'
import type {
  AdjustmentKind,
  AttendanceDayKind,
  QueueKind,
  QueueSeverity,
  SourceFlag,
} from './enums.js'

/**
 * The attendance record, its adjustments, and the payable layer (0301; spec §1.2, §2.7–§2.11).
 *
 * THIS MODULE HAS TWO NUMBERS AND THEY ARE NOT THE SAME NUMBER.
 *
 *   `device_seconds`   what the machine said. Exact, never rounded, never adjusted. It is
 *                      the evidence a labour inspector, a client dispute or a court would
 *                      be shown (FR-ATT-14, AD-3), and nothing in this file may change it.
 *   `payable_seconds`  a FUNCTION: `device_seconds` → the resolved `rounding` rule →
 *                      Σ adjustments in `at` order. Recomputed whenever an input moves,
 *                      written only by the payable layer (0301's `attendance_payable_only_
 *                      by_layer()` trigger refuses anything else), and never edited.
 *
 * Case C7 is why the separation is structural rather than a convention: one statement
 * carries 11h22m→11.5 on one row and 5h40m→6 on the next, which is not a rounding rule, it
 * is two people's arithmetic. Once the two layers are one column nobody can say afterwards
 * which of those a given «11.5» was, and «11.5» is what gets paid.
 *
 * PRD-INV-7 runs through every response type below. NO ROW = no record; a row with
 * `payable_seconds = 0` is a RECORDED zero-hour day. On the wire that is `null` versus
 * `{ seconds: 0 }` (and `hours: null` versus `"0.0"`), and every count predicate reads row
 * existence and day kind, never the number.
 *
 * Durations cross the wire as `{ seconds }` (`secondsObject`, CONVENTIONS §3) and NEVER as
 * decimal hours in a JS number — a client that receives 11.5 and multiplies by a rate has
 * already lost the 22 minutes. The display strings on the T-4 strip are the one exception
 * and they say so where they are declared.
 */

/**
 * ─────────────────────────────────────────────────────────────────────────────
 *  GRACE IS NOT DISCRETION. This is the money code of this module.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The customer's current practice conflates them — a 15-minute lateness forgiven and a
 * project manager's 45-minute gift both end up as a slightly larger number in a cell with
 * nothing beside it — and FR-ATT-14 exists because that conflation is unauditable. The
 * four `ADJUSTMENT_KINDS` split it four ways, and the two that matter differ on every axis:
 *
 *   GRACE (`kind = 'grace'`)
 *     · WHO      nobody. It is applied by the payable layer from the resolved `grace_policy`
 *                rule. No actor, no approval, no screen.
 *     · WHAT     the day carries no lateness flag and no lateness deduction when
 *                `in_at ≤ shift_window_start + lateness_grace_minutes`.
 *     · HOURS    NONE. `from_seconds = to_seconds`, enforced by 0301's
 *                `attendance_adjustment_grace_adds_nothing` CHECK. Grace does not pay a man
 *                for time he was not there; it declines to punish him for 12 minutes.
 *     · WHY A ROW AT ALL — so the trace can show that it applied. A rule that fires
 *                invisibly and a rule that never fired look identical in a dispute.
 *     · CEILING  the policy's own `daily_cap_minutes`. Not BR-16's ceiling.
 *     · MARK     none. The T-1 corner mark renders for `kind ≠ 'grace'` only (§2.8), because
 *                a mark on every late morning is a mark that means nothing.
 *
 *   DISCRETION (`kind = 'discretion'`)
 *     · WHO      a human, named in `actor_id`, under BR-16.
 *     · WHAT     hours that the device did not record are made payable anyway — the PM's
 *                0.5–1 h, `first_day_back_allowance` with its own reason code.
 *     · HOURS    YES, and that is the entire difference. `to_seconds > from_seconds` moves
 *                money.
 *     · REASON   `reason_code_id` AND `note`, both NOT NULL by CHECK
 *                (`attendance_adjustment_discretion_has_reason`). A reason code alone is a
 *                dropdown a tired supervisor picks the first entry of; the note is the
 *                sentence somebody has to write and later defend. `adjustRecordSchema`
 *                refuses the payload without either, so the refusal reaches the form field
 *                rather than arriving as a database constraint error.
 *     · CEILING  the resolved `discretion_ceiling_hours`. Above it the write is 422 unless
 *                an approved `override` is attached (`override_id`) — «unless» is only
 *                checkable because the column exists.
 *     · MARK     the corner mark, and a row in the payable trace with the actor's name.
 *
 * `correction` fixes a capture error (wrong side, wrong minute) and `repair` records a
 * manual pairing; both carry a reason code by CHECK and both move hours, so both mark.
 *
 * A machine may not write a `discretion` and a human may not write a `grace`. The second
 * half is why `adjustRecordSchema.kind` excludes `'grace'`: a human act that adds no hours
 * and carries no reason is not a fact about the day, it is a way to make a discretionary
 * gift look automatic.
 */

// ───────────────────────────────────────────────────────────────── the row

/**
 * `attendance_record`, column for column (0301). One row per
 * (person, contract, entry day) — FR-ATT-5's four keys, three of them in the UNIQUE and
 * the site travelling with the contract.
 *
 * The field names are the COLUMN names on purpose: this type is the thing a reviewer diffs
 * against the migration, and a wire name that drifts from its column is how a `payable`
 * ends up carrying `device` for one endpoint. Durations still arrive wrapped —
 * `device_seconds: { seconds: 40230 }` — because the wrapper is the unit and the suffix is
 * the column, and `Hours.toJSON()` produces exactly that shape.
 */
export type AttendanceRecordRow = {
  id: string
  legal_entity_id: string
  person_id: string
  employment_contract_id: string
  site_id: string
  department_id: string | null
  work_package_id: string | null
  /** BR-5: the day the shift STARTED, in Asia/Amman, across midnight and across month end. */
  entry_date: string

  /** Σ of the entry day's pairs. Two pairs on one day sum. Never rounded, never adjusted. */
  device_seconds: SecondsObject
  /** The answer. `PayableTrace` is how a person sees where it came from. */
  payable_seconds: SecondsObject
  /** FR-ATT-11, a STORED Arabic value; T-1's underline styles key on it. */
  source_flag: SourceFlag
  /** Derived from correction/repair/discretion rows in attendance_adjustment. */
  corrected: boolean

  /** FR-BIL-4. A record can be real and still not billed to the client. */
  billable: boolean
  cost_charged_to_department_id: string | null

  /** v1.1 FR-ATT-6: no `work` day of this contract's roster covers this date. */
  out_of_roster: boolean
  /**
   * §5.3.8(1)'s POSITIVE decision, and the reason two columns exist where a boolean would
   * have fitted: «captured, visible, and not yet accepted» is a third state, and a single
   * flag cannot tell it from «accepted». Until these are set the record is evidence and not
   * payable hours — see `PayableOutOfRosterGate`, which is where that sentence is enforced.
   */
  out_of_roster_accepted_by: string | null
  out_of_roster_accepted_at: string | null

  /**
   * What the roster suggested (§2.10). Kept after the value is edited, so T-1 can draw the
   * corner mark and T-14 can show suggested-versus-actual without re-walking phase 2.
   */
  suggested_seconds: SecondsObject | null

  punch_pair_id: string | null
  /**
   * PD-12 / third meeting §2.1: manual entry is FROM-TO like BioTime, never total hours.
   * `TIMESTAMPTZ` here and `HH:mm` on the way in — see `manualEntrySchema` for why the
   * client sends a clock and the server composes the instant.
   */
  manual_in_at: string | null
  manual_out_at: string | null
  /**
   * Spec §8: a `times_unknown` record — written from a `seconds` body, never a site mode
   * or a site profile (PD-126) — carries a day sum and no clock times.
   */
  times_unknown: boolean

  /** §7.2. Typed on a tablet on Tuesday, taken by the server on Friday: both facts, one row. */
  captured_at: string
  synced_at: string | null
  captured_offline: boolean
  reference_slice_id: string | null
  /** The slice was older than `staleness_window_days`; capture degraded, it did not refuse. */
  stale_reference: boolean

  /**
   * §2.15's optimistic concurrency, bumped by 0301's trigger and not by any writer (PD-111).
   * An offline command captured against an older version is NOT applied; it queues a
   * `sync_conflict` holding both versions. Never last-writer-wins on money-bearing data.
   */
  version: number
  trace_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/**
 * `attendance_adjustment`, column for column (0301). Append-only for the application role:
 * an adjustment that was wrong is corrected by ANOTHER adjustment, which is also the only
 * thing that leaves the first one visible.
 *
 * `from_seconds` is not what the client asked for — it is the running base the payable
 * layer had reached when this adjustment was applied. A client that could set it could
 * rewrite the chain behind an earlier row.
 */
export type AttendanceAdjustmentRow = {
  id: string
  attendance_record_id: string
  kind: AdjustmentKind
  from_seconds: SecondsObject
  to_seconds: SecondsObject
  /** NULL only for `grace`, whose reason is its rule; the CHECKs require it for the rest. */
  reason_code_id: string | null
  /** NOT NULL for `discretion` by CHECK. See the grace-vs-discretion block above. */
  note: string | null
  /** BR-16: the approved override a discretion above the ceiling hangs off. */
  override_id: string | null
  /** Which `grace_policy` / `rounding` rule produced an automatic one (§4.5). */
  rule_id: string | null
  trace_id: string | null
  actor_id: string | null
  approved_by: string | null
  at: string
}

/** GET /attendance/{id}: the persisted adjustment ledger, in database order.
 * Historical ceilings are deliberately absent: 0301 does not store their snapshot,
 * so a read must not re-judge an old decision against today's grace_policy. */
export const attendanceRecordDetailSchema = z.strictObject({
  record: z.strictObject({
    id,
    version: z.int().min(1),
    entry_date: dateString,
    device_seconds: z.union([secondsObject, z.literal('•••')]).optional(),
    payable_seconds: z.union([secondsObject, z.literal('•••')]).optional(),
    _masked: z.record(z.string(), z.literal(true)).optional(),
  }),
  adjustments: z.array(z.strictObject({
    attendance_adjustment_id: id,
    ordinal: z.int().min(1),
    kind: adjustmentKind,
    from_seconds: secondsObject,
    to_seconds: secondsObject,
    reason_code_ar: z.string().nullable().optional(),
    note: z.string().nullable().optional(),
    actor_name_ar: z.string().nullable().optional(),
    _masked: z.record(z.string(), z.literal(true)).optional(),
    at: z.iso.datetime({ offset: true }),
  })),
  trace_id: id,
})
export type AttendanceRecordDetailResponse = z.infer<typeof attendanceRecordDetailSchema>

// ───────────────────────────────────────────────────────────── manual entry

/**
 * `POST /attendance/manual` — PD-12, third meeting §2.1. The customer's correction is
 * binding: manual entry is FROM-TO, like BioTime, never total hours. A supervisor who can
 * only type «11.5» has already made the rounding decision, off the record, in his head.
 *
 * TWO WAYS TO SAY THE SAME THING, AND EXACTLY ONE PER CALL — the shape `adjustRecordSchema`
 * already uses sixty lines below, and deliberately NOT a discriminated union, so this file
 * teaches one pattern for «a total, or a clock, never both» rather than two:
 *   · `in_at` + `out_at` — the from-to entry. The default, and the only shape a day with
 *     punches behind it may ever use.
 *   · `seconds` — the payable total, for the two kinds of day that have NO clock times to
 *     type at all.
 * PD-140 settles PD-126's internal disagreement in favour of the second path, and the
 * second path does not weaken the first. The two days are:
 *   · a `times_unknown` record (spec §8): written from a `seconds` body, with no site mode
 *     and no site profile behind it (PD-126) — the record carries a day sum and there is no
 *     in-time and no out-time anywhere behind it. §2.12's paste of a bare number onto a
 *     blank day is the same act arriving from the grid.
 *   · «المقترح» accepted unchanged (§2.10): the roster suggests a NUMBER OF HOURS, not a
 *     pair of instants — the seeded مقترح row is `device_seconds 0`, `manual_in_at NULL`,
 *     `punch_pair_id NULL`. With `in_at`/`out_at` required, accepting a suggestion forces
 *     the caller to INVENT two times, which is PD-12's off-the-record rounding decision
 *     arriving from the other side.
 *
 * WHAT THIS SCHEMA CANNOT CHECK ABOUT THE TOTALS PATH, AND WHO CHECKS IT INSTEAD (P3-T11).
 * Not «is the body well-formed» — that is below — but «is this DAY allowed to have no
 * times». `attendance_record.times_unknown` is a READ field in this package and a request
 * field nowhere — `AttendanceRecordRow`, `PersonDayContribution` and `PersonMonthDayCell`
 * here, plus `grid.ts`, `sync.ts` and `device.ts`; a Zod schema sees a request body and can
 * no more see that column than it can see the database.
 * So the refusal that shape provokes is never a service-level 422: any existing
 * `attendance_record` on (person, contract, entry_date) answers `409 AttendanceRecordExists`
 * whatever the body shape (PD-208), and the CHECK (`0301:104-106`,
 * `attendance_record_times_unknown_has_no_times`) is the only guard on a `times_unknown`
 * row's own shape. The refinement below answers only the question a body can answer: either
 * `seconds` or `in_at`/`out_at`, never both, never neither. The same task owes the other half:
 * `0301:105-106` (`attendance_record_times_unknown_has_no_times`) forbids a totals-only
 * row a `punch_pair` while spec §2.11 makes the synthesised `punch_pair(method = manual)`
 * mandatory for from-to, so the totals path is a SECOND service write path that creates no
 * pair — not a branch inside the first one.
 *
 * `in_at` / `out_at` ARE CLOCK TIMES (`HH:mm`), not instants, and that is a deliberate
 * reading of §4's `{contract_id, entry_date, in_at, out_at}`:
 *   1. `entry_date` is already in the payload. If the times were instants the date would be
 *      derivable from them, and two sources for one fact is one of them being wrong.
 *   2. CONVENTIONS §3: business dates are computed in Asia/Amman by ONE helper
 *      (`platform/time.ts`), never ad hoc. A client that composes a `timestamptz` is doing
 *      the conversion ad hoc, on a tablet whose own clock is the thing under suspicion.
 *   3. It is what the humans type. T-1's F2 editor and §2.12's paste both parse `06:00-18:00`.
 * The server composes `manual_in_at` / `manual_out_at` in Amman and stores the instants.
 *
 * WHAT THE SCHEMA CAN ENCODE ABOUT MIDNIGHT: `out_at < in_at` on the clock is LEGAL and
 * means the shift crossed midnight — 18:00 → 06:00 is an eighteen-hundred start and a
 * six-o'clock finish the next morning. The entry day STAYS THE IN-DAY (BR-5), the record is
 * one row on `entry_date`, and phase 4's BR-5a split appears in the tooltip and the trace,
 * never as a second row. So the schema refuses only `out_at === in_at`, which is either a
 * zero-length shift or an exact twenty-four hours and is not a thing anybody means to type.
 *
 * WHAT IT CANNOT, and where the refusal therefore lives:
 *   · the span ceiling — `max_span_hours` (20) is a resolved `grace_policy` parameter, so a
 *     20 h 42 m entry is accepted here, written, and raises `over_20h_span` in the queue.
 *     Flagged, never auto-closed (§2.5).
 *   · a record already existing on (person, contract, entry_date) — 409 with
 *     `AttendanceRecordExistsDetails`, because the UNIQUE key is the only honest judge, and
 *     because the caller's next move is `PUT /attendance/{id}` and it needs the id.
 *   · whether the contract is active on `entry_date`, and whether the date is inside a
 *     closed period.
 *   · whether the record may be `times_unknown` at all — the CHECK above (`0301:104-106`)
 *     is the only guard, never a site flag (PD-126, PD-208).
 * The endpoint takes `Idempotency-Key` like every mutating endpoint (CONVENTIONS §4); the
 * offline outbox replays this exact payload as a `manual_entry` command.
 */
/** A day cannot pay more than a day: the one bound on a `seconds` body and on a pasted cell (§2.12),
 *  named once so `paste.service.ts` cites it instead of copying it (PD-272's sibling). */
export const MANUAL_ENTRY_MAX_SECONDS = 86_400

const manualEntryBaseSchema = z
  .strictObject({
    contract_id: id,
    entry_date: dateString,
    /** The from-to path. Both or neither — the refinement below is what makes «both» bind. */
    in_at: timeString.optional(),
    out_at: timeString.optional(),
    /**
     * WS-D §16, R1: the ONLY spelling of a 24 h segment — equal clocks plus this flag. A
     * deprecated single-pair arm that never gets it is refused as a zero-length claim, which
     * is the behaviour that stood before 24 h shifts could be typed at all.
     */
    ends_next_day: z.boolean().optional(),
    /**
     * The segment arm, `n` segments on ONE contract-day (D7) — one record, a split shift.
     * The `in_at`/`out_at` and `seconds` arms above stay accepted and deprecated (WS-F
     * removes them); this is the one that can express a second half of a night shift, since
     * the single-pair arm has nowhere to put `starts_next_day`.
     */
    segments: segmentInputsSchema.optional(),
    /**
     * True when the supervisor accepted «المقترح» unchanged (§2.10). The server maps it to
     * `source_flag = 'مقترح'` — UNLESS the reference the client was shown was stale, in
     * which case the record is `'يدوي'` regardless; the client does not get to assert its
     * own freshness. Same rule and same wording as the offline envelope's copy
     * (`sync.ts`), which rode outside the payload only because the payload had no room
     * for it until now.
     */
    accepted_suggestion: z.boolean().default(false),
    /**
     * What the client was SHOWN by `suggest(contract, entry_date)`, so the server can
     * re-walk the roster and disagree out loud. A re-walk with nothing to compare against
     * agrees with itself every time, which is the failure dressed as a pass — §2.15's
     * `stale_reference_disagreement` needs two numbers, not one.
     */
    suggested_seconds: secondsObject.nullable().default(null),
    /** Optional only for a fresh accepted suggestion; the service validates freshness and catalogue state. */
    reason_code_id: id.nullable().default(null),
    note: reasonText.nullable().default(null),
  })

/**
 * «EXACTLY ONE ARM, AND IT SAYS WHEN» — the rule both the online and the legacy-sync shapes
 * share.
 *
 * `seconds` is counted here by DUCK-TYPING rather than by a per-shape flag, and that is the
 * whole trick: the ONLINE shape has no such field, so the check can never fire for an HTTP
 * client, while the legacy sync shape — which exists only so a pre-cut-over command can be
 * PARKED rather than failing its batch — counts it as a real arm. Reading it off the value
 * instead of declaring it twice is what keeps the two shapes from drifting into disagreeing
 * about what a valid capture is.
 */
const manualEntryArms = (entry: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    const hasTotal = entry.seconds !== undefined
    const hasIn = entry.in_at !== undefined
    const hasOut = entry.out_at !== undefined
    const hasSegments = entry.segments !== undefined

    if (hasIn !== hasOut) {
      ctx.addIssue({
        code: 'custom',
        message: 'a from-to entry needs both in_at and out_at — PD-12 has no half-entry',
        path: [hasIn ? 'out_at' : 'in_at'],
      })
    }
    // The segment arm is a SECOND statement of one day, so it is exclusive with the from-to
    // arm for the same reason the old totals arm was: the server must not choose between two
    // statements the caller sent. A caller that sends one segment in the array and one in
    // `in_at`/`out_at` has written the shift down twice, and silently honouring one of them
    // loses the other.
    if (hasTotal && (hasIn || hasOut)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'send either seconds or in_at/out_at, never both — two statements of one day let the ' +
          'server choose which one the supervisor meant',
        path: ['seconds'],
      })
    }
    if (hasSegments && (hasTotal || hasIn || hasOut)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'send segments, or the deprecated in_at/out_at, never together. ' +
          'Three statements of one day let the server choose which one the supervisor meant.',
        path: ['segments'],
      })
    }
    if (!hasTotal && !hasIn && !hasOut && !hasSegments) {
      // Named on BOTH arms, so a client is told what it may send rather than which of its
      // two spellings the server happened to prefer.
      ctx.addIssue({
        code: 'custom',
        message:
          hasTotal
            ? 'a seconds capture states a total, not a time — send segments instead'
            : 'nothing to record: send segments, or the deprecated in_at and out_at',
        path: ['in_at'],
      })
      ctx.addIssue({
        code: 'custom',
        message: hasTotal
          ? 'a seconds capture states a total, not a time — send segments instead'
          : 'nothing to record: send segments, or the deprecated in_at/out_at',
        path: ['segments'],
      })
    }
    if (hasIn && hasOut && entry.out_at === entry.in_at && entry.ends_next_day !== true) {
      ctx.addIssue({
        code: 'custom',
        message:
          'out_at must differ from in_at, or carry ends_next_day — an earlier out_at is a shift ' +
          'that crossed midnight, an equal one is a 24-hour shift only when the flag says so',
        path: ['out_at'],
      })
    }
    // R1 on the deprecated single-pair arm too: the flag is only meaningful on equal clocks.
    if (entry.ends_next_day === true && entry.in_at !== undefined && entry.in_at !== entry.out_at) {
      ctx.addIssue({
        code: 'custom',
        message:
          'ends_next_day is only for a 24 h segment — equal clocks plus the flag. A different ' +
          'out_at already means the next day when it reads earlier.',
        path: ['ends_next_day'],
      })
    }
}

/** The online create body: the arms, and nothing that only the legacy sync shape carries. */
const manualEntryShapeSchema = manualEntryBaseSchema.superRefine(manualEntryArms)

/**
 * PD-673 R4 / WS-F: the sync envelope's LEGACY parse arm, kept ONLY so a tablet that queued a
 * `seconds` capture before the cut-over gets a `sync_conflict` (a per-command outcome a human
 * resolves) instead of a parse failure that fails the WHOLE outbox batch — study §23's risk
 * row, and the one reason this shape still names `seconds` after the online arm is gone.
 *
 * It parses, and it never writes: `parkLegacySecondsCommand` (`sync.service.ts`) is reached by
 * exactly the presence of this field and persists nothing at all. A client pointed at this
 * shape is pointed at the wrong one — `POST /attendance/manual` takes `manualEntrySchema`,
 * which no longer has a `seconds` arm.
 */
// Built from the BASE, not from the refined online shape, and then given the SAME arm rule —
// so a legacy command carrying `seconds` is a VALID command that gets parked, which is the
// difference between «this capture cannot be applied» and «this tablet lost Tuesday»
// (study §23). Reusing the rule rather than restating it is what keeps a half-entry or a
// double-statement capture refused on BOTH shapes.
export const manualEntrySyncSchema = manualEntryBaseSchema
  .extend({
  /**
   * The retired totals arm, accepted for PARSING ONLY. Bounds are deliberately not
   * re-checked: a command that fails to parse here would fail its whole batch, and a queued
   * total is going to be parked either way, so the only question worth asking is whether it
   * carried one.
   */
    seconds: secondsObject.optional(),
  })
  .superRefine(manualEntryArms)

/** A manual entry requires a reason unless the supervisor accepts the suggestion unchanged. */
export const manualEntrySchema = manualEntryShapeSchema.superRefine((entry, ctx) => {
  if (entry.accepted_suggestion !== true && entry.reason_code_id === null) {
    ctx.addIssue({
      code: 'custom',
      message: 'reason_code_id is required for a manual attendance entry',
      path: ['reason_code_id'],
    })
  }
})
export type ManualEntryInput = z.infer<typeof manualEntrySchema>

/** The `409` body when `POST /attendance/manual` lands on an existing (person, contract, day). */
export type AttendanceRecordExistsDetails = {
  attendance_record_id: string
  person_id: string
  employment_contract_id: string
  entry_date: string
  /** So the caller's follow-up `PUT` can send it back as `expected_version` unchanged. */
  version: number
  payable_seconds: SecondsObject
}

// ────────────────────────────────────────────────────────────── adjustment

/**
 * `PUT /attendance/{id}` — the adjustment path. A record that EXISTS is never overwritten;
 * it acquires a row in `attendance_adjustment` and the payable layer recomputes. The
 * prototype's F2 editor conflates the two paths (it always writes «يدوي» + adjusted,
 * whether or not a record existed); the split is `POST /attendance/manual` when there is no
 * record and this when there is.
 *
 * TWO WAYS TO SAY THE SAME THING, AND EXACTLY ONE PER CALL:
 *   · `to_seconds` — the payable target. What T-1's numeric cell edit and §2.12's paste of
 *     a bare number produce.
 *   · `in_at` + `out_at` — a from-to correction. What the F2 editor produces when the
 *     supervisor retypes the clock, and what a paste of `06:00-18:00` produces.
 * Sending both would let the server pick, and a server that picks is a server whose answer
 * cannot be predicted from the request.
 *
 * `kind` EXCLUDES `'grace'`. Grace is what the `grace_policy` rule does, not what a person
 * does; see the block at the top of this file. The three that remain all move hours and all
 * carry a reason code by CHECK, which is why `reason_code_id` is required here and optional
 * on `manualEntrySchema`.
 *
 * THE CEILING IS NOT CHECKABLE HERE and must not be faked with a constant. BR-16's
 * `discretion_ceiling_hours` is resolved per scope from `grace_policy`, and the comparison
 * is against `to_seconds − device_seconds`, a number this payload does not carry. The API
 * returns 422 with `DiscretionCeilingExceededDetails` unless `override_id` names an
 * approved override — and the reason `override_id` is a field at all is that «refused
 * unless attached to an override» has to be attachable in the same request that is being
 * refused, or the operator has no way to answer the refusal.
 */
const adjustRecordBaseSchema = z
  .strictObject({
    /** An intent label, not authority to grant hours: for a numeric `to_seconds`
     * above stored `device_seconds` on a device-evidenced source (آلي/مصلح/مرحّل),
     * the service persists `discretion` and applies BR-16 even when the caller
     * submits `correction` (PD-270/BD-B13). A from-to
     * capture correction keeps its requested kind. */
    kind: adjustmentKind.exclude(['grace', 'correction']),
    /**
     * Clock times, same reading as `manualEntrySchema`; `out_at < in_at` still means midnight.
     */
    in_at: timeString.optional(),
    out_at: timeString.optional(),
    /**
     * WS-D, same 24 h spelling as the create arm: equal clocks PLUS this flag is a
     * twenty-four-hour shift (86,400 s), and equal clocks without it is a zero-length claim.
     */
    ends_next_day: z.boolean().optional(),
    reason_code_id: id,
    /**
     * Mandatory for submitted or server-derived `discretion` (the CHECK, the refinement
     * below for explicit discretion, and the service for device-evidenced numeric targets).
     * `reasonText`'s 3-character floor is the same floor merges and
     * offboarding use: «mandatory» has to mean more than a non-empty string or it becomes «.».
     */
    note: reasonText.nullable().default(null),
    override_id: id.nullable().default(null),
    /**
     * §2.15's optimistic concurrency, and NOT OPTIONAL. «T-1's inline edit round-trips
     * within seconds of its own read» describes the collision window, not a reason to skip
     * the comparison: an adjustment that carries no version gives the server nothing to
     * compare against, so it applies — last-writer-wins on money-bearing data, the one
     * outcome §2.15 names and forbids, and the outcome the record comment above says this
     * system never has.
     *
     * Every caller already holds the number. `GridCell.version` ships it on all 14,136
     * cells for exactly this (`./grid.js`), `AttendanceRecordExistsDetails` carries it on
     * the 409, and an outbox command captured it with the slice. When it does not match
     * `attendance_record.version` the write is refused and a `sync_conflict` holds both
     * versions rather than one silently winning.
     */
    expected_version: z.int().min(1),
  })

/**
 * The adjustment's arm rules, shared by the online body and the legacy-sync one for the same
 * reason as `manualEntryArms`: the legacy shape counts `to_seconds` as an arm so a queued
 * command parses and gets its OWN `rejected` receipt, and the online body has no such field
 * for that check to fire on. Restated per shape, the two would drift.
 */
const adjustRecordArms = (adjustment: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    const hasTarget = adjustment.to_seconds !== undefined
    const hasIn = adjustment.in_at !== undefined
    const hasOut = adjustment.out_at !== undefined

    if (hasIn !== hasOut) {
      ctx.addIssue({
        code: 'custom',
        message: 'a from-to correction needs both in_at and out_at — PD-12 has no half-entry',
        path: [hasIn ? 'out_at' : 'in_at'],
      })
    }
    if (hasTarget && (hasIn || hasOut)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'send either to_seconds or in_at/out_at, never both — two statements of one number ' +
          'let the server choose which one the operator meant',
        path: ['to_seconds'],
      })
    }
    if (!hasTarget && !hasIn && !hasOut) {
      ctx.addIssue({
        code: 'custom',
        message: 'nothing to adjust: send in_at and out_at',
        path: ['in_at'],
      })
    }
    if (hasIn && hasOut && adjustment.in_at === adjustment.out_at && adjustment.ends_next_day !== true) {
      ctx.addIssue({
        code: 'custom',
        message:
          'out_at must differ from in_at, or carry ends_next_day — an earlier out_at means the ' +
          'shift crossed midnight, an equal one is a 24-hour shift only when the flag says so',
        path: ['out_at'],
      })
    }
    if (
      adjustment.ends_next_day === true &&
      adjustment.in_at !== undefined &&
      adjustment.in_at !== adjustment.out_at
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'ends_next_day is only for a 24 h segment — equal clocks plus the flag. A different ' +
          'out_at already means the next day when it reads earlier.',
        path: ['ends_next_day'],
      })
    }
    if (adjustment.kind === 'discretion' && adjustment.note === null) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a discretion needs a note as well as a reason code (BR-16) — the code is a dropdown, ' +
          'the note is the sentence somebody has to defend',
        path: ['note'],
      })
    }
}

/** The online adjust body: the arms, with no `to_seconds` and no `correction` kind. */
export const adjustRecordSchema = adjustRecordBaseSchema.superRefine(adjustRecordArms)

/**
 * PD-673 R4 / WS-F: the sync envelope's LEGACY parse arm for a queued adjustment, the sibling
 * of `manualEntrySyncSchema` and for the same reason — `syncOutboxSchema` parses the WHOLE
 * `commands[]` array at the controller, so one unparseable command fails every command in the
 * batch. A tablet holding a pre-cut-over `to_seconds` (or `kind: 'correction'`) command must
 * get that command's own `rejected` receipt, which is what `sync.service.ts` raises for a
 * payable-target offline write, and never lose Tuesday's captures to Monday's.
 *
 * Accepted for PARSING ONLY. `adjustRecordSchema` is what an HTTP client is pointed at, and it
 * no longer has this arm; the replay is refused, never applied.
 */
// Built from the BASE and given the same arm rule, exactly as `manualEntrySyncSchema` is —
// which is why it uses `extend` rather than `safeExtend`: the base carries no refinement, and
// this arm genuinely OVERRIDES `kind`, which `safeExtend` cannot do (it types an override of an
// existing key as `never`).
export const adjustRecordSyncSchema = adjustRecordBaseSchema
  .extend({
    /** The retired payable-target arm, parsed so the command can be refused per command. */
    to_seconds: secondsObject.optional(),
    /** Retired for new rows by R8; still readable on old commands so they reject, not 400. */
    kind: adjustmentKind.exclude(['grace']),
  })
  .superRefine(adjustRecordArms)

export type AdjustRecordInput = z.infer<typeof adjustRecordSchema>

/**
 * `POST /attendance/{id}/adjustments` (§14, PD-673 R8) — the endpoint R8 moves the hour
 * changes to, and the one `PUT /attendance/{id}`'s `to_seconds` arm is superseded BY.
 *
 * **ONLY TWO KINDS, AND THE SERVER DECIDES WHICH ONE A RAISE IS.** `discretion` and
 * `approved_reduction` are the two the decision defines; `correction` is «retired for new
 * rows» because a correction of *what happened* is a segment change (R8), and `grace` is a
 * 0-delta row the payable layer writes, never a person's click. A `discretion` is a RAISE and
 * an `approved_reduction` is a cut, so the kind is a statement of intent the server CHECKS
 * against the numbers rather than a label it trusts: sending `approved_reduction` for a
 * number ABOVE the day's effective segment seconds is refused rather than silently folded,
 * because a reduction that reduces nothing is a caller who has misunderstood what the field
 * means.
 *
 * `to_seconds` IS THE PAYABLE TARGET, not a delta — the same `{ seconds }` shape
 * `adjustRecordSchema` uses, so T-1's numeric cell and T-8's adjustment screen send one
 * thing. The BR-16 ceiling is measured above the day's EFFECTIVE SEGMENT SECONDS on EVERY
 * origin (R8 supersedes PD-615 and amends PD-270: «the ceiling and note apply to a raise on
 * every origin, including `supervisor_typed` and `roster_suggestion_accepted`»).
 */
export const postAdjustmentSchema = z
  .strictObject({
    kind: z.enum(['discretion', 'approved_reduction']),
    to_seconds: secondsObject,
    reason_code_id: id,
    /** Mandatory for a `discretion` (BR-16) and required by the `approved_reduction` CHECK. */
    note: reasonText.nullable().default(null),
    /** «refused unless attached to an override» has to be attachable in the refused request. */
    override_id: id.nullable().default(null),
    /** §2.15 optimistic concurrency — never optional, on money. */
    expected_version: z.int().min(1),
  })
  .superRefine((body, ctx) => {
    if (body.to_seconds.seconds < 0 || body.to_seconds.seconds > MANUAL_ENTRY_MAX_SECONDS) {
      ctx.addIssue({
        code: 'custom',
        message:
          'to_seconds must be between 0 and 86400 seconds — a day cannot pay more than a day',
        path: ['to_seconds', 'seconds'],
      })
    }
    if (body.kind === 'discretion' && body.note === null) {
      ctx.addIssue({
        code: 'custom',
        message:
          'a discretion needs a note as well as a reason code (BR-16) — the code is a dropdown, ' +
          'the note is the sentence somebody has to defend',
        path: ['note'],
      })
    }
  })
export type PostAdjustmentInput = z.infer<typeof postAdjustmentSchema>

/**
 * The `422` body when a discretion exceeds BR-16's ceiling with no override attached.
 *
 * It names the ceiling AND the rule that produced it, because the operator's next question
 * is always «says who», and because a 422 that only says «too much» is a 422 the operator
 * answers by typing a smaller number until it stops complaining — which is the ceiling
 * being enforced against the wrong person.
 */
export type DiscretionCeilingExceededDetails = {
  attendance_record_id: string
  kind: AdjustmentKind
  device_seconds: SecondsObject
  requested_to_seconds: SecondsObject
  /** `to_seconds − device_seconds`: what BR-16 actually measures. */
  excess_seconds: SecondsObject
  ceiling_seconds: SecondsObject
  ceiling_rule_id: string | null
  /** The `grace_policy` parameter verbatim, as the decimal string the rule holds ("1.0"). */
  discretion_ceiling_hours: string
}

/**
 * The `409` body when an adjustment (or a segment write) is refused because the record
 * carries an OPEN `segment_conflict` — PD-673 R8's first rule.
 *
 * The item id is the load-bearing field: the operator's next move is «resolve it on T-6»,
 * and a refusal that says only «there is a conflict» makes them find it on T-7 themselves.
 * `entry_date` is here for the same reason the T-1/T-2/T-4 cells carry the day state — a
 * person holding four open conflicts in four months needs to know which one this call hit.
 */
export type OpenSegmentConflictDetails = {
  attendance_record_id: string
  queue_item_id: string
  person_id: string
  entry_date: string
  /** The held pair the conflict is ABOUT — `subject_ref.punch_pair_id`. */
  punch_pair_id: string
}

/**
 * The `409` body when a `segment_conflict` resolution would push an existing `discretion`
 * above the resolved ceiling on the new base — PD-673 R8's second rule.
 *
 * It carries the ADJUSTMENT as well as the arithmetic, because «revise the discretion» is
 * the instruction and an operator who cannot see WHICH raise is in the way cannot follow
 * it. `previous_base_seconds` is the base the discretion was measured against when it was
 * accepted, and `new_base_seconds` the one this resolution would create; the difference is
 * the whole reason the same raise is legal today and refused tomorrow.
 */
export type DiscretionRecheckDetails = {
  attendance_record_id: string
  queue_item_id: string
  /** The raise that would now breach — the adjustment the operator must revise. */
  attendance_adjustment_id: string
  reason_code_id: string | null
  previous_base_seconds: SecondsObject
  new_base_seconds: SecondsObject
  /** `new_base + delta − previous_base` recomputed against the new base: the new excess. */
  excess_seconds: SecondsObject
  ceiling_seconds: SecondsObject
  ceiling_rule_id: string | null
  discretion_ceiling_hours: string
}

/**
 * The `422` body when a typed replacement would make the day LONGER than the evidence
 * behind it — PD-673 R8's third rule («A segment edit that lengthens time beyond its
 * evidence … is refused and must be a `discretion`»).
 *
 * `evidence_in_at` / `evidence_out_at` are the span the check measured against, and
 * `requested_in_at` / `requested_out_at` the replacement being written, so a QA run can
 * say «typed 06:00→19:00 against a 06:00→14:00 device pair» from the response alone.
 */
export type EvidenceSpanDetails = {
  attendance_record_id: string
  punch_pair_id: string
  evidence_in_at: string
  evidence_out_at: string
  requested_in_at: string
  requested_out_at: string
  evidence_seconds: SecondsObject
  requested_seconds: SecondsObject
  /** `requested − evidence`: how much past the machine the supervisor typed. */
  excess_seconds: SecondsObject
}

// ──────────────────────────────────────────────────────── out-of-roster gate

/**
 * `POST /attendance/{id}/accept-out-of-roster` — §5.3.8(1), the half of FR-ATT-6 that v1.0
 * implemented none of.
 *
 * An out-of-roster record is CAPTURED and CLASSIFIED — suppressing it would be exactly the
 * `IFERROR`-silent-zero disease of §5.8 — but «it does not become payable hours until a
 * station accepts it». This endpoint is that station, and the payload is nearly empty
 * because the decision IS the payload: a supervisor's identity and the moment, both taken
 * from the session and the clock, land in `out_of_roster_accepted_by/at`.
 *
 * It is a POSITIVE decision, not a default: the record sits in violet-50 on T-1 and T-2
 * until someone acts. There is deliberately no `un-accept` here — reversing payable hours a
 * supervisor already granted is a `correction` adjustment with a reason, visible in the
 * trace, not a flag quietly going back to false. Replays are idempotent by
 * `Idempotency-Key`: accepting an accepted record returns the stored response.
 */
export const acceptOutOfRosterSchema = z.strictObject({
  reason_code_id: id.nullable().default(null),
  note: reasonText.nullable().default(null),
})
export type AcceptOutOfRosterInput = z.infer<typeof acceptOutOfRosterSchema>

// ────────────────────────────────────────────────────────── the payable layer

/**
 * Step 2 of the trace: which `rounding` rule resolved and what it did.
 *
 * `granularity` and `applied_at` are the RULE TEMPLATE's own types rather than a second
 * copy of the vocabulary. `rounding` is a rule kind, its parameter schema is
 * `rules/templates/rounding.ts`, and the trace can only ever report a value that a rule
 * could hold — so this type widened for free when P3-T04 widened that template from one
 * granularity and one `applied_at` to spec §3's four and two (`exact_minutes`,
 * `nearest_quarter`, `nearest_half`, `nearest_hour`; `per_day`, `per_month_total`). Not one
 * line here was edited to make that happen, which is the whole argument for indexing into
 * `RoundingParameters` rather than restating the vocabulary: the values live in ONE file,
 * and `ROUNDING_GRANULARITIES` / `ROUNDING_APPLIED_AT` carry the same two lists as VALUES
 * for the layers that have to enumerate them.
 *
 * `applied` is the load-bearing field. `applied_at = per_month_total` means the DAY STAYS
 * EXACT and phase 5 rounds the month sum instead; over 26 days the two readings diverge by
 * up to ±3.25 h, so «the day was not rounded» is a fact the trace must state rather than a
 * silence the reader has to interpret. `per_day` is the default because it matches the
 * artifact a supervisor signs.
 *
 * `delta` is SIGNED. Rounding here is symmetric by construction — PRD §5.3.4, and §2.8
 * makes `always_up` / `always_down` unrepresentable rather than merely forbidden — so a
 * month of deltas should sum to something near zero, and a trace that only ever shows
 * positive deltas is evidence the rule is not the rule it claims to be.
 */
export type PayableRoundingStep = {
  rule_id: string | null
  rule_set_version_id: string | null
  granularity: RoundingParameters['granularity']
  applied_at: RoundingParameters['applied_at']
  applied: boolean
  from: SecondsObject
  to: SecondsObject
  delta: SecondsObject
}

/**
 * Step 3 of the trace: one adjustment, in the order it was applied.
 *
 * `running_seconds` is what the base became AFTER this row. It exists so the reader never
 * has to add anything: «الجهاز قال 11:22 · تدوير ربع ساعة ‎−7د · سماح ‎0 · تقدير ‎+30د ·
 * المدفوع 11:45» reads top to bottom, and any client that recomputed the running total
 * would be a second implementation of the payable layer.
 *
 * `delta` is `to_seconds − from_seconds` and is ALWAYS ZERO for `grace`, by the CHECK. That
 * zero is the whole distinction rendered: the reader sees that the rule fired and sees that
 * it added nothing.
 *
 * `ceiling` and `above_ceiling` are recorded AS THEY WERE when the adjustment was written.
 * BR-16's ceiling is a rule parameter and rule parameters move; an old discretion re-judged
 * against today's ceiling would show a supervisor as having exceeded a limit that did not
 * exist when he decided.
 */
export type PayableAdjustmentStep = {
  attendance_adjustment_id: string
  /** 1-based position in `at` order — the order the layer applied them in, not a sort hint. */
  ordinal: number
  kind: AdjustmentKind
  from_seconds: SecondsObject
  to_seconds: SecondsObject
  delta: SecondsObject
  running_seconds: SecondsObject
  reason_code_id: string | null
  /** Denormalised so the trace renders without a lookup round-trip per row. */
  reason_code_ar: string | null
  note: string | null
  rule_id: string | null
  override_id: string | null
  actor_id: string | null
  actor_name_ar: string | null
  approved_by: string | null
  at: string
  ceiling: SecondsObject | null
  above_ceiling: boolean
}

/**
 * Step 4: §5.3.8(1)'s acceptance gate, stated as a step even when it withholds nothing.
 *
 * `withheld_seconds` is what an unaccepted out-of-roster day does NOT contribute to payable
 * hours. It is zero unless `out_of_roster && accepted_by === null`, and when it is not zero
 * `payable_seconds` below is smaller than the adjustment chain's last `running_seconds` by
 * exactly this much — which is the only way a reader can tell a withheld day from a short one.
 *
 * The step is here because §2.8's `payable(record)` pseudocode never reads acceptance:
 * `base` goes through rounding and the adjustments and is returned. Taken literally, an
 * unaccepted out-of-roster record carries full payable hours into phase 4, and the half of
 * FR-ATT-6 the spec claims to implement has no enforcement point at all. Making the gate a
 * named field with its own number means an implementation that skips it produces a trace
 * that visibly contradicts itself.
 */
export type PayableOutOfRosterGate = {
  out_of_roster: boolean
  accepted_by: string | null
  accepted_at: string | null
  withheld_seconds: SecondsObject
}

/**
 * «لماذا هذا الرقم؟» for one attendance record: device seconds, then the rounding rule,
 * then every adjustment in order, then the answer. Read top to bottom by a supervisor who
 * is being asked why a man was paid 12 hours when the sheet says 11:22.
 *
 * Every quantity is integer seconds. Nothing here is decimal hours: the trace is the one
 * place where the exact number and the paid number sit beside each other, and a display
 * rounding in the middle of that comparison would hide the very thing being compared. The
 * client formats with the contracts' formatter, from `{ seconds }`, once.
 *
 * `trace_id` is not optional. CONVENTIONS §4: every money-producing response carries one,
 * and this response IS the money.
 */
export type PayableTrace = {
  attendance_record_id: string
  person_id: string
  employment_contract_id: string
  entry_date: string

  /** Step 1. What the machine said. `AttendanceRecordRow.device_seconds`, unchanged. */
  device_seconds: SecondsObject
  /** Step 2. */
  rounding: PayableRoundingStep
  /** Step 3, in `at` order. Empty is a legitimate answer and renders as a row saying so. */
  adjustments: readonly PayableAdjustmentStep[]
  /** Step 4. */
  out_of_roster_gate: PayableOutOfRosterGate
  /** Step 5. What reaches phase 4, phase 5 and the invoice. */
  payable_seconds: SecondsObject

  /**
   * Which activated rule set the `rounding` and `grace_policy` resolutions came from
   * (INV-15: activated sets are immutable, so this pins the answer for good).
   */
  rule_set_version_id: string | null
  /** True while a pair is still open or a station has not signed — the number can still move. */
  provisional: boolean
  computed_at: string
  trace_id: string
}

/**
 * What `POST /attendance/manual`, `PUT /attendance/{id}` and
 * `POST /attendance/{id}/accept-out-of-roster` return.
 *
 * §4's row says «record + adjustment». The trace rides along because the number changed and
 * the caller is a screen that has to explain it: a client that gets a new `payable_seconds`
 * with no reason attached will either show it bare or re-derive the reason, and re-deriving
 * it is a second implementation of §2.8. `adjustment` is null on the create and accept
 * paths, where nothing was adjusted.
 */
export type AttendanceWriteResult = {
  record: AttendanceRecordRow
  adjustment: AttendanceAdjustmentRow | null
  payable: PayableTrace
  trace_id: string
}

// ─────────────────────────────────────────────────────── the person's day

/**
 * The two person-day alert kinds, taken from `QUEUE_KINDS` rather than restated. Every
 * alert below also exists as a `review_queue_item` of the same kind; this type is the
 * screen's view of it, and `Extract` is what stops the two lists drifting.
 */
export type PersonDayAlertKind = Extract<QueueKind, 'over_16h_person_day' | 'over_24h_person_day'>

/** One record's share of a person-day total — §5.4.5's «two records side by side». */
export type PersonDayContribution = {
  attendance_record_id: string
  employment_contract_id: string
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  site_name_ar: string
  payable_seconds: SecondsObject
  /** Null on a totals-only row; their absence is why the check below degraded. */
  in_at: string | null
  out_at: string | null
  times_unknown: boolean
}

/**
 * FR-ATT-9, §5.3.5, §5.4.5 — and the alert v1.0 could not have raised.
 *
 * IT IS COMPUTED ON THE PERSON'S DAY, ACROSS ALL CONTRACTS AND STATEMENTS, NOT ON THE ROW.
 * عتويل works 16-hour days on one contract and never trips a row-level check; the man who
 * appears on two Cementra statements for the same Tuesday does, and only a sum across
 * contracts can see him. This extends validation §7-3 from cross-statement to cross-contract.
 * (In phase 3 a «statement» reaches the database as `attendance_record` rows with
 * `times_unknown = true`, so the sum over records IS the sum over contracts and statements.)
 *
 *   > 16 h → `over_16h_person_day`, an ALERT AND NEVER A BLOCK. The client's reality
 *            genuinely includes 18 h and 22 h days; a system that refused them would be
 *            refusing the truth, and the operator would go around it.
 *   > 24 h → `over_24h_person_day`, a hard flag at `severity = 'critical'`. Twenty-five
 *            hours in a day did not happen; something upstream is wrong.
 *
 * `degraded_to_day_sum` is §5.4.5's honesty requirement made into a field. Concurrency
 * detection REQUIRES time-stamped attendance; on a `times_unknown` record (PD-126, PD-198)
 * the check falls back, for that record's contribution, to `Σ hours ≤ 24`, and the UI must
 * say which check ran — «a check that silently does less is worse than one that refuses».
 */
export type PersonDayAlert = {
  person_id: string
  entry_date: string
  kind: PersonDayAlertKind
  severity: QueueSeverity
  /** Σ `payable_seconds` over every record of this person on this entry day. */
  total_seconds: SecondsObject
  /** 16 h or 24 h in seconds — carried so the client never hard-codes 57 600. */
  threshold_seconds: SecondsObject
  /**
   * From the resolved `queue_sla` rule. Both kinds default to `false`: §5.3.8 reserves
   * close-blocking for `unauthorised_overtime` (and phase 5's `negative_rest_gap`), and
   * PRD §5.3.5 is explicit that even the 24 h flag is a flag and not a refusal.
   */
  blocks_close: boolean
  degraded_to_day_sum: boolean
  /** Every record that contributed, so the alert can be judged without another request. */
  contributions: readonly PersonDayContribution[]
  review_queue_item_id: string | null
}

// ───────────────────────────────────────────────── T-4, the person's month

/**
 * One day of one contract's strip on T-4.
 *
 * `hours` AND `payable_seconds` are the same fact at two precisions and both are here on
 * purpose: `hours` is the ONLY one the cell renders (the same string T-1's grid renders,
 * through the same `<Num>`, so two screens showing one day can never disagree), and
 * `payable_seconds` is what the drawer, the tooltip and any roll-up read, so nothing
 * accumulates a display rounding thirty-one times.
 *
 * INV-7 lives in the nullability: `hours === null` and `payable_seconds === null` mean NO
 * RECORD; `"0.0"` and `{ seconds: 0 }` mean a recorded zero-hour day. Blank and zero are
 * different answers to «did this man work?» and the grid draws them differently.
 *
 * `day_kind` is the TINT and `out_of_roster` is the FACT, and they are separate fields
 * because a day can be both «عمل» by the roster's reckoning and out of roster by this
 * contract's — the prototype made them mutually exclusive and could then not render an
 * out-of-roster day that was also a Friday. Phase 4's `day_classification` owns `day_kind`
 * the moment it lands; phase 3 derives it from the roster day and this record.
 */
export type PersonMonthDayCell = {
  /** 1-based day of the month. The strip's axis is LTR (PRD §6.0(3)) even though the page is RTL. */
  day: number
  date: string
  attendance_record_id: string | null
  payable_seconds: SecondsObject | null
  /** As `hoursString`: one decimal place, or null for no record. */
  hours: string | null
  day_kind: AttendanceDayKind
  source: SourceFlag | null
  /** Derived in SQL from correction/repair/discretion adjustments. */
  corrected: boolean
  /** True when any adjustment of kind ≠ grace exists (§2.8) — the corner mark. */
  adjusted: boolean
  /**
   * The shift ran past midnight; it still renders ONCE, on its entry day, with a crossing
   * marker. BR-5a's split into two calendar days is phase 4's and appears in the tooltip.
   */
  crosses_midnight: boolean
  out_of_roster: boolean
  /** False while the record is evidence and not yet payable hours (§5.3.8(1)). */
  out_of_roster_accepted: boolean
  /** No clock times behind this number; the concurrency check degraded for this day. */
  times_unknown: boolean
  /** A signed `daily_sheet` on this day (PD-143, PD-244) — the ONLY cell lock in phase 3; the closed
   *  period is the COLUMN lock the client reads from `locked_days`. */
  locked: boolean
  /** What the roster suggested (§2.10), kept even after the value was edited. */
  suggested_seconds: SecondsObject | null
  /** The day's attendance fact — status and lateness as the policies in effect judged them. */
  attendance: AttendanceDayFact
  /**
   * PD-673 R1: the day's EFFECTIVE segments, same shape and same filter as T-1's
   * `GridCell.segments` — attributed to this contract, this `entry_date`, not superseded.
   * `[]` rather than `null` for the reason given on `GridCell.segments`: a legacy
   * totals-only day has a record and no clocks, and this field is how T-4's drawer tells
   * that apart from a day nobody recorded.
   */
  segments: readonly AttendanceSegment[]
  /**
   * The SUPERSEDED segments for the same day, present only when the caller asked with
   * `include_superseded=true` — and `[]` otherwise, never `null`, so a client branches on
   * the query flag it sent and not on the shape that came back.
   *
   * R2 makes these permanently readable evidence: «a correction of what happened supersedes
   * a segment (`superseded_by_pair_id`); the superseded segment and its events stay
   * readable as evidence». T-4 is where a supervisor looks when a day «looks wrong» and the
   * answer is that the machine's first pairing was wrong and a human re-paired it — so this
   * is on demand rather than always, because on an ordinary month it is empty for every one
   * of the 31 × N cells and shipping it would triple the payload to carry nothing.
   */
  superseded_segments: readonly AttendanceSegment[]
  /**
   * The SAME person-day predicate T-1's `GridCell.has_open_evidence` carries (`grid.ts:304`),
   * with the SAME meaning and from the same reader (`loadOpenEvidence`, one statement for the
   * whole month): an OPEN `unpaired_punch` or `orphan_out` for this person on this date — a
   * lone IN (a check-in displaced mid-stream included) or a lone OUT that is neither the
   * approved day nor an effective segment (PD-673 R6, study §12.1). A `segment_conflict` is
   * NOT one of the two: an open conflict leaves the approved segments and the payable hours
   * unchanged and is reported on the day's `attendance` fact, so this flag stays `false` and
   * the two screens' conflict branches cannot silently become one.
   *
   * THE GRAIN IS THE PERSON-DAY, not the contract, and that is why both contract strips of one
   * man repeat it (`queue.ts:95-98`: the item names no contract, and `punch_event` has no
   * contract column). It is one read for the month, not a per-cell query.
   */
  has_open_evidence: boolean
  /**
   * The SAME dated per-contract predicate as T-1's `GridCell.contract_exempt` (`grid.ts:350`),
   * read from `facts/fixed-pay-exempt.ts` and nowhere else: the person is flagged AND
   * `pay_rate_kind = 'monthly'` AND the `fingerprint_exempt_policy` in force ON THIS DATE
   * resolves to `fixed_salary_no_premiums` (PD-673 R9, study §12.1 and §14). Not
   * `person.fingerprint_exempt` — an undated flag whose resolved policy may still price the
   * day from attendance — and not derivable from `hours === null`, because a rest day and a
   * not-yet-worked day are blank without being exempt. An exempt day therefore reads
   * «معفى من البصمة» with nothing to fill, beside the same sentence T-1 prints.
   */
  contract_exempt: boolean
}

/**
 * Totals for one contract's month, or (on the response root) for the person's whole month.
 *
 * `basic`, `ot_authorised`, `ot_unauthorised`, `rest` and `holiday` are PHASE 4'S and are
 * `null` until it lands — rendered as «—», NEVER as 0 (§2.12). A zero there would be a
 * claim that the man worked no overtime, which is a different statement from «this system
 * cannot classify yet», and the second one is true.
 *
 * `required` is المطلوب, COPIED from phase 2's `/required-hours` projection and never
 * recomputed here: it is GET-only, it is not stored on any row, and INV-2 forbids the column
 * names it used to be stored under. `null` means no assignment segment covers the period —
 * a real answer (`BreakdownEntry.source = 'none'`) and not a zero.
 */
export type PersonMonthTotals = {
  /** Σ `device_seconds`: what the machines said, before anything was applied. */
  device: SecondsObject
  /** Σ `payable_seconds`: «فعلي» on the screen, and the number phase 5 prices. */
  payable: SecondsObject
  required: SecondsObject | null
  basic: SecondsObject | null
  ot_authorised: SecondsObject | null
  ot_unauthorised: SecondsObject | null
  rest: SecondsObject | null
  holiday: SecondsObject | null
  /** Days with a record at all — INV-7's count predicate, row existence and not the number. */
  recorded_days: number
  /** Of those, days recorded as zero. Reported separately because they are not absences. */
  zero_days: number
  out_of_roster_days: number
  /** The supervisor's outstanding decisions (§5.3.8(1)); these hours are withheld today. */
  unaccepted_out_of_roster_days: number
  /** Days carrying any adjustment of kind ≠ grace. */
  adjusted_days: number
}

/**
 * One contract's calendar strip. T-4 is §6.4.1's «a row is a contract» turned around: the
 * person is fixed and each of his contracts gets a strip, because «multi-contract is the
 * normal case, not an edge case» (§5.1) and a screen that shows one contract at a time
 * cannot show the thing that is wrong.
 */
export type PersonMonthContractStrip = {
  employment_contract_id: string
  /** 0408 coverage for this live contract-month, including the newest covering request. */
  classification_coverage: ClassificationCoverage
  job_title_ar: string
  department_id: string | null
  department_name_ar: string | null
  site_id: string
  site_name_ar: string
  attendance_type: AttendanceType
  /** From the contract's dated validity: days of this period the man was employed on it. */
  employed_days: number
  /** Exactly `days_in_month` entries, day 1 first, including days with no record. */
  cells: readonly PersonMonthDayCell[]
  totals: PersonMonthTotals
  /** This contract's month of attendance facts, counted (G-21). */
  attendance: AttendanceMonthSummary
}

/**
 * The person's own strip: one entry per day of the month, summed across every contract.
 *
 * This is the row a single contract can never draw. `claimant_contract_count` is what makes
 * the >16 h and >24 h alerts legible — three contracts claiming the same Tuesday is a
 * different problem from one contract claiming twenty-six hours, and the number says which.
 */
export type PersonDayTotal = {
  day: number
  date: string
  /** Σ across contracts. `null` when NO contract has a record that day (INV-7). */
  payable_seconds: SecondsObject | null
  /** As `hoursString`, or null. */
  hours: string | null
  /** Contracts with a record of more than zero seconds — never counts a recorded zero. */
  claimant_contract_count: number
  record_count: number
  /** The worse of the day's alerts, when there is one. */
  alert: PersonDayAlertKind | null
}

export const personMonthQuerySchema = z.object({
  person: id,
  period: periodString,
  /**
   * PD-673 R2: the superseded segments, which exist forever as evidence, are OFF by
   * default. The preprocess spelling is `gridQuerySchema.exceptions_only`'s verbatim
   * (`grid.ts:103-106`, cited by every sibling `include_*` flag in this package) because
   * these arrive as query strings and `"false"` is a TRUTHY STRING — without it a client
   * that sends `?include_superseded=false` would receive the evidence it asked not for.
   */
  include_superseded: z.preprocess(
    (v) => (v === undefined ? undefined : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().default(false),
  ),
})
export type PersonMonthQuery = z.infer<typeof personMonthQuerySchema>

/**
 * `GET /attendance/person-month?person=&period=` → T-4.
 *
 * INV-9: `rows` is the list (one per contract), `total_row_count` is counted server-side
 * over the FULL set, and `totals` is computed over that same full set — never over a page,
 * and never by the client. `person_days` and `alerts` are not paginated lists but derived
 * series of fixed length (`days_in_month`) and of whatever the detectors found, which is why
 * they sit beside `rows` rather than each carrying their own count.
 *
 * `totals` at the root is the PERSON'S month across contracts, in the same shape as a
 * strip's. It is deliberately not the sum a client would get by adding the strips: a
 * person-day that breached 24 h is still counted once here, and `recorded_days` at the root
 * counts DAYS, not (contract, day) pairs.
 */
export type PersonMonthResponse = {
  person_id: string
  person_name_ar: string
  /** The number a supervisor searches by; `PersonRow` carries the rest of the identity. */
  job_no: string | null
  period: string
  days_in_month: number

  /** 0408 coverage over every live contract belonging to this person in the month. */
  classification_coverage: ClassificationCoverage

  rows: readonly PersonMonthContractStrip[]
  total_row_count: number
  totals: PersonMonthTotals
  /** Σ of the strips' attendance summaries — contract-days, like every strip count (G-21). */
  attendance: AttendanceMonthSummary

  person_days: readonly PersonDayTotal[]
  /** Every person-day alert in the period, with its contributing records attached. */
  alerts: readonly PersonDayAlert[]
  /** Days of the period inside a closed payroll period (phase 5). Empty until it lands. */
  locked_days: readonly number[]
  trace_id?: string
}
