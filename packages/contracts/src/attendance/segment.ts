import { z } from 'zod'
import { SEGMENT_ORIGINS, SUGGESTED_SEGMENT_NULL_REASONS } from './enums.js'
import type { SegmentOrigin } from './enums.js'

/**
 * ONE ATTENDANCE SEGMENT, as it crosses the wire (PD-673 R1, study §10 and §14).
 *
 * The conceptual name is «attendance segment» and the physical table is still `punch_pair`
 * (§10: «a physical rename is optional, and deferred»), so `pair_id` is the honest field
 * name here — it is the column a reader can join on, and a client that needs to ask about
 * one segment on T-6 has to carry that id. A second `segment_id` naming the same value
 * would be a rename in a place no migration can later justify.
 *
 * `in_at` AND `out_at` ARE ISO INSTANTS, NOT `HH:mm` CLOCKS. The two clocks are the INPUT
 * shape (`{ in_at: 'HH:mm', out_at: 'HH:mm', ends_next_day?: boolean }`, study §14); what
 * comes back is composed in Amman by the one composer, `composeFromTo` (PD-272), and a
 * client that re-derived a date from `HH:mm` would need a second timezone implementation
 * in TypeScript — the exact class of duplication CONVENTIONS §3 exists to prevent. The
 * clock pair is recoverable for display from the instant's Amman time.
 *
 * `origin` IS THE POINT OF SHOWING THE SEGMENT AT ALL. `pairing_method` answers «which rule
 * produced this row»; `origin` answers «who vouches for this person's time» — a machine, a
 * supervisor's repair, a supervisor's keyboard, or a roster suggestion a supervisor
 * accepted (D2: its source must stay visibly «مقترح مقبول من المشرف», never a device punch).
 *
 * `crosses_midnight` IS DERIVED, NOT STORED, and never `in > out` re-decided by a client:
 * a 24 h segment is `in_at === out_at` plus this flag (R1: «the only spelling of a 24 h
 * segment is equal clocks plus `ends_next_day = true`»), so a segment that crosses midnight
 * is NOT one where `in_at > out_at` — that spelling would read a 24 h shift as zero
 * seconds. A client that renders a crescent icon off this flag renders 24 h shifts and
 * overnight ones alike, which is the BR-5a family this model exists to get right.
 */
export type AttendanceSegment = {
  /** `punch_pair.id` — the row this segment was read from. */
  pair_id: string
  /** The IN instant, ISO 8601 with the Amman offset, composed by `composeFromTo`. */
  in_at: string
  /** The OUT instant, same shape. Equal to `in_at` exactly when this is a 24 h segment. */
  out_at: string
  /** WHO vouches — never the pairing rule's internal vocabulary. */
  origin: SegmentOrigin
  /**
   * True for an overnight segment and for a 24 h one. Derived from the instants, and
   * carried because a client cannot get it right from `in_at`/`out_at` alone (see above).
   */
  crosses_midnight: boolean
}

/**
 * A SUGGESTED segment: the same two instants, with no `pair_id` because it is not one.
 *
 * IT IS A DELIBERATELY SMALLER SHAPE, and the omission is the meaning. A suggestion is a
 * proposal about a day that has no attendance yet; handing the client a `pair_id` field
 * that is always absent would invite writing one. `origin` is absent for the same reason —
 * until a supervisor accepts it, a suggestion is not attendance and therefore has no origin
 * (D2 gives the origin to the ACCEPTED segment, and the acceptance is what records it).
 *
 * The `crosses_midnight` flag is kept here even though the instants carry the answer,
 * because the suggest response is the one place a client renders a proposed row before any
 * record exists, and this is where it is cheapest to be right about the 24 h spelling.
 */
export type SuggestedSegment = {
  in_at: string
  out_at: string
  crosses_midnight: boolean
}

/**
 * The wire form of `AttendanceSegment`, for the places that PARSE a response rather than
 * only type it — the approval chain's `dailySheetWorkerApprovalRowSchema` is a
 * `z.strictObject`, so a field added there without a schema entry is rejected by the
 * server's own parse rather than by a test.
 *
 * It is strict on purpose. `in_at`/`out_at` are `z.string()` rather than a datetime
 * refinement because the house rule is that a response type mirrors the DDL column and
 * Postgres' timestamptz text form is what a client will parse; narrowing the format here
 * would refuse a legitimate rendering at the boundary. `origin` IS narrowed, because the
 * four values are the entire point of showing the segment and a fifth one reaching a
 * screen is a derivation bug that must fail loudly rather than render as blank.
 */
export const attendanceSegmentSchema = z.strictObject({
  pair_id: z.string().min(1),
  in_at: z.string().min(1),
  out_at: z.string().min(1),
  origin: z.enum(SEGMENT_ORIGINS),
  crosses_midnight: z.boolean(),
})

/** The wire form of `SuggestedSegment` — no `pair_id`, no `origin`; see the type. */
export const suggestedSegmentSchema = z.strictObject({
  in_at: z.string().min(1),
  out_at: z.string().min(1),
  crosses_midnight: z.boolean(),
})

/**
 * What `POST /attendance/suggest` answers for one contract-day when there is no suggestion
 * it is willing to offer. `reason` is a CLOSED vocabulary (`SUGGESTED_SEGMENT_NULL_REASONS`),
 * not prose, so a screen can branch on it and a QA run can assert on it; the Arabic a user
 * reads is the screen's, chosen per reason the way every other status is.
 *
 * The pair is INVARIANT AND ASSERTED: `segments === null` if and only if
 * `reason !== null`. A row carrying both is a client that will offer a null suggestion with
 * no explanation, and a row carrying neither is a client that will show nothing and say
 * nothing on a work day.
 */
export const suggestedSegmentsSchema = z.union([
  z.object({ segments: z.array(suggestedSegmentSchema), reason: z.null() }),
  z.object({ segments: z.null(), reason: z.enum(SUGGESTED_SEGMENT_NULL_REASONS) }),
])
