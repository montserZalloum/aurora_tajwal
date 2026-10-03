import { createHash } from 'node:crypto'
import {
  admissibleResolutionKinds,
  queueSlaParameters,
  resolveQueueSla,
  subjectRefKeysFor,
  type AdjustmentKind,
  type OtAuthorizationStatus,
  type OtScopeKind,
  type QueueKind,
  type QueueSeverity,
  type QueueSlaParameters,
  type QueueStatus,
  type ResolutionKind,
  type ResolvedQueueSla,
  type SegmentOrigin,
  type SourceFlag,
  type SubjectRefByQueueKind,
} from '@tajwal/contracts'
import { ownerPool } from '../../setup.js'
import { seedReasonCode, seedStoredObjectFixture } from '../p0/index.js'
import { dateOf, daysInMonth } from '../p2/index.js'

/**
 * `department_id` is nullable on both `attendance_record` (0301:39) and
 * `overtime_authorization` (0303), and neither of the two fixtures above may return a NULL one:
 * a record with no department vanishes from `attendance_record_grid` (0301:122-123) instead of
 * failing, and an authorisation with no department cannot satisfy
 * `overtime_authorization_department_scope_agrees` (0303:95-96). Both helpers always WRITE one;
 * this asserts that what came back has one, which is the case an `ON CONFLICT ... DO NOTHING`
 * no-op onto somebody else's row could otherwise slip through.
 */
function assertDepartment(departmentId: string | null, rowId: string): string {
  if (departmentId === null) {
    throw new Error(
      `attendance fixture: row ${rowId} came back with a NULL department_id. A record with no ` +
        'department disappears from the grid rather than failing (0301:122-123), so a fixture ' +
        'must never produce one — carried-forward 39.',
    )
  }
  return departmentId
}


/**
 * Phase-3 fixtures — the writers that go THROUGH a trigger, and the four tables that hang
 * off `attendance_record`.
 *
 * Split out of `p3/index.ts` because `seedAttendanceRecordFixture` is the most-shared
 * helper in the phase and the only one in the repository that has to open a transaction of
 * its own to get an INSERT past a trigger. A helper that a reviewer cannot hold in one
 * screen is a helper whose one hostile line — the `set_config` — nobody re-reads.
 *
 * WHAT THIS FILE OWNS. §A.2.10–§A.2.15 of
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md`: `attendance_record` (0301),
 * `attendance_adjustment` (0301), `review_queue_item` (0302), `overtime_authorization`
 * (0303) and `daily_sheet` (0305). The device registry, the ingestion tables, the rule
 * layer and the sync surface are elsewhere; nothing here imports `p3/index.ts`, so the two
 * files can be edited in the same wave without either lane waiting on the other.
 *
 * THE FOUR HOUSE RULES THAT SHAPE EVERY LINE BELOW.
 *
 *   **Every write goes through `ownerPool()`** (`api/test/setup.ts:29`). The app role has
 *   no TRUNCATE and no INSERT on the append-only tables, and — the part that surprises —
 *   `ownerPool()` is not an escape from 0301's payable guard either: that trigger is not
 *   role-gated and refuses the owner exactly as it refuses the application role. See
 *   `seedAttendanceRecordFixture`'s first guarantee.
 *
 *   **No helper accepts a value a trigger owns.** In this phase that is
 *   `attendance_record.out_of_roster` (`0301:235-297`, an AFTER INSERT/UPDATE **statement**
 *   trigger over `rostering_day()`) and `attendance_record.version` (`0301:308-336`). Both
 *   are RETURNED, never taken. `0301:56` says it in the column's own comment: «Maintained by
 *   the triggers below; never written by a service».
 *
 *   **Truncation is per TEST, not per file** (PD-147 — `setup.ts:123-126` is a `beforeEach`,
 *   108 lines below a header that says «before each test file»). Nothing here caches a row
 *   id, a role id or an SLA blob across calls: every default is either derived from the
 *   arguments or read back out of the database in the same call. The one module-level piece
 *   of state in this file is `adjustmentSequence`, and it **never reaches a column**: it is
 *   a call counter that goes into a derived ID and nothing else, so two adjustments seeded
 *   in one test are two rows rather than one id twice. It does NOT reset with a truncation,
 *   and nothing needs it to — an id has to be unique, not stable. The `seq` COLUMN is a
 *   different number entirely: a `max(seq) + 1` sub-select inside the INSERT, against a
 *   table that is empty again after a truncation and therefore restarts at 0 with it.
 *
 *   **A helper that can raise a CHECK owns the CHECK.** A fixture error is the one failure
 *   mode P3-T03 is forbidden to produce, so each helper's doc comment lists the constraints
 *   it satisfies by file and line, and every guard below throws a NAMED error naming the
 *   helper the caller should have reached for instead of letting Postgres answer with a
 *   five-digit SQLSTATE two layers from the case being written.
 */

// --------------------------------------------------------------------------- ids

/** The actor every row here is stamped with, so a stray fixture row is greppable. */
export const ATTENDANCE_FIXTURE_ACTOR = 'fixture'

/**
 * Deterministic, 26 characters, derived from the row's own natural key — the same shape
 * and the same reasoning as `p3/index.ts`'s `deviceFixtureId`: the same arguments are the
 * same row, so a helper called twice from two `beforeEach` blocks is idempotent rather
 * than a `23505` about a primary key nobody chose.
 */
function attendanceFixtureId(prefix: string, ...parts: readonly string[]): string {
  const digest = createHash('sha256').update(`${prefix}:${parts.join('|')}`).digest('hex')
  return `${prefix}${digest}`.slice(0, 26)
}

// ------------------------------------------------------- PD-673 R1 the segment writer

/**
 * THE SHIFT WINDOW a derived segment is placed on when a caller named no instants.
 *
 * **A FIXED 08:00, NOT THE ROSTER.** The roster is not the point here and reading it would be
 * the second way to get this wrong: `rostering_day()` is a MONTH walk per call (0301:299-304's
 * own comment), 100 spec files import this helper, and a derived instant that MOVED with the
 * roster would make a spec's asserted `in_at` depend on which roster fixture happened to be
 * seeded. The product's own shift-grouping rule (§16) only decides which DAY a segment belongs
 * to; it never invents the instant, and neither does this.
 *
 * 20:00 is the end, so an 8 h day is 12:00→20:00 and a 12 h night shift is 08:00→20:00 next
 * day. That reproduces the shape `segmentSeconds` has always written, which is why the two
 * paths agree on an ordinary day and a caller can migrate one into the other by eye.
 */
const FIXTURE_SHIFT_END_HOUR = 20

/**
 * The standard fixture day: 08:00 → 20:00 Asia/Amman, i.e. 12 hours ending at
 * `FIXTURE_SHIFT_END_HOUR` (see `derivedSegmentInstants`).
 *
 * The LENGTH is a fixture convention, not a product rule: nothing in PD-673 says a day is
 * 8 or 12 hours, and a segment's duration is whatever the two instants say. What matters is
 * that a caller who names no hours still gets a NON-EMPTY segment, because R1 makes an
 * attended day one or more complete segments and the cut-over has no hours-only row left to
 * fall back on. Kept as one named constant rather than an inline 8×3600 so a spec that
 * asserts on the derived instants has a single place to read the convention from.
 */
const FIXTURE_SHIFT_SECONDS = 8 * 60 * 60

/**
 * R1: a SEGMENT may last up to 24 h. A person-DAY may be longer than that — `1150` names the
 * state `over_24h_person_day` — so a day over this is several consecutive segments, never one
 * window the product itself refuses to record. See `seedAttendanceMonthFixture`.
 */
const MAX_SEGMENT_SECONDS = 24 * 60 * 60

/** Roster-free derived instants for a day of `seconds`, ending 20:00 Asia/Amman (see above). */
export function derivedSegmentInstants(entryDate: string, seconds: number): {
  inAt: string
  outAt: string
} {
  const outAt = new Date(`${entryDate}T${String(FIXTURE_SHIFT_END_HOUR).padStart(2, '0')}:00:00+03:00`)
  const inAt = new Date(outAt.getTime() - seconds * 1000)
  return { inAt: inAt.toISOString(), outAt: outAt.toISOString() }
}

type SegmentInsertContext = {
  client: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }> }
  legalEntityId: string
  personId: string
  employmentContractId: string
  entryDate: string
  /**
   * These windows were DERIVED from a length, not stated by the caller
   * (`derivedSegmentInstants`), so the fixture may move them.
   *
   * One person's day is a SEQUENCE (R1), and `1151`'s
   * `punch_pair_effective_segments_do_not_overlap` refuses two effective segments covering the
   * same minutes. Every derived window ends at the same clock, so two records for one person
   * on one day — two contracts, which is ordinary (an addendum, a split contract) and is the
   * `over_16h_person_day` case several specs exist to test — used to collide. The caller
   * cannot express «after whatever I already have», because it cannot know what that is, so
   * the fixture places a derived window after the last effective segment of that person's day.
   *
   * ONLY for derived windows, and only the START moves: a caller who stated its own instants
   * has said exactly when the work happened, and the fixture has no business moving that.
   */
  windowsAreDerived?: boolean
}

/**
 * WRITE THE COMPLETE SEGMENTS OF ONE ATTENDED DAY (PD-673 R1), inside the caller's transaction.
 *
 * **WHY THIS EXISTS AND WHY IT IS THE DEFAULT.** `attendance_record_has_effective_segment`
 * (1150:342-375) is a `DEFERRABLE INITIALLY DEFERRED` CONSTRAINT trigger on `attendance_record`:
 * at COMMIT it refuses any record whose `(contract, entry_date)` has no effective, complete,
 * attributed `punch_pair`. WS-F's owner ruling (3 Oct) sets
 * `attendance_segment_cutover.segments_required_from = '2000-01-01'`, so from that commit on
 * there is NO untimed attendance row anywhere. A fixture that wrote `device_seconds` and no
 * segment was legal only while the gate was closed — which is the shipped product, not the
 * post-cut-over product. Hence: the default path here writes events + pair + record together,
 * and `device_seconds` is the Σ of the segments, which is R3's own definition
 * (`records/record-upsert.ts:161-175`).
 *
 * **ORIGIN AND ACCEPTANCE, IN ONE PLACE.** R1's four origins have different obligations:
 * `supervisor_typed` and `roster_suggestion_accepted` must record WHO accepted them once the
 * cut-over date is set (1150:154-160, a trigger rather than a CHECK so pre-cut-over rows keep
 * updating), and R5 wants the accepted suggestion's instants stored beside the accepted ones.
 * A machine needs none of it, so `device` and `device_repaired` write neither. The acceptor
 * defaults to a real staff `user_account` of the record's legal entity — `accepted_by` is an
 * FK, and a fixture string that were not a user id would be a `23503` two layers from the case
 * being written.
 *
 * **`duration_seconds` IS COMPUTED, NEVER TAKEN.** `punch_pair_duration_is_exact` (0300) CHECKs
 * it against `EXTRACT(epoch FROM out_at - in_at)`, so a service cannot round on the way in.
 * The same instant arithmetic gives the Σ that `device_seconds` must equal, which is why the
 * record's own number and the segment behind it can never disagree.
 *
 * **THE ONE THING THIS CANNOT DO.** The `has_effective_segment` trigger has NO test-only
 * escape — unlike `attendance_record_refuses_times_unknown`, which honours
 * `tajwal.allow_legacy_times_unknown` (1150:301-303). So a caller that explicitly wants an
 * untimed record (`segments: false`, or the legacy `timesUnknown: true` probes) is refused at
 * COMMIT the moment the cut-over date is set, and the ONLY way through is to have no such row.
 * That is reported to the owner rather than worked around here: adding a DB escape is F1's
 * call (migrations after 1155), not a fixture's.
 */
