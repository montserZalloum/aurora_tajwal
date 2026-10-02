import { z } from 'zod'
import { id, reasonText } from '../common.js'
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

// ────────────────────────────────────────────────── segment WRITES (WS-C4a)

/**
 * A SEGMENT AS A SUPERVISOR TYPES IT — the shared input of §14's segment rows.
 *
 * **CLOCKS, NOT INSTANTS.** `in_at` and `out_at` are `HH:mm`, and the server composes the
 * Amman instants through the one composer (`composeFromTo`, PD-272) so a client never grows
 * a second timezone implementation (CONVENTIONS §3). This is the shape §14 fixes for
 * `POST /attendance/manual`, `PUT …/segments`, `POST /punches/pairs/{id}/replace` and the
 * `edited` resolution, and the T-6 fix noted in study §20 (the browser no longer builds the
 * ISO itself, `T06PunchInspector.tsx:61-70`).
 *
 * **`ends_next_day` IS THE ONLY WAY TO SPELL 24 HOURS** (R1). `out_at < in_at` already means
 * the next day, so equal clocks would otherwise compose a zero-length segment — and R1 names
 * «equal clocks plus `ends_next_day = true`» as the sole 24 h form, so the flag is REQUIRED
 * for it rather than inferred. A client that sends `06:00`/`06:00` without the flag has made
 * a zero-length claim, and this refuses it with a message that names the fix.
 */
export const segmentInputSchema = z.strictObject({
  in_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time as HH:mm'),
  out_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time as HH:mm'),
  /**
   * R1: the only spelling of a 24 h segment is equal clocks plus this flag. Refusing
   * `ends_next_day` on DIFFERENT clocks matters too — `22:00 → 06:00` already crosses
   * midnight by the ordering rule, and a flag on it is a client that thinks the two
   * spellings can be combined.
   */
  ends_next_day: z.boolean().optional(),
})

export type SegmentInput = z.infer<typeof segmentInputSchema>

/**
 * The shared refinement: at least one segment, no two of them touching at an instant.
 *
 * A split shift is several segments on ONE day (§16, D7) and the exclusion constraint
 * (`1151`, DEFERRABLE INITIALLY DEFERRED) is the database's own answer to the overlap, but a
 * request that overlaps ITSELF is refused at the boundary with a message the operator can act
 * on — the constraint would otherwise surface at COMMIT, after the row exists. Touching
 * (`14:00` out, `14:00` in) is LEGAL and is the common back-to-back split: the half-open
 * `[)` rule of §15.1 makes those two segments neighbours, not a collision, and refusing them
 * would refuse the ordinary two-shift day the model exists to support.
 */
/**
 * The half-open `[)` day a segment occupies, in minutes from its own IN.
 *
 * Module-scope, not a closure inside the `superRefine`: it captures nothing, and building it
 * once per request on a body a QA screen sends on every keystroke is waste. `ends_next_day` is
 * 24 h by definition (R1); otherwise `out <= in` is the next day, which is the rule
 * `composeFromTo` applies and the one this check must agree with — two modules disagreeing
 * about midnight is the exact failure CONVENTIONS §3 exists to prevent.
 */
function segmentDaySpan(segment: SegmentInput): [number, number] {
  const [inH, inM] = segment.in_at.split(':').map(Number) as [number, number]
  const [outH, outM] = segment.out_at.split(':').map(Number) as [number, number]
  const start = inH * 60 + inM
  const rawEnd = outH * 60 + outM
  const end = segment.ends_next_day === true
    ? start + 24 * 60
    : rawEnd <= start
      ? rawEnd + 24 * 60
      : rawEnd
  return [start, end]
}

export const segmentInputsSchema = z
  .array(segmentInputSchema)
  .min(1, 'at least one segment — an attended day is one or more complete IN→OUT pairs (R1)')
  .superRefine((segments, ctx) => {
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i]!
      if (segment.ends_next_day === true && segment.in_at !== segment.out_at) {
        ctx.addIssue({
          code: 'custom',
          message:
            'ends_next_day is only for a 24 h segment — equal clocks plus the flag. ' +
            'A different out_at already means the next day when it reads earlier.',
          path: [i, 'ends_next_day'],
        })
      }
      const [startI, endI] = segmentDaySpan(segment)
      for (let j = i + 1; j < segments.length; j += 1) {
        const [startJ, endJ] = segmentDaySpan(segments[j]!)
        // STRICT overlap, so 14:00-out / 14:00-in stays the legal back-to-back split.
        if (startI < endJ && startJ < endI) {
          ctx.addIssue({
            code: 'custom',
            message: 'two segments of the same day overlap — R1 says effective segments never do',
            path: [j, 'in_at'],
          })
        }
      }
    }
  })

/**
 * `POST /punches/pairs/{id}/replace` (§14 rev 5) — the ONE act that supersedes a wrong
 * AUTOMATIC pair, which T-1's from-to no longer may do (R7 amended PD-256/618/619:
 * «superseding device evidence is a T-6 act only»).
 *
 * The replacement's ORIGIN IS DECIDED BY THE SERVER, not chosen by the caller, and the
 * decision is the whole point: `device_repaired` when the replacement keeps at least one
 * real punch from the pair it replaces, else `supervisor_typed` — which under R2's
 * `punch_pair_acceptance_is_recorded` trigger then REQUIRES a reason, so a replacement
 * carrying no real punch and no reason is refused here rather than at the INSERT.
 *
 * `expected_version` is the pair's own version column, on the same §2.15 rule every other
 * write in this system follows: a replace that carries no version gives the server nothing
 * to compare against and two supervisors typing the same day silently overwrite each other.
 */
export const replacePunchPairSchema = z.strictObject({
  segments: segmentInputsSchema,
  reason_code_id: id,
  note: reasonText.nullable().default(null),
  expected_version: z.int().min(1),
})
export type ReplacePunchPairInput = z.infer<typeof replacePunchPairSchema>

/**
 * `POST /punches/conflicts/{item_id}/resolve` — the three audited acts of §15.3, one per
 * click, each with actor, time, reason, before/after segments and the hour delta.
 *
 * THE UNION, NOT THREE OPTIONAL FIELDS. `segments` belongs to `edited` and to nothing else,
 * so a schema with `segments?` plus `resolution?` would accept `{ resolution: 'adopt_device',
 * segments: [...] }` — a request whose two halves disagree — and the service would have to
 * pick which one the operator meant. A discriminated union makes the disagreement
 * unrepresentable, which is the same discipline `adjustRecordSchema` applies to
 * `to_seconds` versus `in_at`/`out_at`.
 *
 * `keep_approved` REQUIRES A REASON, and the reason is `reason_code_id` — the same field the
 * other two carry, so «reason mandatory» is one CHECK on the queue row rather than a
 * service rule that a later caller forgets. §15.3: «the device segment stays held as
 * evidence and remains visible», so this act writes NOTHING to the held pair: it decides
 * that the approved side stands and leaves the evidence inert, not absent.
 */
export const resolveSegmentConflictSchema = z.discriminatedUnion('resolution', [
  z.strictObject({
    resolution: z.literal('adopt_device'),
    reason_code_id: id,
    note: reasonText.nullable().default(null),
  }),
  z.strictObject({
    resolution: z.literal('keep_approved'),
    reason_code_id: id,
    note: reasonText.nullable().default(null),
  }),
  z.strictObject({
    resolution: z.literal('edited'),
    segments: segmentInputsSchema,
    reason_code_id: id,
    note: reasonText.nullable().default(null),
  }),
])
export type ResolveSegmentConflictInput = z.infer<typeof resolveSegmentConflictSchema>

