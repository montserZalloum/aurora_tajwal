import type { PairingMethod, SegmentOrigin, SourceFlag } from '@tajwal/contracts'

/**
 * `pairing_method` → `origin`. THE ONE MAPPING (PD-673 R1, study §10).
 *
 * **SINCE WS-B THIS IS A WRITER-SIDE FUNCTION, NOT A READER-SIDE ONE.** `punch_pair.origin`
 * is a NOT NULL column (`api/db/migrations/1150_attendance_segments.sql`), so a reader no
 * longer derives anything: `segments/effective-segments.ts` selects the column. What this
 * function is now for is the other half of the pair —
 *
 *   · EVERY `INSERT INTO punch_pair` writer calls it, so the eight machine methods and the
 *     one flag branch are written down once instead of being re-typed as a SQL literal at
 *     each of the nine call sites. A literal at each site is how `manual` would quietly
 *     become `device` at one of them.
 *   · THE MIGRATION'S BACKFILL REPRODUCES THIS TABLE IN SQL, and the migration raises if a
 *     row comes out of that UPDATE with no origin. The two are written side by side on
 *     purpose: this file is the specification, the backfill is the executor, and changing
 *     one without the other is the only way they can disagree.
 *
 * STUDY §10 SAYS THE TWO COLUMNS ANSWER DIFFERENT QUESTIONS, and this table is that claim
 * made executable:
 *
 *   · `pairing_method` is the HOW — «which pairing rule produced this row». It stays
 *     exactly as it is, with all nine values, because the pairing engine and the cleaning
 *     rules need to tell a state-machine pairing from a FILO repair.
 *   · `origin` is the WHO VOUCHES — «a machine, a supervisor's repair, a supervisor's
 *     keyboard, or a suggestion a supervisor accepted». It is what a signed sheet shows
 *     beside the hours, because those are four different facts about a person's day and a
 *     client asking «من أين جاءت الساعات؟» deserves an answer that is not a pairing rule's
 *     internal vocabulary.
 *
 * THE TWO COLLAPSE TOGETHER WHERE THEY CAN. `state_machine` and `roster_window` are both
 * «the machine decided» from a reader's point of view — the roster rescue is a better
 * guess, not a human vouching — and D2's whole point is that a suggestion is never device
 * evidence, which no amount of pairing-rule detail changes.
 *
 * `manual` AND `offline` ARE THE ONE PLACE THE METHOD ALONE CANNOT TELL. Both are a
 * supervisor typing two clocks: `manual` is PD-12's from-to entry and `offline` is the
 * same act captured on a tablet and replayed. So the mapping is exact for eight of the
 * nine values and consults the record's `source_flag` for the ninth pair — because the one
 * question `pairing_method` structurally cannot answer is «did this supervisor type these
 * clocks, or ACCEPT what the roster proposed them?» (D2), and the answer to that lives on
 * the record as `مقترح`. WS-B's `origin` column makes this branch disappear by storing the
 * answer; until then it is derived, deterministically, in this function.
 *
 * WHAT IS DELIBERATELY NOT HERE: `held_by_item_id` (WS-B), `accepted_by`/`accepted_at`
 * (WS-B), and any interpretation of hours. This is a labelling function and it stays one —
 * the moment it grows a `if (isTwentyFourHour)` it has become a derivation wearing a
 * mapping's clothes.
 */

/**
 * The eight methods the method alone resolves. `satisfies Record<…>` over the WHOLE
 * `PairingMethod` union is what makes the ninth impossible to forget: a tenth value
 * arriving in the 0750 CHECK is a COMPILE error here, not a segment silently labelled
 * `device` because a switch statement's default arm said so.
 */
const ORIGIN_BY_METHOD = {
  // ── device: a pairing rule produced it, no human act ──
  state_machine: 'device',
  roster_window: 'device',
  filo_row: 'device',
  filo_night_repair: 'device',
  // ── device_repaired: real device evidence a human completed or re-paired (T-6) ──
  manual_completion: 'device_repaired',
  manual_pair: 'device_repaired',
  // ── the accepted suggestion, which no writer produces today (D2) ──
  suggested: 'roster_suggestion_accepted',
  // ── manual / offline: a supervisor typed the clocks; see above for the flag branch ──
  manual: 'supervisor_typed',
  offline: 'supervisor_typed',
} as const satisfies Record<PairingMethod, SegmentOrigin>

/** The only method that reaches for `source_flag`: a typed pair may be an accepted suggestion. */
const TYPED_METHODS: readonly PairingMethod[] = ['manual', 'offline']

/** `attendance_record.source_flag` = مقترح — «proposed», the flag a D2 acceptance carries. */
const SUGGESTED_SOURCE_FLAG: SourceFlag = 'مقترح'

/**
 * THE SEGMENT'S ORIGIN. Pure, total, and the only place the two questions are asked.
 *
 * `source_flag` is the RECORD's, and it is only consulted for the two methods that cannot
 * be told apart without it; passing it for any other method is harmless and the argument
 * is not optional, because an optional flag would let a caller that has not loaded the
 * record quietly get a different origin than a caller that has — the same derivation
 * answering two different questions depending on who asked.
 */
export function segmentOrigin(method: PairingMethod, sourceFlag: SourceFlag | null): SegmentOrigin {
  if (TYPED_METHODS.includes(method)) {
    return sourceFlag === SUGGESTED_SOURCE_FLAG
      ? 'roster_suggestion_accepted'
      : ORIGIN_BY_METHOD[method]
  }
  return ORIGIN_BY_METHOD[method]
}

/**
 * The flag the LEGACY read shows for a segment's origin, for the additive readers that
 * carry `source_flag` beside `origin`.
 *
 * IT IS NOT A CONVERSION IN THE OTHER DIRECTION. `attendance_record.source_flag` is a
 * per-RECORD rollup (0750:48-49) and the study §10 table shows exactly this precedence
 * (any accepted → مقترح, else any typed → يدوي, else any repaired → مصلح, else آلي); this
 * helper is a faithful statement of it for ONE record's segments, not an attempt to
 * reconstruct a record from a segment. A record whose segments are mixed reads آلي here
 * only if a caller asks per segment — which is why the per-cell rollup stays where it is,
 * in SQL, and is not rebuilt in TypeScript.
 */
export function originToSourceFlag(origins: readonly SegmentOrigin[]): SourceFlag {
  if (origins.includes('roster_suggestion_accepted')) return 'مقترح'
  if (origins.includes('supervisor_typed')) return 'يدوي'
  if (origins.includes('device_repaired')) return 'مصلح'
  return 'آلي'
}