async function insertSegments(
  context: SegmentInsertContext,
  segments: readonly AttendanceSegmentFixture[],
): Promise<{ effectiveSeconds: number; pairIds: string[] }> {
  const { client, legalEntityId, personId, employmentContractId, entryDate } = context

  // ONE lookup for the whole batch, and only when an origin actually needs an acceptor.
  let defaultAcceptorId: string | null = null
  const needsAcceptor = segments.some(
    (segment) =>
      (segment.origin ?? 'device') === 'supervisor_typed' ||
      (segment.origin ?? 'device') === 'roster_suggestion_accepted',
  )
  if (needsAcceptor) {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM user_account
        WHERE legal_entity_id = $1 AND realm = 'staff' AND status = 'active'
        ORDER BY created_at LIMIT 1`,
      [legalEntityId],
    )
    defaultAcceptorId = rows[0]?.id ?? null
    if (defaultAcceptorId === null) {
      throw new Error(
        `insertSegments: a supervisor_typed / roster_suggestion_accepted segment for ` +
          `${employmentContractId} on ${entryDate} must name an accepting user (PD-673 R1/R5, ` +
          `enforced by punch_pair_acceptance_is_recorded), and legal entity ${legalEntityId} ` +
          'has no active staff account. Seed one with seedUserFixture, or pass `acceptedBy`.',
      )
    }
  }

  let effectiveSeconds = 0
  const pairIds: string[] = []

  // SEQUENCE A DERIVED DAY AFTER THE ONE THIS PERSON ALREADY HAS. See `windowsAreDerived`.
  // One lookup, and only when the caller left the window to us — a stated window is never
  // moved, because a stated instant is evidence and a derived one is a convention.
  let derivedOffsetMs = 0
  if (context.windowsAreDerived && segments.length > 0) {
    const { rows } = await client.query<{ last_out_at: string | null }>(
      `SELECT max(out_at) AS last_out_at
         FROM punch_pair
        WHERE person_id = $1
          AND entry_date = $2
          AND superseded_by_pair_id IS NULL
          AND held_by_item_id IS NULL
          AND in_at IS NOT NULL
          AND out_at IS NOT NULL`,
      [personId, entryDate],
    )
    const lastOut = rows[0]?.last_out_at ? new Date(rows[0].last_out_at).getTime() : null
    if (lastOut !== null) {
      const firstIn = new Date(segments[0]!.inAt).getTime()
      if (firstIn <= lastOut) derivedOffsetMs = lastOut - firstIn
    }
  }

  for (const [index, segment] of segments.entries()) {
    const origin = segment.origin ?? 'device'
    // The SEQUENCE offset applies to the whole window, so the LENGTH the caller asked for is
    // unchanged — only where the day places it. `device_seconds` is the Σ of these durations
    // (R3), so moving the window must not move the money.
    const inAt = new Date(new Date(segment.inAt).getTime() + derivedOffsetMs)
    const outAt = new Date(new Date(segment.outAt).getTime() + derivedOffsetMs)
    if (Number.isNaN(inAt.getTime()) || Number.isNaN(outAt.getTime())) {
      throw new Error(
        `insertSegments: segment ${index} of ${employmentContractId} on ${entryDate} has an ` +
          `unparseable instant (${segment.inAt} → ${segment.outAt}). R1's unit is two clocks, ` +
          'and a wall-clock pair with no offset is not one.',
      )
    }
    if (outAt.getTime() <= inAt.getTime()) {
      throw new Error(
        `insertSegments: segment ${index} of ${employmentContractId} on ${entryDate} is ` +
          `${segment.inAt} → ${segment.outAt}, and punch_pair_order (0300) requires out_at > ` +
          'in_at. R1\'s 24 h form is equal CLOCKS plus the generated crosses_midnight, which ' +
          'means the OUT instant is the next calendar day — not the same one.',
      )
    }
    const durationSeconds = Math.round((outAt.getTime() - inAt.getTime()) / 1000)
    const accepted = origin === 'supervisor_typed' || origin === 'roster_suggestion_accepted'
    const acceptedBy = accepted ? (segment.acceptedBy ?? defaultAcceptorId) : null
    // `punch_pair_manual_has_no_events` (0300) demands NULL event ids for pairing_method
    // 'manual', and a device segment is the one that carries them. The default method is
    // therefore origin-derived: a machine's pairing came from a pairing rule, a supervisor's
    // did not.
    const pairingMethod =
      segment.pairingMethod ?? (origin === 'device' || origin === 'device_repaired'
        ? 'state_machine'
        : 'manual')
    const pairId = attendanceFixtureId('PPRF', employmentContractId, entryDate, String(index))
    await client.query(
      `INSERT INTO punch_pair
         (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
          out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
          origin, confidence, person_id, employment_contract_id, note, created_by,
          accepted_by, accepted_at, suggested_in_at, suggested_out_at, held_by_item_id)
       VALUES ($1, $2, NULL, NULL, NULL, NULL, $3::timestamptz, $4::timestamptz, $5::date, $6,
               $7, $8, $9, $10, $11, $12, $13, $14, $15::timestamptz,
               $16::timestamptz, $17::timestamptz, $18::text)
       ON CONFLICT (id) DO NOTHING`,
      [
        pairId,
        legalEntityId,
        inAt.toISOString(),
        outAt.toISOString(),
        entryDate,
        durationSeconds,
        pairingMethod,
        origin,
        origin === 'device' || origin === 'device_repaired' ? 'machine' : 'manual',
        personId,
        employmentContractId,
        segment.note ?? null,
        ATTENDANCE_FIXTURE_ACTOR,
        acceptedBy,
        // Derived from the day, not from the clock, for the same reason `captured_at` is:
        // nothing in this file reads `now()`.
        accepted ? `${entryDate}T21:00:00+03:00` : null,
        segment.suggestedInAt ?? null,
        segment.suggestedOutAt ?? null,
        // R3: a HELD segment is kept but never summed, so it contributes no seconds here.
        segment.heldByItemId ?? null,
      ],
    )
    if (!segment.heldByItemId) effectiveSeconds += durationSeconds
    pairIds.push(pairId)
  }
  return { effectiveSeconds, pairIds }
}

// ------------------------------------------------------- §A.2.10 attendance_record

/**
 * ONE COMPLETE SEGMENT (PD-673 R1), as a fixture caller writes it.
 *
 * **POST-CUT-OVER THIS IS THE SHAPE OF AN ATTENDED DAY, NOT AN OPTION ON TOP OF ONE.** With
 * `attendance_segment_cutover.segments_required_from` set, `attendance_record_has_effective_segment`
 * (1150:342-375) refuses at COMMIT any record whose contract-day has no effective
 * `punch_pair`. So a fixture that writes hours and no segment is only legal while the gate is
 * closed — which is the state the running product is in, and NOT the state WS-F ships.
 *
 * `inAt`/`outAt` are ISO instants. A segment that crosses midnight needs no flag: `outAt` is
 * simply the next calendar day (R1's only 24 h spelling is equal clocks plus the generated
 * `crosses_midnight`, and `punch_pair_order` CHECKs `out_at > in_at` either way).
 */
export type AttendanceSegmentFixture = {
  /** ISO instant. Earlier than `outAt`; `punch_pair_order` (0300) CHECKs the rest. */
  inAt: string
  /** ISO instant. */
  outAt: string
  /**
   * R1's «who vouches». `supervisor_typed` and `roster_suggestion_accepted` REQUIRE
   * `acceptedBy`/`acceptedAt` once the cut-over date is set (1150:154-160) — the builder
   * supplies a real `user_account` when the caller names no acceptor.
   */
  origin?: SegmentOrigin
  /** Defaults to `manual` for typed/accepted origins and `state_machine` for device ones. */
  pairingMethod?: string
  /**
   * R5: an accepted segment records what the roster suggested beside what was accepted. Both
   * are shown on T-9 and hashed into fingerprint v2, so a caller asserting either passes them
   * here rather than patching the row after the fact.
   */
  suggestedInAt?: string | null
  suggestedOutAt?: string | null
  note?: string | null
  /** Names the accepting supervisor. Defaults to a staff `user_account` of the legal entity. */
  acceptedBy?: string | null
  /**
   * R7: a segment that overlaps an effective segment of the same person is stored HELD — kept,
   * never counted, never summed (R2/R3) — and names the open `segment_conflict` item that owns
   * the review. It is also the ONE way a witness can plant an overlapping segment, because
   * 1151's exclusion refuses two overlapping EFFECTIVE segments and has no test escape.
   *
   * A held segment contributes NOTHING to `device_seconds` (R3 sums effective segments only),
   * so naming one here never moves the money.
   */
  heldByItemId?: string | null
}

export type AttendanceRecordFixture = {
  id: string
  personId: string
  employmentContractId: string
  /** Read back, because `ON CONFLICT DO NOTHING` may have kept an earlier call's site. */
  siteId: string
  /** Read back beside `siteId`, and for the same reason — see the idempotency note. */
  departmentId: string
  entryDate: string
  /** Read back. `0301:308-336`'s `attendance_record_touch()` owns it; an INSERT starts at 1. */
  version: number
  /** Read back. `0301:235-297`'s statement trigger owns it — see guarantee 3. */
  outOfRoster: boolean
  /** Read back, because `ON CONFLICT DO NOTHING` may have kept an earlier call's number. */
  payableSeconds: number
  /** Read back beside `payableSeconds` for the same reason. */
  deviceSeconds: number
  /**
   * Read back off `out_of_roster_accepted_by`: true when the row CARRIES an acceptance,
   * whether this call set it or an earlier call for the same person-day did.
   */
  outOfRosterAccepted: boolean
  /**
   * PD-673 R1 — the ids of the EFFECTIVE segments behind this record, in the order they were
   * written. Empty for the explicit legacy shapes (`segments: false`, `timesUnknown: true`).
   * A spec that needs to hold, supersede or re-attribute one of them — the §15 arrival matrix,
   * the conflict witnesses — reads it here instead of re-deriving the fixture's id scheme.
   */
  pairIds: string[]
}

export type SeedAttendanceRecordOptions = {
  /**
   * R1/R5: names the supervisor who accepted a segment the fixture DERIVED from a length or
   * from `manual_in_at`/`manual_out_at`. Those arms are `supervisor_typed`, and `1150` refuses a
   * typed segment that names no accepting user — so a spec that seeds such a day and has no staff
   * `user_account` of its own passes one here instead of discovering the CHECK at COMMIT.
   */
  acceptedBy?: string | null
  /**
   * REQUIRED — see the deviation note in the doc comment. Everything else about who and
   * where is read off this row.
   */
  employmentContractId: string
  /** Defaults to the contract's own person. Given and different, it throws. */
  personId?: string
  /** Defaults to the contract's own site. */
  siteId?: string
  /** REQUIRED and non-nullable here even though `0301:39` is nullable — guarantee 4. */
  departmentId: string
  /** `yyyy-MM-dd`, Asia/Amman, the day the shift STARTED (BR-5, `0301:41-42`). */
  entryDate: string
  /**
   * **PD-673 R1 — THE COMPLETE SEGMENTS OF THIS ATTENDED DAY.**
   *
   * The DEFAULT, when omitted and no `punchPairId` is named, is ONE `device` segment derived
   * from `deviceSeconds` (falling back to `payableSeconds`) placed on the day's shift window —
   * so a caller that only ever passed hours keeps working, and post-cut-over it is segment-
   * backed rather than an untimed row the `attendance_record_has_effective_segment` trigger
   * (1150:342-375) refuses at COMMIT. Pass an explicit list for a split shift, an overnight, a
   * mixed-origin day, or a specific set of instants; pass `segments: false` to opt out
   * explicitly (a legacy negative probe, which needs the `tajwal.allow_legacy_times_unknown`
   * GUC escape because the DEFERRED trigger has none — see `insertSegments`).
   */
  segments?: readonly AttendanceSegmentFixture[] | false
  /** What the machine said. `0301:44-45`, NOT NULL DEFAULT 0 CHECK (>= 0). */
  deviceSeconds?: number
  /** `0301:46-47`. Non-zero declares the payable layer — guarantee 2. */
  payableSeconds?: number
  /** `0301:50-51`, NOT NULL, no DEFAULT, four Arabic literals. Default `'آلي'`. */
  sourceFlag?: SourceFlag
  suggestedSeconds?: number | null
  punchPairId?: string | null
  /**
   * PD-673 R8 — write ONE real `supervisor_typed` `punch_pair` of this length behind the
   * record, so the day's EFFECTIVE SEGMENT SECONDS is the number the caller meant. It is the
   * `segments` list, spelled as a length: `segments` keeps `supervisor_typed` and ends 20:00
   * on `entryDate`, exactly as this option always has.
   */
  segmentSeconds?: number
  manualInAt?: string | null
  manualOutAt?: string | null
  /** `0301:74`. A totals-only row carries no times — `0301:105-106`, guarantee 6. */
  timesUnknown?: boolean
  billable?: boolean
  /**
   * ISO instant. Defaults to 20:00 Asia/Amman on `entryDate` — DERIVED, not `now()`, so the
   * `captured_at` / `synced_at` ordering the sync specs assert does not move with the clock.
   */
  capturedAt?: string
  /**
   * Sets `out_of_roster_accepted_by` AND `_at` in a follow-up UPDATE, after the statement
   * trigger has run. Throws if the record did not come back out of roster — `0301:116-117`
   * refuses an acceptance on a rostered day, and that refusal is a `23514` a spec would
   * read as its own bug.
   */
  acceptOutOfRoster?: boolean
  /**
   * Whether the INSERT declares `tajwal.payable_recompute = 'on'`.
   *
   * DEFAULTS TO `payableSeconds !== 0`, which is what every ordinary caller wants. Pass
   * `false` WITH a non-zero `payableSeconds` to watch `0301:353-379` refuse the write:
   * that is the third of the three cases guarantee 2 must keep expressible, and routing it
   * through this helper is what keeps a spec from hand-rolling the eighteen-column INSERT
   * (and its `source_flag`, and its department) just to reach one trigger.
   */
  declarePayableLayer?: boolean
}

/**
 * ONE `attendance_record` row — the most-shared helper in the phase.
 *
 * **PRE-CONDITION, AND IT IS THE ONE THAT COSTS SPECS THEIR AFTERNOON (PD-137).** Without a
 * phase-2 roster covering `entryDate` for this contract, `0301:289-297`'s AFTER INSERT
 * statement trigger walks `rostering_day()`, finds no `work` day, and sets
 * `out_of_roster = true`. `record.ts:648-653`'s `PayableOutOfRosterGate` then WITHHOLDS the
 * whole day's payable seconds for an out-of-roster record nobody has accepted. So the row
 * lands, nothing raises, and the number the spec is about is silently zero — and the
 * likeliest «fix» is to assert the zero, which deletes the case.
 *
 * **Call `seedRosterCoverFixture` (`p2/index.ts:797`) first.** PD-137 makes it mandatory in
 * `c5`, `c7`, `c8`, `inv-07`, `inv-09-grid-totals`, `grace-vs-discretion`,
 * `person-day-alerts` and `out-of-roster` — eight files. `geographic-implausibility` is
 * deliberately NOT on that list: its check reads `site_id` and `in_at` only
 * (`device.ts:722-760`) and has no out-of-roster branch. And note what the cover helper's
 * own closing comment says: it proves each contract has at least ONE work day in the
 * period, not cover on any particular date — with a non-empty `restWeekdays`, a record
 * dated on a rest day is still out of roster. `outOfRoster` is RETURNED here so a caller
 * asserts rather than assumes.
 *
 * **Guarantee 1 — the payable guard, done the only way that works.**
 * `attendance_payable_only_by_layer()` (`0301:353-379`) is a BEFORE INSERT OR UPDATE **FOR
 * EACH ROW** trigger whose only escape is `current_setting('tajwal.payable_recompute',
 * true) = 'on'` (`0301:356`). Two things about it are counter-intuitive and both have cost
 * somebody a debugging session already:
 *   · **It is not role-gated.** `ownerPool()` is refused exactly as `appRolePool()` is.
 *     «Write it as the owner» is not the fix.
 *   · **Two `ownerPool().query()` calls land on two pooled connections**, so a `set_config`
 *     issued by the first never reaches the INSERT issued by the second.
 * The working pattern is `api/db/seed/p3/month.ts:592-623`, and this helper is that pattern:
 * ONE client off the pool, `BEGIN`, `SELECT set_config('tajwal.payable_recompute','on',
 * true)` — `is_local`, so it reverts at COMMIT regardless of what the pooled connection is
 * used for next — the INSERT, the read-back, `COMMIT`, and `client.release()` in a
 * `finally`.
 *
 * **Guarantee 2 — the flag is declared ONLY when it is needed.** `0301:359` fires only
 * `IF TG_OP = 'INSERT' AND NEW.payable_seconds <> 0`, and `0301:383-385` says outright that
 * «a record may be inserted with payable_seconds = 0 outside the layer». A helper that
 * declared the flag unconditionally would make **inv-07's central fixture — the recorded
 * zero — untestable**, because that spec would still pass with the guard dropped from the
 * schema. Three cases stay expressible:
 *   · `payableSeconds: 0` → no flag, succeeds.
 *   · `payableSeconds: 28800, declarePayableLayer: false` → raises `restrict_violation`,
 *     SQLSTATE **`23001`** (PD-151 — not `2F004`, which is `reading_sql_data_not_permitted`).
 *   · `payableSeconds: 28800` → flag declared, succeeds.
 *
 * **Guarantee 3 — `out_of_roster` and `version` are returned, never accepted.** There is no
 * `outOfRoster` option and there cannot be one: `attendance_set_out_of_roster()` overwrites
 * the column for every row the statement wrote, in one walk, after the INSERT. The value is
 * read back with a SELECT rather than a `RETURNING` clause, because `RETURNING` reports the
 * row as the BEFORE triggers left it and the AFTER STATEMENT trigger's UPDATE has not
 * happened yet. `acceptOutOfRoster` therefore runs as a follow-up UPDATE setting
 * `out_of_roster_accepted_by` and `_at` **together** (`0301:107-108`) on a record the
 * trigger has already flagged (`0301:116-117`).
 *
 * **Guarantee 4 — `departmentId` is REQUIRED and non-nullable.** `0301:39` makes the column
 * nullable, and `attendance_record_grid` indexes `(department_id, entry_date, person_id)`
 * (`0301:122-123`). A NULL-department record therefore **disappears from the grid rather
 * than failing**, so inv-09's totals and its `total_row_count` would agree about a set that
 * silently omits the row. Making it optional here is a green test over a hole.
 *
 * **Guarantee 5 — `source_flag` is always supplied.** `0301:50-51` is `TEXT NOT NULL CHECK
 * (source_flag IN ('آلي','يدوي','مقترح','مرحّل'))` with no DEFAULT.
 *
 * **Guarantee 6 — a `timesUnknown` record carries no times.**
 * `attendance_record_times_unknown_has_no_times` (`0301:105-106`) refuses a totals-only row
 * that also names a `manual_in_at` or a `punch_pair_id`; it is checked here so the message
 * names the option rather than the constraint.
 *
 * **The other constraints it owns.** `attendance_record_manual_pair` (`0301:101-103`) — the
 * two manual times travel together and `out > in`; `device_seconds >= 0` and
 * `payable_seconds >= 0` (`0301:44-47`); `suggested_seconds >= 0` (`0301:66`); the UNIQUE
 * `(person_id, employment_contract_id, entry_date)` (`0301:99`), which the derived id and
 * `ON CONFLICT DO NOTHING` make idempotent rather than fatal.
 *
 * **DEVIATION from §A.2.10, deliberate and recorded.** `employmentContractId` is REQUIRED
 * here where the handoff types it optional. There is no safe default to invent:
 * `seedContractFixture` (`p1:831`) is a bare INSERT with no `ON CONFLICT`, so a helper that
 * quietly built a contract would raise `23505` on its second call inside one test — and the
 * contract is the load-bearing input anyway, since the out-of-roster walk is per contract
 * and the UNIQUE key is per contract. A missing argument is now a `pnpm typecheck` failure
 * at authoring time instead of a fixture error at run time. `personId` and `siteId` stay
 * optional and are read off the contract.
 *
 * **Idempotency, and what the return value means.** The id is derived from
 * `(employmentContractId, entryDate)` and the INSERT is `ON CONFLICT DO NOTHING`, so a
 * second call for the same contract-day is free — but it does NOT overwrite, and every
 * field the ROW owns is READ BACK: `siteId` and `departmentId` included, because a second
 * call naming another department writes nothing and an echoed argument would hand that
 * caller the department it ASKED for while the grid files the row under the first call's.
 * `personId` and `employmentContractId` are the only two that are not selected, because
 * they are two thirds of the key the read-back matched the row ON. A caller that seeds 8 h
 * and then seeds 12 h on the same contract-day is handed the 8 h row, which is what the
 * database holds.
 */
export async function seedAttendanceRecordFixture(
  options: SeedAttendanceRecordOptions,
): Promise<AttendanceRecordFixture> {
  const payableSeconds = options.payableSeconds ?? 0
  const timesUnknown = options.timesUnknown ?? false
  const manualInAt = options.manualInAt ?? null
  const manualOutAt = options.manualOutAt ?? null
  const punchPairId = options.punchPairId ?? null
  const suggestedSeconds = options.suggestedSeconds ?? null

  // PD-673 R1: resolve the day's SEGMENTS before the record, because `device_seconds` is R3's
  // Σ over them. `segmentSeconds` is the one option that already meant "a segment of this
  // length"; an explicit `segments` list beats it; and the DEFAULT is one derived segment, so
  // a caller that only ever passed hours is segment-backed without changing its call.
  const segmentSeconds = options.segmentSeconds
  let segments: readonly AttendanceSegmentFixture[] | false
  /**
   * Set only by the LENGTH-derived branch: those clocks are the fixture's choice, so
   * `insertSegments` may slide the window to sequence after the person's other work that day.
   * A caller who stated instants keeps them. See `SegmentInsertContext.windowsAreDerived`.
   */
  let windowsAreDerived = false
  if (options.segments === false) {
    // An explicit opt-out: a legacy negative probe, and the ONLY way to write an untimed row
    // this helper offers. It is refused at COMMIT once the cut-over date is set — see
    // `insertSegments`'s closing note.
    segments = false
  } else if (options.segments !== undefined) {
    segments = options.segments
  } else if (segmentSeconds !== undefined && segmentSeconds > 0) {
    const { inAt, outAt } = derivedSegmentInstants(options.entryDate, segmentSeconds)
    segments = [{ inAt, outAt, origin: 'supervisor_typed', acceptedBy: options.acceptedBy ?? null }]
  } else if (timesUnknown) {
    // A totals-only witness is exactly what R4 retires; it is kept reachable through this
    // branch alone, and only because the legacy negative probes need it.
    segments = false
  } else if (manualInAt !== null && manualOutAt !== null) {
    // PD-673 R1 + PD-108: a from-to entry IS a segment. `manual_in_at`/`manual_out_at` are
    // the same two instants the pair holds, so the derived segment is exactly them — not a
    // second window beside them. Deriving an independent one would be a fixture inventing
    // evidence at a time the caller did not type.
    segments = [{ inAt: manualInAt, outAt: manualOutAt, origin: 'supervisor_typed', acceptedBy: options.acceptedBy ?? null }]
  } else {
    // A CALLER THAT NAMED NO HOURS GETS A REAL DAY (PD-673 R1, owner ruling 1).
    //
    // This is the branch every pre-cut-over fixture caller lands in, and it used to write
    // `device_seconds` with no segment behind it. That was legal only while
    // `attendance_segment_cutover.segments_required_from` was NULL; since 1156 the DEFERRED
    // trigger refuses the row at COMMIT, so such a caller is not asking for «a record with
    // no hours» — there is no such row any more — it is asking for a record, and the only
    // honest shape of a record is a segment.
    //
    // The distinction that matters is NAMED versus UNNAMED, and it is the difference between
    // a fixture default and a spec's business intent:
    //   · `deviceSeconds` absent  → the caller never said how long. Defaulting to the
    //     fixture's standard shift keeps «this contract-day has an attendance record», which
    //     is what all of these callers are for (billing, classification, approval, payroll
    //     plumbing — they need the ROW to exist, not the hours to be zero).
    //   · `deviceSeconds: 0` named → the caller is asserting a typed zero, which is exactly
    //     the shape R10 retires. Left as `segments: []` so the refusal stays VISIBLE, and the
    //     spec that needs it is converted deliberately rather than silently defaulted away.
    //     `payableSeconds` is untouched throughout: a day that was worked and then adjusted
    //     down to nothing is R10's reduced day, and it is the caller that says so.
    //
    // `??` CANNOT express this. `options.deviceSeconds ?? FIXTURE_SHIFT_SECONDS` substitutes
    // for `null`/`undefined` only, so an explicit `0` survives — and a zero-length window is
    // not «no segment», it is a segment from 20:00 to 20:00, which `punch_pair_order` (0300)
    // refuses with `out_at > in_at`. The named/unnamed distinction is a `typeof` question, not
    // a nullish one.
    const named = options.deviceSeconds
    if (named !== undefined && named <= 0) {
      segments = []
    } else {
      const { inAt, outAt } = derivedSegmentInstants(options.entryDate, named ?? FIXTURE_SHIFT_SECONDS)
      segments = [{ inAt, outAt, origin: 'device' as const }]
      // The window is OURS, not the caller's: the caller named a length and we chose the
      // clocks. `insertSegments` may therefore place it after whatever else this person has
      // that day, so two records for one person stop colliding (see `windowsAreDerived`).
      windowsAreDerived = true
    }
  }
  const segmentSecondsTotal = segments === false
    ? null
    : segments.reduce(
        // R3 sums EFFECTIVE segments only, and R7's held segment is the one that is kept without
        // being counted — so a witness that plants a conflicting overlap does not move the money.
        (total, segment) => total + (segment.heldByItemId
          ? 0
          : Math.round((new Date(segment.outAt).getTime() - new Date(segment.inAt).getTime()) / 1000)),
        0,
      )
  // R3: `device_seconds` IS the Σ of effective segments. A caller that named an explicit
  // length and a different `deviceSeconds` was describing two different numbers; the segments
  // are the attendance and the sum is what R3 defines, so the sum wins and the caller's number
  // is only honoured when it agrees.
  const deviceSeconds = segmentSecondsTotal ?? options.deviceSeconds ?? 0

  if (deviceSeconds < 0 || payableSeconds < 0) {
    throw new Error(
      `seedAttendanceRecordFixture: device_seconds (${deviceSeconds}) and payable_seconds ` +
        `(${payableSeconds}) are CHECK (>= 0) at 0301:44-47 — a negative here is a fixture ` +
        'error, and clamping it would hide the arithmetic that produced it',
    )
  }
  if (suggestedSeconds !== null && suggestedSeconds < 0) {
    throw new Error(
      `seedAttendanceRecordFixture: suggested_seconds (${suggestedSeconds}) is CHECK (>= 0) at 0301:66`,
    )
  }
  if ((manualInAt === null) !== (manualOutAt === null)) {
    throw new Error(
      'seedAttendanceRecordFixture: attendance_record_manual_pair (0301:101-103) takes ' +
        'manual_in_at and manual_out_at together or neither — manual entry is FROM-TO ' +
        '(PD-12), never one end of it',
    )
  }
  if (manualInAt !== null && manualOutAt !== null && !(manualOutAt > manualInAt)) {
    throw new Error(
      `seedAttendanceRecordFixture: attendance_record_manual_pair (0301:101-103) needs ` +
        `manual_out_at > manual_in_at — got ${manualInAt} → ${manualOutAt}`,
    )
  }
  if (timesUnknown && (manualInAt !== null || punchPairId !== null)) {
    throw new Error(
      'seedAttendanceRecordFixture: attendance_record_times_unknown_has_no_times ' +
        '(0301:105-106) — a totals-only row (spec §8, Cementra) records a day sum with no ' +
        'clock times, so timesUnknown cannot be combined with manualInAt or punchPairId',
    )
  }

  const { rows: contracts } = await ownerPool().query<{
    person_id: string
    site_id: string
    legal_entity_id: string
  }>('SELECT person_id, site_id, legal_entity_id FROM employment_contract WHERE id = $1', [
    options.employmentContractId,
  ])
  const contract = contracts[0]
  if (!contract) {
    throw new Error(
      `seedAttendanceRecordFixture: no employment_contract ${options.employmentContractId} — ` +
        'seed it with seedContractFixture (p1) first, and give it roster cover with ' +
        'seedRosterCoverFixture (p2) or every record on it lands out of roster (PD-137)',
    )
  }
  if (options.personId !== undefined && options.personId !== contract.person_id) {
    throw new Error(
      `seedAttendanceRecordFixture: personId ${options.personId} is not contract ` +
        `${options.employmentContractId}'s person (${contract.person_id}). The UNIQUE key is ` +
        '(person_id, employment_contract_id, entry_date) and the out-of-roster walk is per ' +
        'CONTRACT, so a record attributed to one man on another man’s contract is a row that ' +
        'lies in two directions at once',
    )
  }
  const personId = contract.person_id
  const siteId = options.siteId ?? contract.site_id
  const id = attendanceFixtureId('ATRF', options.employmentContractId, options.entryDate)
  const declarePayableLayer = options.declarePayableLayer ?? payableSeconds !== 0

  const client = await ownerPool().connect()
  let writtenSegments: { effectiveSeconds: number; pairIds: string[] } = {
    effectiveSeconds: 0,
    pairIds: [],
  }
  try {
    await client.query('BEGIN')
    // GUARANTEE 2. Declared per transaction, and ONLY when the row actually needs it, so
    // that «a recorded zero inserted from outside the layer» stays a case a spec can write.
    if (declarePayableLayer) {
      await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    }
    // PD-673 R4: `timesUnknown: true` is the TEST-ONLY legacy path, and this is the GUC the
    // product's own guard honours (`attendance_record_refuses_times_unknown`, 1150:301-303).
    // Declared for that arm alone, transaction-local, so the escape is reachable by exactly
    // the probes that need it and no other write path in the suite can pick it up.
    if (timesUnknown) {
      await client.query(`SELECT set_config('tajwal.allow_legacy_times_unknown', 'on', true)`)
    }
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          device_seconds, payable_seconds, source_flag, billable, suggested_seconds,
          punch_pair_id, manual_in_at, manual_out_at, times_unknown, captured_at,
          created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10, $11, $12,
               $13::timestamptz, $14::timestamptz, $15, $16::timestamptz, $17)
       -- out_of_roster is left at its column DEFAULT (false); 0301:289-297's AFTER INSERT
       -- statement trigger overwrites it from rostering_day() before this transaction can
       -- read it back (PD-109).
       ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
      [
        id,
        personId,
        options.employmentContractId,
        siteId,
        options.departmentId,
        options.entryDate,
        deviceSeconds,
        payableSeconds,
        options.sourceFlag ?? 'آلي',
        options.billable ?? true,
        suggestedSeconds,
        punchPairId,
        manualInAt,
        manualOutAt,
        timesUnknown,
        // DERIVED FROM THE ROW, never the clock — 20:00 Asia/Amman on the entry day, which
        // is when a supervisor closes the sheet. `0301:79` defaults this to `now()`, and a
        // fixture that took the default would make `offline-week` and
        // `sync-conflict-never-lww` — both of which compare `captured_at` against
        // `synced_at` — depend on the minute the suite happened to run. Same reasoning as
        // `QUEUE_FIXTURE_DETECTED_AT` below and as `db/seed/p3/queue.ts:110-127`.
        options.capturedAt ?? `${options.entryDate}T20:00:00+03:00`,
        ATTENDANCE_FIXTURE_ACTOR,
      ],
    )

    // PD-673 R1: the day's COMPLETE SEGMENTS, written together with the record. `device_seconds`
    // above is their Σ (R3), so the two can never disagree — a fixture cannot seed a record
    // whose hours have no segment behind them, which is exactly the shape
    // `attendance_record_has_effective_segment` refuses at COMMIT once the cut-over date is set.
    if (segments !== false && segments.length > 0) {
      writtenSegments = await insertSegments(
        {
          client,
          legalEntityId: contract.legal_entity_id,
          personId,
          employmentContractId: options.employmentContractId,
          entryDate: options.entryDate,
          windowsAreDerived,
        },
        segments,
      )
    }

    // A SELECT rather than RETURNING: RETURNING reports the row as the BEFORE triggers left
    // it, and the AFTER STATEMENT trigger's out_of_roster UPDATE has not run at that point.
    const readBack = async (): Promise<{
      id: string
      site_id: string
      department_id: string | null
      entry_date: string
      version: number
      out_of_roster: boolean
      device_seconds: number
      payable_seconds: number
      out_of_roster_accepted_by: string | null
    }> => {
      const { rows } = await client.query<{
        id: string
        site_id: string
        department_id: string | null
        entry_date: string
        version: number
        out_of_roster: boolean
        device_seconds: number
        payable_seconds: number
        out_of_roster_accepted_by: string | null
      }>(
        // `site_id` and `department_id` are read back beside the rest and NOT echoed from the
        // options: the conflict target is (person_id, employment_contract_id, entry_date), so
        // a second call for one person-day naming another department writes NOTHING, and a
        // returned argument would hand that caller the department it asked for while
        // `attendance_record_grid` (0301:122-123) files the row under the first call's.
        `SELECT id, site_id, department_id, entry_date::text AS entry_date, version,
                out_of_roster, device_seconds, payable_seconds, out_of_roster_accepted_by
           FROM attendance_record
          WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
        [personId, options.employmentContractId, options.entryDate],
      )
      const row = rows[0]
      if (!row) {
        throw new Error(
          `seedAttendanceRecordFixture: no attendance_record for ${options.employmentContractId} ` +
            `on ${options.entryDate} after the INSERT — the row was neither written nor already present`,
        )
      }
      return row
    }

    let row = await readBack()
    if (options.acceptOutOfRoster) {
      if (!row.out_of_roster) {
        throw new Error(
          `seedAttendanceRecordFixture: acceptOutOfRoster was asked for ` +
            `${options.employmentContractId} on ${options.entryDate}, but the statement trigger ` +
            'came back out_of_roster = false. attendance_record_acceptance_only_out_of_roster ' +
            '(0301:116-117) refuses an acceptance on a rostered day — «accepting a day that is ' +
            'not out of roster is a no-op that would read as a decision». Either drop the ' +
            'option or drop the roster cover for this date.',
        )
      }
      // BOTH columns, in one UPDATE: attendance_record_acceptance_complete (0301:107-108)
      // is `(accepted_by IS NULL) = (accepted_at IS NULL)`. This UPDATE re-enters the
      // out_of_roster statement trigger, which is why it stays inside this transaction; the
      // flag does not move, so the trigger's own UPDATE touches no row. It does NOT bump
      // `version` either — PD-156: the acceptance columns are outside
      // attendance_record_touch()'s seven-column list.
      await client.query(
        `UPDATE attendance_record
            SET out_of_roster_accepted_by = $2, out_of_roster_accepted_at = $3::timestamptz
          WHERE id = $1`,
        [
          row.id,
          `${ATTENDANCE_FIXTURE_ACTOR}-supervisor`,
          // Derived from the day, not from the clock — 21:00 Asia/Amman, an hour after the
          // sheet closed. Nothing in this file reads `now()`.
          `${options.entryDate}T21:00:00+03:00`,
        ],
      )
      row = await readBack()
    }

    await client.query('COMMIT')
    return {
      id: row.id,
      personId,
      employmentContractId: options.employmentContractId,
      // Off the row, not off the options — see the SELECT's own comment.
      siteId: row.site_id,
      // `department_id` is NULLABLE in the DDL (0301:39) and this helper's guarantee 4 is that
      // it never writes a NULL one, because a NULL-department record DISAPPEARS from
      // `attendance_record_grid` (0301:122-123) rather than failing — so inv-09's totals and
      // its `total_row_count` would agree about a set that silently omits the row. The row type
      // stays honest about the column and the guarantee is asserted here, which also catches the
      // one case the helper cannot control: an `ON CONFLICT DO NOTHING` no-op onto a row some
      // other writer created without a department.
      departmentId: assertDepartment(row.department_id, row.id),
      entryDate: row.entry_date,
      version: row.version,
      outOfRoster: row.out_of_roster,
      payableSeconds: row.payable_seconds,
      deviceSeconds: row.device_seconds,
      // Read off the row, not off the option: a record an earlier call already accepted is
      // accepted, and echoing the argument would say otherwise.
      outOfRosterAccepted: row.out_of_roster_accepted_by !== null,
      // PD-673 R1: the ids of the segments this record is built from, so a spec can address
      // one of them (hold it, supersede it, re-attribute it) without re-deriving the id scheme.
      pairIds: writtenSegments.pairIds,
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// -------------------------------------------------- §A.2.11 a month, in one statement

export type SeedAttendanceMonthOptions = {
  /** The cohort. `seedPerfCohort()` (`p2/perf-shutdown-456.ts:39`) already builds one. */
  contractIds: readonly string[]
  /** `yyyy-MM`. */
  period: string
  /** Per record. Default 28 800 (8 h). */
  secondsPerDay?: number
  /** Days of the month. Default: every day the month has. A day outside it throws by name. */
  days?: readonly number[]
  /** `false` records the device seconds and leaves `payable_seconds` at 0. Default true. */
  payable?: boolean
  /** Default `'آلي'` — `0301:50-51` is NOT NULL with no DEFAULT. */
  sourceFlag?: SourceFlag
}

/**
 * A whole month of `attendance_record`, for PERF SPECS ONLY.
 *
 * **ONE statement over `unnest`, inside one `BEGIN`/`set_config`/`COMMIT`.** This is not a
 * style preference and the reason is written into the schema:
 * `attendance_set_out_of_roster()`'s own COMMENT (`0301:299-304`) says «the perf dataset
 * inserts 14,136 records in one statement and a row-by-row call would run 14,136 monthly
 * walks», because `rostering_day()` computes a MONTH per call. A loop of
 * `seedAttendanceRecordFixture` here would not measure the grid; it would measure 14,136
 * roster walks and report the result as the grid's budget.
 *
 * **It does NOT build the cohort.** `seedPerfCohort()` (`p2/perf-shutdown-456.ts:39`)
 * already exists and exports `PERF_HEADCOUNT = 456`, `PERF_PERIOD = '2026-08'` and
 * `PERF_FROM`; its own header says «a loop of 456 inserts measures the loop». This helper
 * adds records to contracts that are already there.
 *
 * **Constraints it owns.** The same set `seedAttendanceRecordFixture` owns, plus one more
 * that only shows up in bulk: every contract must carry a `department_id`, because
 * `attendance_record_grid` (`0301:122-123`) is `(department_id, entry_date, person_id)` and
 * a NULL-department record vanishes from the grid instead of failing — 14,136 rows of which
 * some fraction is invisible is a perf number about the wrong set. A contract with no
 * department throws here, naming it.
 *
 * **`recordCount` is a COUNT, not the statement's `rowCount`.** It reports how many
 * `attendance_record` rows now exist for these contracts in this period, so a second call
 * reports the same number rather than 0, and a perf spec can compare it against
 * `GridResponse.total_row_count` (PD-149: assert the RESPONSE first and the time second).
 */
export async function seedAttendanceMonthFixture(
  options: SeedAttendanceMonthOptions,
): Promise<{ recordCount: number }> {
  const contractIds = [...new Set(options.contractIds)]
  if (contractIds.length === 0) {
    throw new Error('seedAttendanceMonthFixture: no contracts — seedPerfCohort() builds 456')
  }
  const secondsPerDay = options.secondsPerDay ?? 28_800
  if (secondsPerDay < 0) {
    throw new Error(
      `seedAttendanceMonthFixture: secondsPerDay (${secondsPerDay}) is CHECK (>= 0) at 0301:44-47`,
    )
  }
  const payable = options.payable ?? true
  const payableSeconds = payable ? secondsPerDay : 0
  if (secondsPerDay === 0) {
    // PD-673 R10: a day that records no hours is a DAY STATE, not a record. Since 1156 there is
    // no such row to write — `attendance_record_has_effective_segment` refuses it at COMMIT, and
    // a zero-length window is not a segment either (`punch_pair_order` needs `out_at > in_at`).
    // Say so here, where the caller can still act, instead of 33 minutes later at COMMIT.
    //
    // «I reduced a worked day to zero» is `payable: false` with a real `secondsPerDay` — a
    // REDUCED DAY, segments and all. That is the only way to say «this day paid nothing».
    throw new Error(
      'seedAttendanceMonthFixture: secondsPerDay 0 asks for a record with no hours in it, and ' +
        'PD-673 R10 retires that row: an unworked day is a day STATE with no record, while a ' +
        'worked day reduced to nothing is `payable: false` with a real secondsPerDay. Drop the ' +
        'day from `days` (or the zero from the caller\'s grid) — there is no shape left to write.',
    )
  }
  const monthLength = daysInMonth(options.period)
  const days = options.days ?? Array.from({ length: monthLength }, (_, i) => i + 1)
  // The DEFAULT is bounded by the month; the caller's array has to be bounded too. `dateOf`
  // is string arithmetic (`p2:177`), so `days: [31]` on a 30-day period builds '2026-06-31'
  // and the `$6::date[]` cast raises 22008 from inside the unnest — before any CHECK, and
  // naming no column, which is a fixture error wearing a schema error's clothes.
  const impossibleDays = days.filter((day) => !Number.isInteger(day) || day < 1 || day > monthLength)
  if (impossibleDays.length > 0) {
    throw new Error(
      `seedAttendanceMonthFixture: days [${impossibleDays.join(', ')}] are not days of ` +
        `${options.period}, which has ${monthLength} — every entry must be a whole number ` +
        'between 1 and that length. dateOf() would otherwise build a date that does not exist, ' +
        'and the $6::date[] cast would answer with a bare 22008 (datetime_field_overflow).',
    )
  }

  const { rows: contracts } = await ownerPool().query<{
    id: string
    person_id: string
    site_id: string
    department_id: string | null
    legal_entity_id: string
  }>(
    `SELECT id, person_id, site_id, department_id, legal_entity_id
       FROM employment_contract WHERE id = ANY($1::text[])`,
    [contractIds],
  )
  if (contracts.length !== contractIds.length) {
    const found = new Set(contracts.map((row) => row.id))
    throw new Error(
      `seedAttendanceMonthFixture: no employment_contract ${contractIds
        .filter((contractId) => !found.has(contractId))
        .join(', ')}`,
    )
  }
  const undepartmented = contracts.filter((row) => row.department_id === null).map((row) => row.id)
  if (undepartmented.length > 0) {
    throw new Error(
      `seedAttendanceMonthFixture: ${undepartmented.join(', ')} carries no department_id. ` +
        'attendance_record_grid (0301:122-123) indexes (department_id, entry_date, person_id), ' +
        'so a NULL-department record DISAPPEARS from the grid rather than failing — the perf ' +
        'number would then be about a smaller set than the one that was seeded',
    )
  }

  const ids: string[] = []
  const personIds: string[] = []
  const contractColumn: string[] = []
  const siteIds: string[] = []
  const departmentIds: string[] = []
  const entryDates: string[] = []
  const capturedAts: string[] = []
  // PD-673 R1: the day's SEGMENT, one per record, derived from `secondsPerDay` on the same
  // fixed 20:00 window the single-row helper uses. Written in the SAME statement as the
  // record below rather than row by row, for the reason the whole helper exists: 14,136 rows
  // through a loop would measure the loop, not the grid.
  const pairIds: string[] = []
  const legalEntityIds: string[] = []
  // The pair INSERT's OWN copies of the three columns the record INSERT also carries. A day with
  // `over_24h_person_day` writes SEVERAL pairs and ONE record, so the two statements need arrays
  // of different lengths — and `unnest` PADS the shorter one with NULLs, which is how a
  // `punch_pair.entry_date NOT NULL` violation arrives from a batch that looks perfectly
  // consistent. One array per row of each statement, no sharing.
  const pairPersonIds: string[] = []
  const pairContractIds: string[] = []
  const pairEntryDates: string[] = []
  const inAts: string[] = []
  const outAts: string[] = []
  const durationSecondsColumn: number[] = []
  // R1 + `1151`'s `punch_pair_effective_segments_do_not_overlap`: one person's TIMELINE is a
  // sequence, so the derived windows are placed one after another. The anchor is computed HERE,
  // in JS, and the INSERT below writes it as given. `device_seconds` is the Σ of the lengths, so
  // moving a window never moves the money.
  //
  // ONE lookup for the whole batch: the person's effective segments, per `(person, entry_date)`,
  // because R7 draws the exclusion over the CLOCK RANGES and not over `(person, entry_date)`. A
  // window that reaches back into an earlier day has to clear that day: 05/shutdown's 29.5 h day
  // (`106200` s) starts the day before its own, and an anchor scoped to the same date cannot see
  // what it is about to run into.
  //
  // The per-day grouping is load-bearing, and the first version of this got it wrong. «The
  // person's last segment so far» as ONE number per person is only right if a person's days are
  // seeded in calendar order — they are not. 05/maint seeds a person's SECOND contract after the
  // first, so one number carried that person's day 31 across to the second contract's day 1 and
  // pushed a month of windows past the contract's own end date, where they stopped counting
  // (basic hours short by 6–10 h per person, 135 defects). The floor is therefore «the end of
  // this person's timeline UP TO AND INCLUDING this day», which is why the rows come back per
  // day and are consumed by a pointer that only moves forward.
  const { rows: priorSegmentRows } = await ownerPool().query<{
    person_id: string
    entry_date: string
    last_out_at: string
  }>(
    `SELECT p.person_id, p.entry_date::text AS entry_date, max(p.out_at) AS last_out_at
       FROM punch_pair p
      WHERE p.person_id = ANY($1::text[])
        AND p.superseded_by_pair_id IS NULL
        AND p.held_by_item_id IS NULL
        AND p.out_at IS NOT NULL
      GROUP BY p.person_id, p.entry_date
      ORDER BY p.person_id, p.entry_date`,
    [[...new Set(contracts.map((row) => row.person_id))]],
  )
  const priorByPerson = new Map<string, Array<{ date: string; endMs: number }>>()
  for (const row of priorSegmentRows) {
    // `::text`, not the DATE itself: the driver hands a DATE back as a JS Date at local
    // midnight, and this comparison is a plain 'YYYY-MM-DD' string compare against `dateOf()`.
    const list = priorByPerson.get(row.person_id) ?? []
    list.push({ date: row.entry_date, endMs: new Date(row.last_out_at).getTime() })
    priorByPerson.set(row.person_id, list)
  }
  // The walk is per PERSON, ascending by date, and within a date in the caller's contract order
  // (`Array.prototype.sort` is stable, so a comparator that only looks at the date keeps it). That
  // is what lets two contracts of one person share a day without sharing minutes: the second
  // one's window is anchored after the first one's. Each row is independent in the INSERTs below
  // (they are `unnest`ed positionally, never read back in array order), so the order of the walk
  // changes nothing except where the windows land.
  const orderedDays = [...days].sort((a, b) => a - b)
  const plan = contracts.flatMap((contract) =>
    orderedDays.map((day) => ({ contract, entryDate: dateOf(options.period, day) })),
  )
  const planByPerson = new Map<string, typeof plan>()
  for (const row of plan) {
    const list = planByPerson.get(row.contract.person_id) ?? []
    list.push(row)
    planByPerson.set(row.contract.person_id, list)
  }
  for (const rows of planByPerson.values()) {
    rows.sort((a, b) => (a.entryDate < b.entryDate ? -1 : a.entryDate > b.entryDate ? 1 : 0))
    const prior = priorByPerson.get(rows[0]!.contract.person_id) ?? []
    let priorIndex = 0
    let cursor = Number.NEGATIVE_INFINITY
    for (const { contract, entryDate } of rows) {
      // Everything this person already has, up to and including this day. A LATER day is not in
      // the way: seeding is not calendar order, and a window has only to clear the days before
      // it. `entry_date` is a DATE, compared as the 'YYYY-MM-DD' text it is.
      while (priorIndex < prior.length && prior[priorIndex]!.date <= entryDate) {
        cursor = Math.max(cursor, prior[priorIndex]!.endMs)
        priorIndex += 1
      }
      ids.push(attendanceFixtureId('ATRF', contract.id, entryDate))
      personIds.push(contract.person_id)
      contractColumn.push(contract.id)
      siteIds.push(contract.site_id)
      departmentIds.push(contract.department_id as string)
      entryDates.push(entryDate)
      // Same derivation as the single-row helper, and for the same reason: `0301:79`'s
      // `now()` default would stamp 14,136 rows with the minute the perf run started.
      capturedAts.push(`${entryDate}T20:00:00+03:00`)
      // R1/R3: the segment(s) behind the record. R1 caps ONE segment at 24 h while a person-DAY
      // may exceed it — `1150` names that state `over_24h_person_day` — so a long day is
      // SEVERAL segments, not one impossible one. Equal chunks keep the arithmetic obvious and
      // leave a day at or under 24 h as the single segment it always was.
      const chunkCount = Math.ceil(secondsPerDay / MAX_SEGMENT_SECONDS)
      const chunkSeconds = Math.ceil(secondsPerDay / chunkCount)
      const dayIn = new Date(derivedSegmentInstants(entryDate, secondsPerDay).inAt).getTime()
      for (let chunk = 0; chunk < chunkCount; chunk += 1) {
        // AFTER this person's timeline up to this day, never before it. An ordinary 8/12 h day
        // starts later in the day than the day before ended, so its own derived IN already wins
        // and NOTHING moves; only a window that would reach backwards is pushed forward, and its
        // length is untouched.
        const anchor = Math.max(dayIn, cursor)
        const last = chunk === chunkCount - 1
        const duration = last ? secondsPerDay - chunk * chunkSeconds : chunkSeconds
        pairIds.push(attendanceFixtureId('PPRF', contract.id, entryDate, String(chunk)))
        legalEntityIds.push(contract.legal_entity_id)
        pairPersonIds.push(contract.person_id)
        pairContractIds.push(contract.id)
        pairEntryDates.push(entryDate)
        inAts.push(new Date(anchor).toISOString())
        outAts.push(new Date(anchor + duration * 1000).toISOString())
        durationSecondsColumn.push(duration)
        cursor = anchor + duration * 1000
      }
    }
  }

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    // Declared once for the WHOLE batch — 0301's own comment offers this as option (b),
    // explicitly, over doing it per row — and only when the batch actually carries a
    // non-zero payable, so `payable: false` still proves the guard lets a zero through.
    if (payableSeconds !== 0) {
      await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    }
    // PD-673 R1: the days' COMPLETE SEGMENTS, one `unnest` statement beside the records'
    // own — 14,136 rows, so a loop here would be the fixture measuring itself. `origin` is
    // `device` because this is a machine-shaped dataset (perf cohorts punch), and a machine
    // needs no acceptor (1150:154-160 asks `accepted_by` of the two human origins only).
    if (secondsPerDay > 0) {
      await client.query(
        // R1/R7 — the windows are ALREADY sequenced: the loop above walked each person's
        // timeline and pushed the anchor it reached as `in_at`, so this statement writes it as
        // given and derives `out_at` from it. That is one statement for 14,136 rows with no
        // per-row round trip, and it removes a trap the previous in-SQL version had: it took
        // `max(out_at)` over the earlier rows of the SAME batch, which are raw, so a row that
        // had itself been pushed forward was still used at its un-pushed position — and the next
        // row was then anchored behind it. One statement cannot see its own earlier rows, which
        // is exactly why the arithmetic is done before the statement.
        `INSERT INTO punch_pair
           (id, legal_entity_id, in_event_id, in_event_punched_at, out_event_id,
            out_event_punched_at, in_at, out_at, entry_date, duration_seconds, pairing_method,
            origin, confidence, person_id, employment_contract_id, created_by)
         SELECT s.pair_id, s.legal_entity_id, NULL, NULL, NULL, NULL,
                s.in_at::timestamptz, s.in_at::timestamptz + make_interval(secs => s.duration),
                s.entry_date::date, s.duration,
                'state_machine', 'device', 'machine', s.person_id, s.contract_id, $9::text
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::date[], $6::timestamptz[],
                       $7::timestamptz[], $8::int[])
                AS s(pair_id, legal_entity_id, person_id, contract_id, entry_date, in_at, out_at,
                     duration)
         ON CONFLICT (id) DO NOTHING`,
        [
          pairIds,
          legalEntityIds,
          pairPersonIds,
          pairContractIds,
          pairEntryDates,
          inAts,
          outAts,
          durationSecondsColumn,
          ATTENDANCE_FIXTURE_ACTOR,
        ],
      )
    }
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          captured_at, device_seconds, payable_seconds, source_flag, created_by)
       SELECT r.id, r.person_id, r.contract_id, r.site_id, r.department_id, r.entry_date::date,
              r.captured_at::timestamptz, $8::int, $9::int, $10::text, $11::text
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[],
                     $7::timestamptz[])
              AS r(id, person_id, contract_id, site_id, department_id, entry_date, captured_at)
       ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
      [
        ids,
        personIds,
        contractColumn,
        siteIds,
        departmentIds,
        entryDates,
        capturedAts,
        secondsPerDay,
        payableSeconds,
        options.sourceFlag ?? 'آلي',
        ATTENDANCE_FIXTURE_ACTOR,
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  const { rows: counted } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM attendance_record
      WHERE employment_contract_id = ANY($1::text[])
        AND to_char(entry_date, 'YYYY-MM') = $2`,
    [contractIds, options.period],
  )
  return { recordCount: Number(counted[0]?.n ?? 0) }
}

// --------------------------------------------------- §A.2.12 attendance_adjustment

/**
 * A CALL COUNTER, and it feeds the derived ID only — never the `seq` COLUMN, which the
 * INSERT below computes as `max(seq) + 1` in the database. It is what keeps two grace rows
 * seeded in one test from digesting to one id and silently becoming one row; it is
 * incremented on every call, including the calls that pass an explicit `seq`.
 */
let adjustmentSequence = 0

export type SeedAttendanceAdjustmentOptions = {
  attendanceRecordId: string
  /** `0301:168-169`'s four. `repair` shares `correction`'s reason requirement. */
  kind: AdjustmentKind
  fromSeconds: number
  toSeconds: number
  /** Seeded with `seedReasonCode()` (`p0:373`) when the kind needs one and none is given. */
  reasonCodeId?: string
  /** NOT NULL for `discretion` — `0301:194-195` wants BOTH the code and the note. */
  note?: string
  /** `0301:182`. NULL by default; see the unique-index note below. */
  ruleId?: string | null
  /** `0301:172-176`. Defaults to `max(seq) + 1` for this record. */
  seq?: number
  /** Lets verification specs prove the adjustment postdates detection. */
  at?: string
  actorId?: string
  approvedBy?: string
}

/**
 * ONE `attendance_adjustment` row.
 *
 * **Why it is on the shared surface at all.** `inv-09-grid-totals` must build its
 * `exceptions_only` row on `GridCell.adjusted`, **never** on `out_of_roster` (PD-137). With
 * no roster cover every record is out of roster, so `exceptions_only` selects the whole
 * department AND `PayableOutOfRosterGate` withholds every payable to zero — and
 * `gate.md:43`'s «a filtered request returns the same column totals» then compares 0 to 0
 * at an identical row count. That passes against an implementation that narrows the totals
 * query, which is the exact defect the file exists to catch. This helper is the only legal
 * way to make an EXCEPTED row that still carries hours.
 *
 * **The constraints it owns**, all in `0301`:
 *   · `attendance_adjustment_grace_adds_nothing` (`:191-192`) — `grace` needs
 *     `from_seconds = to_seconds`. FR-ATT-14: grace is automatic, rule-based and ADDS NO
 *     HOURS; «from = to» is what that means as a constraint rather than as a comment. The
 *     customer's practice conflates grace with discretion and this row is where the system
 *     refuses to, so the helper refuses too instead of quietly rewriting `toSeconds`.
 *   · `attendance_adjustment_discretion_has_reason` (`:194-195`) — `discretion` needs BOTH
 *     `reason_code_id` and `note`. Both are defaulted rather than demanded.
 *   · `attendance_adjustment_correction_has_reason` (`:196-197`) — `correction` AND
 *     `repair` need `reason_code_id`. (The handoff's `kind` union named three of the four;
 *     the fourth is in the DDL's own CHECK and costs nothing to admit — see the deviation
 *     note.)
 *   · `from_seconds >= 0` / `to_seconds >= 0` (`:170-171`, the two columns themselves — which
 *     is what the guard below cites).
 *   · `attendance_adjustment_one_grace_per_rule` (`:206-208`) is a UNIQUE index on
 *     `(attendance_record_id, rule_id) WHERE kind = 'grace'`. **Two graces with a NULL
 *     `ruleId` do NOT collide** — NULLs are distinct in a unique index — so a spec proving
 *     that index fires must pass the same non-null `ruleId` twice, and one that merely
 *     wants two grace rows can leave it null. Said here because the opposite is the natural
 *     assumption.
 *
 * **`seq` (`0301:172-176`) matters more than it looks.** `at` defaults to `now()`, which is
 * the TRANSACTION timestamp, so a grace row and a correction row written in one recompute
 * share an instant and have no defined order — and the payable trace's step numbers ARE
 * this column. The default is `max(seq) + 1` for the record, computed in the INSERT so it
 * survives a truncation between tests. `adjustmentSequence` is NOT a fallback for it and
 * never reaches the column: it varies the derived ID so that two calls differing in nothing
 * else are two rows — pass `seq` explicitly and the id is derived from it instead, which is
 * what makes a repeated call idempotent through `ON CONFLICT (id) DO NOTHING`.
 *
 * **DEVIATION from §A.2.12:** `kind` is the full `AdjustmentKind` (four values, `0301:168-169`)
 * rather than the handoff's three, and `seq`/`actorId`/`approvedBy` are exposed. Nothing
 * else moved. The return adds `seq` beside `id` so a spec can assert trace order.
 */
export async function seedAttendanceAdjustmentFixture(
  options: SeedAttendanceAdjustmentOptions,
): Promise<{ id: string; seq: number }> {
  if (options.fromSeconds < 0 || options.toSeconds < 0) {
    throw new Error(
      `seedAttendanceAdjustmentFixture: from_seconds (${options.fromSeconds}) and to_seconds ` +
        `(${options.toSeconds}) are CHECK (>= 0) at 0301:170-171`,
    )
  }
  if (options.kind === 'grace' && options.fromSeconds !== options.toSeconds) {
    throw new Error(
      `seedAttendanceAdjustmentFixture: attendance_adjustment_grace_adds_nothing (0301:191-192) ` +
        `needs from_seconds = to_seconds for kind 'grace' — got ${options.fromSeconds} → ` +
        `${options.toSeconds}. Grace is automatic and adds no hours (FR-ATT-14); an adjustment ` +
        "that moves the number is a 'discretion' or a 'correction'.",
    )
  }

  const needsReason = options.kind !== 'grace'
  // `'ATTADJ'`, not `'ADJ'`, and the reason is now historical rather than load-bearing.
  // `seedReasonCode` USED to derive its PRIMARY KEY from the CODE ALONE while its
  // `ON CONFLICT` target was `(domain, code)` — so `{domain:'attendance', code:'ADJ'}` and
  // phase 0's own `{domain:'payroll', code:'ADJ'}`
  // (`gates/p0/override-ledger.spec.ts:132`) were two different rows competing for ONE id,
  // and the second raised `23505` on the primary key where the conflict clause could not see
  // it. **P3-T03a put the domain in the digest** (`p0/index.ts:386-389`), so the collision is
  // gone. A distinct code is kept anyway: a domain-specific reason code is what an attendance
  // adjustment actually means, and a shared `'ADJ'` across two domains reads as one catalogue
  // entry when it is two.
  const reasonCodeId = needsReason
    ? (options.reasonCodeId ?? (await seedReasonCode({ domain: 'attendance', code: 'ATTADJ' })))
    : (options.reasonCodeId ?? null)
  const note =
    options.kind === 'discretion'
      ? (options.note ?? 'تسوية تقديرية — تجهيزة اختبار')
      : (options.note ?? null)

  adjustmentSequence += 1
  const id = attendanceFixtureId(
    'ADJF',
    options.attendanceRecordId,
    options.kind,
    options.ruleId ?? 'no-rule',
    String(options.seq ?? adjustmentSequence),
  )

  const { rows } = await ownerPool().query<{ id: string; seq: number }>(
    `INSERT INTO attendance_adjustment
       (id, attendance_record_id, kind, from_seconds, to_seconds, seq, reason_code_id, note,
        rule_id, actor_id, approved_by, at)
     VALUES ($1, $2, $3, $4, $5,
             COALESCE($6::int, (SELECT COALESCE(max(a.seq), -1) + 1
                                  FROM attendance_adjustment a
                                 WHERE a.attendance_record_id = $2)),
             $7, $8, $9, $10, $11, COALESCE($12::timestamptz, now()))
     ON CONFLICT (id) DO NOTHING
     RETURNING id, seq`,
    [
      id,
      options.attendanceRecordId,
      options.kind,
      options.fromSeconds,
      options.toSeconds,
      options.seq ?? null,
      reasonCodeId,
      note,
      options.ruleId ?? null,
      options.actorId ?? ATTENDANCE_FIXTURE_ACTOR,
      options.approvedBy ?? null,
      options.at ?? null,
    ],
  )
  const inserted = rows[0]
  if (inserted) return { id: inserted.id, seq: inserted.seq }

  // `DO NOTHING` returned no row: this exact adjustment is already there. Read it back
  // rather than echoing the arguments, so the caller is told what the database holds.
  const { rows: existing } = await ownerPool().query<{ id: string; seq: number }>(
    'SELECT id, seq FROM attendance_adjustment WHERE id = $1',
    [id],
  )
  const row = existing[0]
  if (!row) {
    throw new Error(`seedAttendanceAdjustmentFixture: no attendance_adjustment ${id} after the INSERT`)
  }
  return { id: row.id, seq: row.seq }
}

// ------------------------------------------------------ §A.2.13 review_queue_item

/**
 * The default `detected_at`, and it is a FIXED LITERAL on purpose.
 *
 * `api/db/seed/p3/queue.ts:116-127` pins its ten `BASE_SLOTS` inside آب 2026 for exactly
 * this reason: a 48 h SLA against a period that ended before the file was last touched
 * makes almost everything overdue, and that IS the story — not something to paper over with
 * a rolling clock. A `now()` default here would make «overdue» drift with the calendar and
 * `queue-sla-escalation.spec.ts` would pass or fail depending on the day it was run.
 * This value is `BASE_SLOTS[1]`. Asia/Amman is a fixed UTC+3 with no DST since 2022.
 */
export const QUEUE_FIXTURE_DETECTED_AT = '2026-08-04T11:35:00+03:00'

export type ReviewQueueItemFixture = {
  id: string
  /** `0302:61`'s `md5(subject_ref::text)` GENERATED column, read back. */
  subjectKey: string
  dueAt: string | null
  escalatesToRoleId: string | null
  /** The rule `resolveQueueSla()` was applied to, or `null` when no rule layer was seeded. */
  queueSlaRuleId: string | null
  /** What `resolveQueueSla()` answered for this kind — assert against it, never against 48. */
  sla: ResolvedQueueSla
}

export type SeedReviewQueueItemOptions<K extends QueueKind> = {
  kind: K
  /** Generic in `K`, so an `unpaired_punch` ref cannot be handed to a `roster_mismatch`. */
  subjectRef: SubjectRefByQueueKind[K]
  severity?: QueueSeverity
  status?: QueueStatus
  siteId?: string | null
  departmentId?: string | null
  personId?: string | null
  importBatchId?: string | null
  /** `0302:78`'s own `CHAR(7)` column. Derived from the subject when absent — see below. */
  period?: string | null
  /** Defaults to `QUEUE_FIXTURE_DETECTED_AT`. */
  detectedAt?: string
  /** `0302:80-82`. Equal to `detected_at` on creation; a deferral moves it. */
  agedSince?: string
  /** Defaults to `detected_at + due_after_hours` off the resolved rule. */
  dueAt?: string | null
  /** A role CODE (`department_head`, …). Mapped to `role.id` — `0302:85`. */
  escalatesToRole?: string
  blocksClose?: boolean
  queueSlaRuleId?: string | null
  resolutionKind?: ResolutionKind
  resolvedBy?: string
  resolvedAt?: string
  deferredUntil?: string
  deferReasonCodeId?: string
  escalatedAt?: string
  assignedTo?: string
  assignedAt?: string
  evidence?: Record<string, unknown>
}

/** `0302:84-91` resolved, plus the rule row the answer came from. */
async function resolveQueueSlaForFixture(
  kind: QueueKind,
): Promise<{ sla: ResolvedQueueSla; ruleId: string | null }> {
  const { rows } = await ownerPool().query<{ id: string; parameters: unknown }>(
    `SELECT r.id, r.parameters
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'
        AND r.kind = 'queue_sla' AND r.archived_at IS NULL`,
  )
  if (rows.length > 1) {
    throw new Error(
      `seedReviewQueueItemFixture: ${rows.length} active system queue_sla rules, and nothing ` +
        'in the schema picks one of them. `rule (rule_set_id, kind)` is deliberately NOT ' +
        'unique — `rule_set_kind` (0006:115) is a plain index, and 0006:118-121 says outright ' +
        'that two identical rules are an AMBIGUITY the completeness check reports with both ' +
        'ids, not a constraint error at save time. (`rule_set_one_active_system` (0006:77-78) ' +
        'bounds the SETS — one active system rule set per legal entity — not the rules inside ' +
        'one.) So this is a broken world for a FIXTURE rather than for the schema: resolving ' +
        'here would take whichever parameters row order happened to hand back first. Seed ONE ' +
        'queue_sla rule — seedAttendanceRuleLayer() — and the answer is a rule somebody chose.',
    )
  }
  const row = rows[0]
  // NO `48` LITERAL ANYWHERE (PD-122: `resolveQueueSla()` is the ONE place the fallback is
  // applied). With no rule layer seeded the fallback is the TEMPLATE SCHEMA'S OWN defaults,
  // put through the same function — which is how `queue_sla`'s blocking kinds keep their
  // `blocks_close = true` even here. A spec asserting the RESOLVED SLA (queue-sla-escalation,
  // queue-actions, person-day-alerts) must call `seedAttendanceRuleLayer()` first, or it is
  // asserting against the contract's defaults rather than against a rule anybody activated.
  const parameters: QueueSlaParameters = queueSlaParameters.parse(row?.parameters ?? {})
  return { sla: resolveQueueSla(parameters, kind), ruleId: row?.id ?? null }
}

/** `escalates_to_role` is a role CODE; `0302:85` is `TEXT REFERENCES role(id)`. */
async function roleIdForCode(code: string): Promise<string> {
  // Created if it is not there, following `seedUserFixture`'s own precedent (`p0:316-320`):
  // `role` is truncated before every test (`setup.ts:52` preserves only `legal_entity` and
  // `rostering_refresh_consumer`), so a fixture that only looked the code up would hand a
  // NULL to a NOT-NULL-less FK column and lose the escalation half of PD-155's assertion.
  // `ON CONFLICT (code) DO NOTHING` keeps a real seeded role's own id and realm.
  await ownerPool().query(
    `INSERT INTO role (id, code, name_ar, realm, is_system)
     VALUES ($1, $2, $2, 'staff', true)
     ON CONFLICT (code) DO NOTHING`,
    [attendanceFixtureId('ROLF', code), code],
  )
  const { rows } = await ownerPool().query<{ id: string }>('SELECT id FROM role WHERE code = $1', [
    code,
  ])
  const row = rows[0]
  if (!row) throw new Error(`seedReviewQueueItemFixture: no role row for code ${code}`)
  return row.id
}

/** `new Date(iso)` takes an argument and parses deterministically — the house rule bans
 *  only the zero-argument forms, which read the session clock. */
function addHours(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString()
}

/**
 * ONE `review_queue_item` — «إجراءات تحت التحقق» (`0302`).
 *
 * **`subject_ref` is built key by key from `SUBJECT_REF_KEYS[kind]`** (`queue.ts:183-204`)
 * and the caller's object is validated against `subjectRefKeysFor(kind)` (`queue.ts:209`)
 * before anything is written. `0302:61` makes `subject_key` `GENERATED ALWAYS AS
 * (md5(subject_ref::text)) STORED`, and `review_queue_item_one_open_per_subject`
 * (`0302:133-135`) is `UNIQUE (kind, subject_key) WHERE status <> 'resolved'` — so the
 * digest is the whole strength of «one open item per subject».
 *
 * **What actually moves that digest, precisely.** `subject_ref` is JSONB, and JSONB
 * normalises key ORDER on storage — `queue.ts:78-80` says so in as many words. What it does
 * NOT normalise is key PRESENCE: `{punch_event_id}` and `{punch_event_id, note: null}` are
 * two digests for one punch, the partial UNIQUE lets both in, and the person clearing the
 * queue sees the same unpaired punch twice. So the KEY-SET VALIDATION below is the half that
 * protects the index; the declared ORDER is emitted as well because it costs nothing and
 * keeps this helper and a future detector writing byte-identical JSON.
 *
 * **The five state CHECKs it owns** (`0302:112-128`), each defaulted rather than demanded:
 *   · `resolved_is_complete` — `resolved` needs `resolution_kind`, `resolved_by` and
 *     `resolved_at`. The default kind comes from `admissibleResolutionKinds(kind)`
 *     (`queue.ts:441`, PD-116), so a fixture never writes a resolution the 422 would refuse.
 *   · `unresolved_is_clean` — a non-resolved item carries all three as NULL. Passing any of
 *     them with a non-resolved status throws here rather than raising `23514`.
 *   · `deferred_has_both` — `deferred` needs `deferred_until` AND `defer_reason_code_id`.
 *   · `escalated_has_time` — `escalated` needs `escalated_at`.
 *   · `assignment_complete` — `assigned_to` and `assigned_at` are all-or-nothing.
 *
 * **`due_at`, `blocks_close` and `escalates_to_role_id` are RESOLVED, never literals**
 * (PD-122, and `0302`'s header says it twice). The helper reads the active system
 * `queue_sla` rule and calls `resolveQueueSla()`; the answer, and the rule's id, come back
 * on the fixture so a spec asserts against what the rule said rather than against 48. With
 * no rule layer seeded the same function is applied to the template schema's own defaults
 * and `queueSlaRuleId` is `null` — call `seedAttendanceRuleLayer()` first if that matters.
 *
 * **`detected_at` defaults to `QUEUE_FIXTURE_DETECTED_AT`,** a fixed August-2026 literal, so
 * «overdue» does not drift with the calendar. `aged_since` equals it on creation
 * (`0302:80-83` — two independent `DEFAULT now()` clauses, and `0302:81-82` requires them
 * equal at that moment). PD-155 rules that a deferral does NOT move `due_at`, which is why
 * `deferredUntil` never touches `dueAt`.
 *
 * **PD-155 does NOT rule on `aged_since`, and this comment used to say it did.** No PD does:
 * the token appears nowhere in `DECISIONS.md`. `0302:81-82` and `0302:164-166` describe a
 * deferral moving it and contradict each other about whether that keeps the age «true»
 * (carried-forward 34's second half, still open). Both columns are separately settable here
 * so a spec can construct either reading; neither is ratified, so do not assert one.
 *
 * **`period`** (`0302:78`, `CHAR(7)` with a `^[0-9]{4}-[0-9]{2}$` CHECK) is derived from the
 * item's own subject when the caller says nothing — the subject's `period` key if it has
 * one, else the first seven characters of its `entry_date`. Pass `period: null` to force it
 * empty. However it is reached it is a caller's string, so it is checked against that CHECK
 * here and throws by name — Phase 5's close reads this column and
 * `review_queue_item_blocks_close` (`0302:148-150`) indexes it.
 *
 * **Calling it twice for one (kind, subject) raises `23505`, and WHICH index answers depends
 * on the status.** The id digests `(kind, subject_ref, status)` and the INSERT carries no
 * `ON CONFLICT`, so two calls at the SAME status collide on the PRIMARY KEY, while two at two
 * different unresolved statuses get two ids and collide on
 * `review_queue_item_one_open_per_subject` instead. Either way it raises rather than being
 * made idempotent, which is the behaviour the §2.13 gate asserts. The pair that does NOT
 * raise is a `resolved` item followed by an open one: two ids, and the partial index does not
 * see the resolved row. Note PD-155's correction while reading that index: its predicate is
 * `status <> 'resolved'`, so a DEFERRED or ESCALATED item also occupies the slot; «one open
 * item» in `gate.md:64` really means one UNRESOLVED item.
 */
export async function seedReviewQueueItemFixture<K extends QueueKind>(
  options: SeedReviewQueueItemOptions<K>,
): Promise<ReviewQueueItemFixture> {
  const keys = subjectRefKeysFor(options.kind, options.subjectRef) as readonly string[]
  const given = options.subjectRef as Record<string, unknown>
  const givenKeys = Object.keys(given)
  const missing = keys.filter((key) => !(key in given))
  const extra = givenKeys.filter((key) => !keys.includes(key))
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `seedReviewQueueItemFixture: subject_ref for '${options.kind}' must carry exactly ` +
        `[${keys.join(', ')}] (SUBJECT_REF_KEYS, queue.ts:183-204)` +
        (missing.length > 0 ? ` — missing [${missing.join(', ')}]` : '') +
        (extra.length > 0 ? ` — unexpected [${extra.join(', ')}]` : '') +
        '. subject_key is md5(subject_ref::text) (0302:61) and JSONB does not normalise key ' +
        'PRESENCE, so a key too many or too few is a second digest for one subject and ' +
        'review_queue_item_one_open_per_subject silently stops firing.',
    )
  }
  // Emitted in the DECLARED order, not the caller's.
  const subjectRef: Record<string, unknown> = {}
  for (const key of keys) subjectRef[key] = given[key]

  const status = options.status ?? 'open'
  const detectedAt = options.detectedAt ?? QUEUE_FIXTURE_DETECTED_AT
  const agedSince = options.agedSince ?? detectedAt
  const { sla, ruleId } = await resolveQueueSlaForFixture(options.kind)
  const dueAt =
    options.dueAt === undefined ? addHours(detectedAt, sla.due_after_hours) : options.dueAt
  const escalatesToRoleId = await roleIdForCode(options.escalatesToRole ?? sla.escalates_to_role)

  // `unresolved_is_clean` (0302:118-121) — caught here so the message names the option.
  const resolutionGiven =
    options.resolutionKind !== undefined ||
    options.resolvedBy !== undefined ||
    options.resolvedAt !== undefined
  if (status !== 'resolved' && resolutionGiven) {
    throw new Error(
      `seedReviewQueueItemFixture: status '${status}' with a resolution trips ` +
        'review_queue_item_unresolved_is_clean (0302:118-121) — without it an OPEN item can ' +
        'carry a resolver, which reads as «somebody closed this» on every screen that shows ' +
        'who dealt with an item',
    )
  }
  if (options.resolutionKind !== undefined) {
    const admissible = admissibleResolutionKinds(options.kind)
    if (!admissible.includes(options.resolutionKind)) {
      throw new Error(
        `seedReviewQueueItemFixture: '${options.resolutionKind}' is not admissible for ` +
          `'${options.kind}' — RESOLUTION_KINDS_BY_QUEUE_KIND (enums.ts) admits ` +
          `[${admissible.join(', ')}], and resolving with the wrong kind is the 422 gate.md ` +
          'asserts (PD-112, PD-116). The DDL has no CHECK on this column, so nothing but this ' +
          'guard would have refused it.',
      )
    }
  }
  const resolved = status === 'resolved'
  const resolutionKind = resolved
    ? (options.resolutionKind ?? admissibleResolutionKinds(options.kind)[0] ?? 'acknowledged')
    : null
  const resolvedBy = resolved ? (options.resolvedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-reviewer`) : null
  const resolvedAt = resolved ? (options.resolvedAt ?? addHours(detectedAt, 1)) : null

  const deferred = status === 'deferred'
  const deferredUntil = deferred ? (options.deferredUntil ?? addHours(detectedAt, 24 * 30)) : null
  const deferReasonCodeId = deferred
    ? (options.deferReasonCodeId ??
      (await seedReasonCode({ domain: 'attendance', code: 'QDEFER' })))
    : null
  // PD-155's cadence: the nightly sweep runs 24 h after due_at, never a fresh guess.
  const escalatedAt =
    status === 'escalated'
      ? (options.escalatedAt ?? addHours(dueAt ?? detectedAt, 24))
      : (options.escalatedAt ?? null)

  const assignedTo = options.assignedTo ?? null
  const assignedAt = assignedTo === null ? null : (options.assignedAt ?? detectedAt)

  const subjectPeriod = typeof subjectRef.period === 'string' ? subjectRef.period : null
  const subjectEntryDate =
    typeof subjectRef.entry_date === 'string' ? subjectRef.entry_date.slice(0, 7) : null
  const period =
    options.period === undefined ? (subjectPeriod ?? subjectEntryDate) : options.period
  // `0302:78` is `CHAR(7) CHECK (period IS NULL OR period ~ '^[0-9]{4}-[0-9]{2}$')`, and every
  // way this value can be reached is a CALLER'S STRING: the option, `subject_ref.period`, or
  // the first seven characters of `subject_ref.entry_date`. Nothing typed any of them, so a
  // subject carrying `2026-8` or a `dd/MM/yyyy` date reaches the column — where CHAR(7) blank-
  // pads it to `2026-8 `, the CHECK refuses it, and the spec reads a 23514 about a column it
  // never mentioned. Named here instead.
  const periodSource =
    options.period !== undefined
      ? 'the period option'
      : subjectPeriod !== null
        ? 'subject_ref.period'
        : 'the first seven characters of subject_ref.entry_date'
  if (period !== null && !/^[0-9]{4}-[0-9]{2}$/.test(period)) {
    throw new Error(
      `seedReviewQueueItemFixture: period '${period}' (from ${periodSource}) is not 'yyyy-MM' ` +
        "— review_queue_item.period is CHAR(7) CHECK (period ~ '^[0-9]{4}-[0-9]{2}$') " +
        '(0302:78). Phase 5’s close reads this column, so a mis-shaped period is not a ' +
        'cosmetic one. Pass `period` explicitly, or `period: null` to leave the column empty.',
    )
  }

  const id = attendanceFixtureId('RQIF', options.kind, JSON.stringify(subjectRef), status)

  const { rows } = await ownerPool().query<{ id: string; subject_key: string }>(
    `INSERT INTO review_queue_item
       (id, kind, severity, subject_ref, evidence, site_id, department_id, person_id,
        import_batch_id, period, detected_at, aged_since, due_at, escalates_to_role_id,
        escalated_at, blocks_close, queue_sla_rule_id, status, assigned_to, assigned_at,
        deferred_until, defer_reason_code_id, resolution_kind, resolved_by, resolved_at,
        created_at, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, $10,
             $11::timestamptz, $12::timestamptz, $13::timestamptz, $14, $15::timestamptz,
             $16::boolean, $17, $18, $19, $20::timestamptz, $21::timestamptz, $22, $23, $24,
             $25::timestamptz, $11::timestamptz, $11::timestamptz)
     RETURNING id, subject_key`,
    [
      id,
      options.kind,
      options.severity ?? 'normal',
      JSON.stringify(subjectRef),
      JSON.stringify(options.evidence ?? {}),
      options.siteId ?? null,
      options.departmentId ?? null,
      options.personId ?? null,
      options.importBatchId ?? null,
      period,
      detectedAt,
      agedSince,
      dueAt,
      escalatesToRoleId,
      escalatedAt,
      options.blocksClose ?? sla.blocks_close,
      options.queueSlaRuleId === undefined ? ruleId : options.queueSlaRuleId,
      status,
      assignedTo,
      assignedAt,
      deferredUntil,
      deferReasonCodeId,
      resolutionKind,
      resolvedBy,
      resolvedAt,
    ],
  )
  const row = rows[0]
  if (!row) throw new Error(`seedReviewQueueItemFixture: no review_queue_item returned for ${id}`)
  return {
    id: row.id,
    subjectKey: row.subject_key,
    // The value WRITTEN, in the ISO form `addHours()` produced (or the caller's own string),
    // rather than the driver's rendering of the column — so a spec can compare it against an
    // API payload without normalising two timestamp spellings first.
    dueAt,
    escalatesToRoleId,
    queueSlaRuleId: options.queueSlaRuleId === undefined ? ruleId : options.queueSlaRuleId,
    sla,
  }
}

// ------------------------------------------------ §A.2.14 overtime_authorization

export type OvertimeAuthorizationFixture = {
  id: string
  documentKey: string
  departmentId: string
  scopeKind: OtScopeKind
  scopeRef: string
  reasonCodeId: string
  requestedBy: string
  authorisedBy: string
}

export type SeedOvertimeAuthorizationOptions = {
  /** `0303:40-43`'s five. Default `'department_period'`. */
  scopeKind?: OtScopeKind
  /**
   * DERIVED from `scopeKind`, never taken blind. Forced to `departmentId` for
   * `department_period`; required for every other kind, because a person id or a contract
   * id cannot be invented here.
   */
  scopeRef?: string
  /** `0303:52`, NOT NULL. The department the authorisation is RECOGNISED for. */
  departmentId: string
  fromDate: string
  toDate: string
  /** `0303:61`, NOT NULL REFERENCES `stored_object(key)`. Defaults to a fresh ledger row. */
  documentKey?: string
  /** `0303:55`, `NUMERIC(10,2) CHECK (> 0)`. A DECIMAL STRING (INV-5). Default `null`. */
  hoursCeiling?: string | null
  /** `0303:57`. Default 0 — see `ceiling_not_exceeded` below. */
  consumedSeconds?: number
  /** `0303:63`, NOT NULL. Defaults to `seedReasonCode()`. */
  reasonCodeId?: string
  requestedBy?: string
  /** MUST differ from `requestedBy` — `0303:80`. */
  authorisedBy?: string
  /** Defaults to 09:00 Asia/Amman on `fromDate` — derived, never `now()`. */
  authorisedAt?: string
  status?: OtAuthorizationStatus
  /** The three revocation columns travel together (`0303:81-90`); asking for one fills all. */
  revokedBy?: string
  /** Defaults to 12:00 Asia/Amman on `toDate` when `status: 'revoked'`. */
  revokedAt?: string
  revokeReasonCodeId?: string
  note?: string
}

/** Which id each scope kind's `scope_ref` names, for the error message. */
const OT_SCOPE_REF_MEANS: Record<OtScopeKind, string> = {
  person_day: 'a person id',
  person_period: 'a person id',
  contract_period: 'an employment_contract id',
  department_period: 'the department id (forced — 0303:95-96)',
  work_package: 'a work_package id',
}

/**
 * ONE `overtime_authorization` (`0303`) — FR-ATT-6's «مستند مساند» as a row.
 *
 * **`document_key` is the single most likely fixture error in the phase, and the most
 * embarrassing place for one.** `0303:61` is `TEXT NOT NULL REFERENCES stored_object(key)`:
 * PRD-INV-21 says the supporting document must exist, and the foreign key is what makes
 * that checkable rather than a string somebody typed. So this helper calls
 * `seedStoredObjectFixture()` (`p0/index.ts:584`) first when no key is given — never a literal
 * `'some/key.pdf'`, which is a `23503` in a spec whose subject is the document.
 *
 * **The other five constraints it owns**, all in `0303`:
 *   · `reason_code_id` (`:63`) `TEXT NOT NULL REFERENCES reason_code(id)` — defaulted through
 *     `seedReasonCode()` (`p0:373`).
 *   · `overtime_authorization_segregation` (`:80`) — `requested_by <> authorised_by`, §7.3's
 *     one control that stops a man approving his own hours. Both columns are bare `TEXT NOT
 *     NULL` with **no FK**, so two distinct literals satisfy the schema half and the defaults
 *     here are deliberately two different strings.
 *   · `revoked_is_complete` / `live_is_clean` (`:81-90`) — the three revocation columns
 *     travel together or all three are NULL. Passing one with a non-`revoked` status throws
 *     here; asking for `revoked` fills all three.
 *   · `department_scope_agrees` (`:95-96`) and `person_day_is_one_day` (`:99-100`) — hence
 *     `scopeRef` is DERIVED for `department_period` and `fromDate` must equal `toDate` for
 *     `person_day`. Two columns for one fact, and nothing making them agree is how coverage
 *     silently reads the wrong one.
 *   · `ceiling_not_exceeded` (`:101-102`) — `consumed_seconds <= (hours_ceiling * 3600)::int`.
 *     **A-17's own prototype numbers are UNREPRESENTABLE**: 71 h consumed against a 60 h
 *     ceiling, and 340 against 300, are both refused by this CHECK, so a fixture copying them
 *     raises `23514` and the spec reads as a schema bug. The check is done in TypeScript here
 *     so the message says which pair was impossible. `hoursCeiling` defaults to `null` — no
 *     ceiling, and the CHECK is vacuous — precisely so the default can never trip it.
 *   · `overtime_authorization_period` (`:78`) — `from_date <= to_date`. `:79` is the comment
 *     above `segregation`, not a second constraint; the throw below cites 78 for that reason.
 *
 * **Idempotency, and why the digest is long.** The id is derived from the scope, the
 * department, the period AND every other field a caller can move — `status`,
 * `hoursCeiling`, `consumedSeconds`, `documentKey`, both reason codes, the two actors and
 * their timestamps, the note — because the INSERT is `ON CONFLICT (id) DO NOTHING`. A shorter
 * digest silently drops the SECOND of «a live one and a revoked one for this department and
 * period», which is the pair `inv-21`, `authorisation-document-required` and
 * `gate-from-date` are built on. The row is then READ BACK, so the return describes what is
 * stored rather than what was asked for. One consequence worth knowing: `documentKey`
 * defaults to a FRESH `stored_object` per call (`p0`'s own per-call counter), so two calls
 * with otherwise identical options are two authorisations, not one — pass the same
 * `documentKey` to both when what you meant was one row seeded twice.
 *
 * **The gate date is somewhere else and it leaks.** Whether an authorisation is REQUIRED at
 * all is `legal_entity.ot_authorization_gate_from` (`0303:27-28`), which `setup.ts` never
 * restores because `legal_entity` is preserved from truncation and re-inserted `ON CONFLICT
 * DO NOTHING`. Use `withAttendanceSettings` (§A.2.16) — PD-148 makes it mandatory in
 * `inv-21`, `gate-from-date`, `per-department-policy` and `authorisation-document-required`.
 */
export async function seedOvertimeAuthorizationFixture(
  options: SeedOvertimeAuthorizationOptions,
): Promise<OvertimeAuthorizationFixture> {
  const scopeKind = options.scopeKind ?? 'department_period'
  if (options.fromDate > options.toDate) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: overtime_authorization_period (0303:78) needs ` +
        `from_date <= to_date — got ${options.fromDate} → ${options.toDate}`,
    )
  }
  if (scopeKind === 'person_day' && options.fromDate !== options.toDate) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: overtime_authorization_person_day_is_one_day ` +
        `(0303:99-100) — a 'person_day' authorisation covers ONE day, and ` +
        `${options.fromDate} → ${options.toDate} is a period authorisation wearing the wrong ` +
        'kind, which the coverage function would read as covering a week',
    )
  }

  let scopeRef: string
  if (scopeKind === 'department_period') {
    if (options.scopeRef !== undefined && options.scopeRef !== options.departmentId) {
      throw new Error(
        `seedOvertimeAuthorizationFixture: overtime_authorization_department_scope_agrees ` +
          `(0303:95-96) forces scope_ref = department_id for 'department_period' — got ` +
          `${options.scopeRef} against department ${options.departmentId}`,
      )
    }
    scopeRef = options.departmentId
  } else {
    if (options.scopeRef === undefined) {
      throw new Error(
        `seedOvertimeAuthorizationFixture: scopeKind '${scopeKind}' needs an explicit scopeRef ` +
          `(${OT_SCOPE_REF_MEANS[scopeKind]}). Only 'department_period' can be derived, and ` +
          'inventing an id here would put a NOT NULL TEXT column in step with nothing.',
      )
    }
    scopeRef = options.scopeRef
  }

  const consumedSeconds = options.consumedSeconds ?? 0
  if (consumedSeconds < 0) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: consumed_seconds (${consumedSeconds}) is CHECK (>= 0) at 0303:57`,
    )
  }
  const hoursCeiling = options.hoursCeiling ?? null
  if (hoursCeiling !== null) {
    const ceiling = Number(hoursCeiling)
    if (!Number.isFinite(ceiling) || ceiling <= 0) {
      throw new Error(
        `seedOvertimeAuthorizationFixture: hours_ceiling must be > 0 (0303:55) — got ${hoursCeiling}`,
      )
    }
    const ceilingSeconds = Math.round(ceiling * 3600)
    if (consumedSeconds > ceilingSeconds) {
      throw new Error(
        `seedOvertimeAuthorizationFixture: overtime_authorization_ceiling_not_exceeded ` +
          `(0303:101-102) refuses consumed_seconds ${consumedSeconds} against hours_ceiling ` +
          `${hoursCeiling} (${ceilingSeconds}s). A-17's prototype pairs — 71 h against a 60 h ` +
          'ceiling, 340 against 300 — are UNREPRESENTABLE in this schema; the over-ceiling ' +
          'case is a classification finding, not a row.',
      )
    }
  }

  const requestedBy = options.requestedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-requester`
  const authorisedBy = options.authorisedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-authoriser`
  if (requestedBy === authorisedBy) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: overtime_authorization_segregation (0303:80) needs ` +
        `requested_by <> authorised_by — both are '${requestedBy}'. §7.3's segregation of ` +
        'duties is the one control that stops a man approving his own hours.',
    )
  }

  const status = options.status ?? 'authorised'
  const revocationGiven =
    options.revokedBy !== undefined ||
    options.revokedAt !== undefined ||
    options.revokeReasonCodeId !== undefined
  if (status !== 'revoked' && revocationGiven) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: status '${status}' with revocation columns trips ` +
        'overtime_authorization_live_is_clean (0303:88-90) — a live row carrying a revoke ' +
        'reason with no revoker reads as «somebody meant to revoke this» and is still live',
    )
  }
  // All three revocation columns together or all three NULL (`0303:81-90`). The timestamps
  // are DERIVED FROM THE ROW's own dates rather than from `now()`, for the reason
  // `db/seed/p3/queue.ts:110-127` gives at length: a fixture whose instants move with the
  // calendar makes «before», «after» and «overdue» un-assertable.
  const revoked = status === 'revoked'
  const revokedBy = revoked ? (options.revokedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-revoker`) : null
  const revokedAt = revoked ? (options.revokedAt ?? `${options.toDate}T12:00:00+03:00`) : null
  const revokeReasonCodeId = revoked
    ? (options.revokeReasonCodeId ??
      (await seedReasonCode({ domain: 'attendance', code: 'OTREVOKE' })))
    : null

  const documentKey = options.documentKey ?? (await seedStoredObjectFixture()).key
  const reasonCodeId =
    options.reasonCodeId ?? (await seedReasonCode({ domain: 'attendance', code: 'OTAUTH' }))
  const authorisedAt = options.authorisedAt ?? `${options.fromDate}T09:00:00+03:00`
  // THE DIGEST CARRIES EVERY FIELD THAT MAKES TWO AUTHORISATIONS DIFFERENT, not just the
  // scope and the period. `inv-21`, `authorisation-document-required` and `gate-from-date`
  // each need a LIVE one and a REVOKED one for the same department and dates: on
  // `(scope, department, from, to)` alone those two digest identically, `ON CONFLICT (id) DO
  // NOTHING` drops the second, and the spec asserts against a row it never wrote.
  const id = attendanceFixtureId(
    'OTAF',
    scopeKind,
    scopeRef,
    options.departmentId,
    options.fromDate,
    options.toDate,
    status,
    hoursCeiling ?? 'no-ceiling',
    String(consumedSeconds),
    documentKey,
    reasonCodeId,
    requestedBy,
    authorisedBy,
    authorisedAt,
    options.note ?? 'no-note',
    revokedBy ?? 'no-revoker',
    revokedAt ?? 'no-revoked-at',
    revokeReasonCodeId ?? 'no-revoke-reason',
  )

  await ownerPool().query(
    `INSERT INTO overtime_authorization
       (id, scope_kind, scope_ref, department_id, from_date, to_date, hours_ceiling,
        consumed_seconds, document_key, reason_code_id, requested_by, authorised_by,
        authorised_at, note, status, revoked_by, revoked_at, revoke_reason_code_id)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, $7::numeric, $8, $9, $10, $11, $12,
             $13::timestamptz, $14, $15, $16, $17::timestamptz, $18)
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      scopeKind,
      scopeRef,
      options.departmentId,
      options.fromDate,
      options.toDate,
      hoursCeiling,
      consumedSeconds,
      documentKey,
      reasonCodeId,
      requestedBy,
      authorisedBy,
      authorisedAt,
      options.note ?? null,
      status,
      revokedBy,
      revokedAt,
      revokeReasonCodeId,
    ],
  )

  // READ BACK, not echoed — the same doctrine `seedDailySheetFixture` and the record helper
  // follow. The digest above is what makes a collision mean «the identical row is already
  // there», and this SELECT is what makes that a fact rather than a claim: with `DO NOTHING`
  // the arguments describe what was ASKED for, and only the row describes what is stored.
  const { rows } = await ownerPool().query<{
    id: string
    document_key: string
    department_id: string | null
    scope_kind: OtScopeKind
    scope_ref: string
    reason_code_id: string
    requested_by: string
    authorised_by: string
  }>(
    `SELECT id, document_key, department_id, scope_kind, scope_ref, reason_code_id,
            requested_by, authorised_by
       FROM overtime_authorization WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `seedOvertimeAuthorizationFixture: no overtime_authorization ${id} after the INSERT — ` +
        'the row was neither written nor already present',
    )
  }
  return {
    id: row.id,
    documentKey: row.document_key,
    departmentId: assertDepartment(row.department_id, row.id),
    scopeKind: row.scope_kind,
    scopeRef: row.scope_ref,
    reasonCodeId: row.reason_code_id,
    requestedBy: row.requested_by,
    authorisedBy: row.authorised_by,
  }
}

// ------------------------------------------------------------ §A.2.15 daily_sheet

export type DailySheetFixture = {
  id: string
  status: 'open' | 'supervisor_signed' | 'client_signed' | 'locked'
  supervisorSignedBy: string | null
  clientSignedBy: string | null
}

export type SeedDailySheetOptions = {
  departmentId: string
  siteId: string
  sheetDate: string
  /** `0305:40-42`. Default `'open'`; the CELL LOCK needs a SIGNED one — see below. */
  status?: 'open' | 'supervisor_signed' | 'client_signed' | 'locked'
  supervisorSignedBy?: string
  supervisorSignedAt?: string
  clientSignedBy?: string
  clientSignedAt?: string
}

/**
 * ONE `daily_sheet` (`0305:31-72`) — FR-ATT-7's piece of paper the site produces, one per
 * (department, day).
 *
 * **Why this helper exists at all: PD-143.** `grid.ts:172-179` says the T-1 CELL lock is a
 * signed sheet or a record past `captured`, while `record.ts:822` calls
 * `PersonMonthDayCell.locked` «Closed period (phase 5)» — two comments in one package
 * contradicting each other about one field, which is exactly why the ruling is enforced by
 * an assertion rather than by a third comment. **In phase 3 the cell lock is a signed
 * `daily_sheet`**, so `paste-diff-applies-nothing`, `t01`, `t02` and `t09` build one HERE
 * and pass `status: 'supervisor_signed'` (or `'locked'`); `'open'` is the default only
 * because it is the column's own.
 *
 * The COLUMN lock is a different thing and has no phase-3 source: `GridResponse.locked_days`
 * is asserted to deep-equal `[]`, because no migration in the repository has a payroll-period
 * or period-closure table. Do not reach for this helper to fill it.
 *
 * **The four constraints it owns**, all `0305:60-72`:
 *   · `daily_sheet_supervisor_signature_complete` — `supervisor_signed_by` and `_at` are
 *     all-or-nothing. The `_at` default is `18:00` Asia/Amman on the sheet's own date: a
 *     signature time derived from the row rather than from the clock, so two runs agree.
 *   · `daily_sheet_client_signature_complete` — the same for the client pair. Phase 6 fills
 *     these from the portal; they exist now so T-9 can render the second block as PENDING.
 *   · `daily_sheet_status_matches_signatures` — `'open'` demands NO supervisor signature and
 *     the other three demand one. «A sheet that says signed with nobody's name on it is
 *     exactly the artefact FR-ATT-7 exists to replace», so a `'supervisor_signed'` status
 *     here FILLS the signature rather than letting `23514` explain it.
 *   · `daily_sheet_client_signed_needs_supervisor` — `'client_signed'` needs
 *     `client_signed_by` as well, and (through the rule above) the supervisor's too.
 *
 * **`template_id` is left NULL, deliberately.** `0305:39` is a bare `TEXT` with no foreign
 * key, naming a `daily_sheet_template` table that exists in NO phase of this repository. A
 * fixture writing a value there would be writing a reference to nothing and would read as
 * though templates were a thing that had landed. NULL is `0305:38`'s own «the default
 * layout». `document_key` is left NULL for the same shape of reason — it REFERENCES
 * `stored_object(key)` and phase 8 renders the PDF.
 *
 * `UNIQUE (department_id, sheet_date)` (`0305:59`) is what the derived id and `ON CONFLICT
 * DO NOTHING` are for: a second call for one department-day returns the existing sheet.
 */
export async function seedDailySheetFixture(
  options: SeedDailySheetOptions,
): Promise<DailySheetFixture> {
  const status = options.status ?? 'open'
  const signed = status !== 'open'

  if (status === 'open' && options.supervisorSignedBy !== undefined) {
    throw new Error(
      "seedDailySheetFixture: status 'open' with a supervisor signature trips " +
        'daily_sheet_status_matches_signatures (0305:66-69) — an open sheet is one nobody has ' +
        "signed yet. Use 'supervisor_signed'.",
    )
  }

  const supervisorSignedBy = signed
    ? (options.supervisorSignedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-supervisor`)
    : null
  const supervisorSignedAt =
    supervisorSignedBy === null
      ? null
      : (options.supervisorSignedAt ?? `${options.sheetDate}T18:00:00+03:00`)

  const clientSignedBy =
    status === 'client_signed'
      ? (options.clientSignedBy ?? `${ATTENDANCE_FIXTURE_ACTOR}-client-rep`)
      : (options.clientSignedBy ?? null)
  const clientSignedAt =
    clientSignedBy === null
      ? null
      : (options.clientSignedAt ?? `${options.sheetDate}T19:00:00+03:00`)

  const id = attendanceFixtureId('DSHF', options.departmentId, options.sheetDate)
  await ownerPool().query(
    `INSERT INTO daily_sheet
       (id, site_id, department_id, sheet_date, template_id, status, supervisor_signed_by,
        supervisor_signed_at, client_signed_by, client_signed_at)
     VALUES ($1, $2, $3, $4::date, NULL, $5, $6, $7::timestamptz, $8, $9::timestamptz)
     ON CONFLICT (department_id, sheet_date) DO NOTHING`,
    [
      id,
      options.siteId,
      options.departmentId,
      options.sheetDate,
      status,
      supervisorSignedBy,
      supervisorSignedAt,
      clientSignedBy,
      clientSignedAt,
    ],
  )

  // Read back rather than echoed: with DO NOTHING the row on disk may be an earlier call's.
  const { rows } = await ownerPool().query<{
    id: string
    status: 'open' | 'supervisor_signed' | 'client_signed' | 'locked'
    supervisor_signed_by: string | null
    client_signed_by: string | null
  }>(
    `SELECT id, status, supervisor_signed_by, client_signed_by
       FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date`,
    [options.departmentId, options.sheetDate],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(
      `seedDailySheetFixture: no daily_sheet for department ${options.departmentId} on ${options.sheetDate}`,
    )
  }
  return {
    id: row.id,
    status: row.status,
    supervisorSignedBy: row.supervisor_signed_by,
    clientSignedBy: row.client_signed_by,
  }
}
