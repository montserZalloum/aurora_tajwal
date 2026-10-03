import { ulid } from 'ulid'
import type { SegmentOrigin } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import { conflictExemptForPerson } from '../facts/fixed-pay-exempt.js'
import {
  effectiveSegmentPredicate,
  effectiveSegmentPredicateForDay,
} from './effective-segments.js'

/**
 * HELD-OR-EFFECTIVE — the ONE decision, taken once, in one place (PD-673 R7, study §15.2,
 * and the appendix's «WS-B ordering decision» point 2: the exclusion constraint moved to
 * WS-C «landing in the same commit as the held-or-effective decision in
 * `upsertAttributedRecord`»).
 *
 * ## WHY IT LIVES HERE AND NOT IN THE DATABASE
 * The exclusion constraint is `DEFERRABLE INITIALLY DEFERRED`, so it is checked at COMMIT,
 * and study §15 «Implementation constraints» says the decision is taken «under a per-person
 * lock before the constraint is reached». A writer that inserted a colliding pair and then
 * caught `23P01` would have to decide at COMMIT whether to keep or drop the evidence — and R2
 * («no path deletes a `punch_event`, a `punch_pair` or a raw import row») makes dropping it
 * illegal. Deciding BEFORE the contract is set is what makes the constraint a guarantee about
 * the DATA rather than a failure mode of the IMPORT: by the time the pair is attributed it
 * already carries `held_by_item_id`, and the constraint's predicate
 * (`… AND held_by_item_id IS NULL`) excludes it structurally.
 *
 * ## THE ARRIVAL MATRIX (§15.2), AND THE ONE ROW THIS DECIDES
 *
 * | Existing effective segment | Arriving | Result |
 * |---|---|---|
 * | none | device | effective |
 * | any origin, OVERLAPPING | device | HELD + critical `segment_conflict` |
 * | any origin, NOT overlapping | device | effective (mixed-origin day, legitimate) |
 * | device, overlapping | typed / accepted | refused 409 — `manual-write-rules.ts`, NOT here |
 * | device | the same events re-imported | idempotent by event identity, no new segment |
 * | device | a new device pair overlapping | held + `segment_conflict` (rare; cleaning de-dupes first) |
 *
 * The third row is deliberate and is why this function is narrow: refusing a typed segment
 * that collides with a device segment is a WRITE-ADMISSIBILITY act that belongs to
 * `manual-write-rules.ts` and answers 409 before any pair exists, so there is nothing here to
 * hold. What arrives here through ATTRIBUTION is a pair that pairing has already built, and
 * the question is only whether it may be EFFECTIVE.
 */

/** What the caller must already know about the arriving pair. */
export type ArrivingSegment = {
  pairId: string
  personId: string
  contractId: string
  entryDate: string
  /** R1's `origin` column (WS-B). The matrix row that holds is the DEVICE row. */
  origin: SegmentOrigin
  legalEntityId: string
  departmentId: string | null
  siteId: string | null
}

export type SegmentArrivalDecision = {
  /** `true` when the pair is stored attributed but held, with a `segment_conflict` open. */
  held: boolean
  /** The item that holds it, or `null` when the pair is effective. */
  conflictItemId: string | null
  /**
   * WS-C3: the pair must stay UNATTRIBUTED evidence — `employment_contract_id` keeps its
   * `NULL`, no `attendance_record` is written and no queue item is raised. This is the
   * exempt overlap's whole shape; see `decideHeldOrEffective` for why the other two answers
   * are both wrong here.
   */
  leaveUnattributed?: boolean
}

/**
 * THE PERSON LOCK. Two writers can attribute two different device pairs to the same person
 * in the same window — a badge reprocess and an import, two files, two sessions — and the
 * overlap test is only sound against a settled day. `hashtextextended` is the codebase's
 * lock hash everywhere else (`classification-requests.ts:67`, `billing/run/lock.ts:15`) and
 * the key is namespaced so it can never collide with a record-scoped or batch-scoped lock.
 */
export async function lockPersonSegments(
  tx: Pick<Tx, 'query'>,
  personId: string,
): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `attendance-segment-arrival:${personId}`,
  ])
}

/**
 * Take the per-person lock, then answer held-or-effective.
 *
 * Called from `upsertAttributedRecord` BEFORE `UPDATE punch_pair SET
 * employment_contract_id`, and the caller must have taken `lockPersonSegments` first — the
 * two are exported separately so the lock is visibly a statement of the CALLER's intent
 * rather than something hidden inside a decision function that also writes.
 */
export async function decideHeldOrEffective(
  tx: Tx,
  arriving: ArrivingSegment,
): Promise<SegmentArrivalDecision> {
  const { rows: arrivingRows } = await tx.query<{
    in_at: Date
    out_at: Date
    held_by_item_id: string | null
  }>(
    'SELECT in_at, out_at, held_by_item_id FROM punch_pair WHERE id = $1',
    [arriving.pairId],
  )
  const row = arrivingRows[0]
  if (!row) throw new Error(`decideHeldOrEffective: no punch_pair ${arriving.pairId}`)

  // IDEMPOTENCE IS THE FIRST CASE, NOT AN AFTERTHOUGHT. A badge reprocess, a re-import of
  // the same file and a merge all re-enter this point with the same pair. The pair is
  // already held by an item, so the answer is that SAME item and this is a no-op — which is
  // what makes «re-importing the same events stays idempotent (no second item)» true
  // structurally instead of by a dedupe table nobody remembers to write.
  if (row.held_by_item_id !== null) {
    return { held: true, conflictItemId: row.held_by_item_id }
  }

  // ONLY THE DEVICE ROW OF THE MATRIX IS DECIDED HERE. A typed or accepted segment is
  // refused by `manual-write-rules.ts` before it reaches a pair, and a `device_repaired`
  // segment is the completion of real device evidence (R6) — both are written by their own
  // endpoints, not by attribution, so an attributed arrival of either is not a late file.
  if (arriving.origin !== 'device') {
    return { held: false, conflictItemId: null }
  }

  // R7's LAST SENTENCE, via WS-X1's hook: a fixed-pay exempt contract gets no
  // `segment_conflict`, no halt and no hold from its stray punches, because R9 says its
  // punches are evidence that never decide pay. `conflictExemptForPerson` is the §12.0
  // predicate (wired at the WS-C1/WS-X1 merge).
  //
  // IT CANNOT BE AN EARLY RETURN ANY MORE — THAT WAS THE WS-C3 DEFECT. Exempt and effective
  // sounds safe until the exemption runs on a day that ALSO has a real, non-exempt segment:
  // the exempt pair then overlaps it, 1151's exclusion constraint is `DEFERRABLE INITIALLY
  // DEFERRED`, and the violation surfaces at COMMIT as 23P01 — the import dies with the
  // evidence already written (R2 forbids dropping it) and the file is lost. So the exemption
  // is read here but DECIDED after the overlap test, which is the test that knows whether
  // there is a collision at all.
  const exempt = await conflictExemptForPerson(
    tx,
    arriving.personId,
    arriving.contractId,
    arriving.entryDate,
  )

  const { rows: existingRows } = await tx.query<ExistingEffectiveSegment>(
    // THE OVERLAP TEST IS THE CONSTRAINT'S OWN OPERATOR, `[)` half-open on both sides, so
    // the code and the database cannot disagree about whether two segments that merely TOUCH
    // at an instant (14:00 out, 14:00 in — a back-to-back split shift, §16) collide. The
    // arriving pair is excluded by id because on a RE-ATTRIBUTION it is already attributed
    // and would otherwise overlap itself.
    `SELECT p.id, p.in_at, p.out_at, p.origin, p.entry_date::text AS entry_date,
            p.employment_contract_id, p.duration_seconds
       FROM punch_pair p
      WHERE p.person_id = $1
        AND p.id <> $2::text
        AND p.employment_contract_id IS NOT NULL
        AND p.superseded_by_pair_id IS NULL
        AND p.held_by_item_id IS NULL
        AND p.out_at IS NOT NULL
        AND tstzrange(p.in_at, p.out_at, '[)') && tstzrange($3::timestamptz, $4::timestamptz, '[)')
      ORDER BY p.in_at, p.id
      LIMIT 1`,
    [arriving.personId, arriving.pairId, row.in_at, row.out_at],
  )
  const existing = existingRows[0]
  if (existing) {
    // THE EXEMPT OVERLAP — R7's carve-out and R9's evidence-only rule, in one branch.
    //
    // R7 says a fixed-pay exempt contract NEVER gets a `segment_conflict`; R9 says its
    // punches are kept as evidence and never priced. So `held` is out (a held pair is an
    // ATTRIBUTED pair carrying `held_by_item_id`, and the `held` answer is what opens the
    // item) and `effective` is out (the constraint refuses it at COMMIT, killing the import).
    //
    // The answer is a THIRD one: leave the pair UNATTRIBUTED. `employment_contract_id` keeps
    // its `NULL`, which is exactly the population 1151's predicate exempts («unattributed
    // evidence pairs … never trip it»), and exactly the population every reader already
    // treats as evidence with no contract — so nothing is counted, nothing is doubled, no
    // record appears, and the day keeps the ONE segment that is real.
    //
    // WHY NOT JUST ATTRIBUTE IT AND TRIM IT: trimming would edit the arriving evidence's
    // instants, and R2 makes `in_at`/`out_at` immutable. WHY NOT SUPERSEDE THE OTHER SEGMENT:
    // R7 is explicit that a device segment never supersedes automatically, and here the other
    // segment may be TYPED or ACCEPTED — a supervisor decision that a stray punch may not
    // silently erase (L-1). Both pairs stay readable on T-4/T-6, which is what R9 promises.
    //
    // NO ATTRIBUTION-REPAIR LOOP (checked before choosing this shape, per the lane brief):
    // `AttributionService.attribute` is entered ONCE per pair from the ingestion pipeline and
    // is never re-entered on its own — nothing scans for unattributed pairs. Its only
    // re-entry is `assignAttributionContracts` (`queue.service.ts:585`), and that runs only
    // inside the resolution of an already-open `attribution_ambiguous` item. This branch
    // raises NO item, so nothing re-drives it, and if a person does have an unrelated
    // `attribution_ambiguous` item for the same day, re-resolving it re-enters here and gets
    // the SAME answer — idempotent, one pass, no new ticket, no escalation.
    if (exempt) {
      return { held: false, conflictItemId: null, leaveUnattributed: true }
    }
    const itemId = await raiseSegmentConflict(tx, arriving, row, existing)
    return { held: true, conflictItemId: itemId }
  }

  // NO COLLISION — the exemption no longer changes the answer, and for a reason that is
  // worth stating: an exempt pair that overlaps nothing is a legal effective segment. R9
  // exempts the CONTRACT from a segment REQUIREMENT and forbids pricing its punches; it does
  // not say the evidence may not be attributed, and §12.1 keeps «an exempt person's real
  // punches may still pair into device segments (evidence)» and shows them on T-4/T-6. The
  // later approval-total test is skipped for the same reason the exempt row used to be: a
  // clock-less approved total is a pre-cut-over shape this writer must not adjudicate.
  if (exempt) {
    return { held: false, conflictItemId: null }
  }

  // A SECOND EXISTENCE TEST, AND IT IS NOT A FALLBACK — IT IS THE PRE-CUT-OVER SHAPE OF THE
  // SAME LAW, and post-cut-over it is DEAD. A supervisor who ACCEPTS a roster suggestion used
  // to be sent a `seconds` body and re-walked against the server's fresh suggestion
  // (`manual-entry.service.ts:551-558`), so the approved attendance that day was a TOTAL with
  // no clocks behind it and therefore NO `punch_pair` at all: there was no interval for the
  // operator above to compare against, and asking whether a 10:00→14:00 device pair «overlaps»
  // 12 approved hours is not a question the data could answer.
  //
  // The arrival was therefore not PROVEN admissible, and L-1's rule is «keep both, detect the
  // conflict, never add the hours, never change pay silently, open a clear review». Losing the
  // approved 12 h to a Σ recompute is exactly the silent change L-1 forbids, so a device pair
  // arriving on a day whose approved attendance is a clock-less total was HELD.
  //
  // PD-673 R10 REMOVES THAT SHAPE: an accepted suggestion or a typed entry is now SEGMENTS
  // (`origin` typed/accepted), so the operator above compares the arriving pair against real
  // intervals and L-1 HOLDS THROUGH SEGMENTS — which is the branch that runs from the cut-over
  // on, and the one `segment-arrival.spec.ts` witnesses with the cut-over set. `times_unknown`
  // is false on every row from the cut-over on, so the probe below matches nothing.
  //
  // IT IS KEPT ANYWAY, AND IT CANNOT LOOSEN ANYTHING. It is gated on the cut-over so that
  // `arrivingPairDecision` is a pure function of the DATA, not of when it happened to run —
  // a legacy row must still be held while a legacy row exists. Every arm of this function is
  // «held» or «not held»; this one can only ADD a hold, never remove one, so a stale probe
  // could at worst hold a pair one day longer and never let a conflict through.
  //
  // `NOT EXISTS … effective pair on this contract-day` is what stops this from firing on a day
  // that DOES have segments: a record whose hours come from real segments is already answered
  // by the operator above, and holding a second device pair on a mixed-origin day would refuse
  // the legitimate §15.2 row.
  // A MISSING ROW IS THE PRE-CUT-OVER ANSWER, exactly as in payroll's `ssDayCount`. The
  // single-row cut-over table is a business table, so an emptied table (a test's `truncateAll`)
  // must not be read as «the cut-over is on» — that would silently drop the legacy hold.
  const { rows: cutoverRows } = await tx.query<{ segments_required_from: string | null }>(
    `SELECT segments_required_from::text AS segments_required_from
       FROM attendance_segment_cutover WHERE id`,
  )
  const preCutOverShape = (cutoverRows[0]?.segments_required_from ?? null) === null
  const { rows: approvedTotal } = preCutOverShape
    ? await tx.query<{ id: string; device_seconds: number; source_flag: string }>(
        `SELECT ar.id, ar.device_seconds, ar.source_flag
           FROM attendance_record ar
          WHERE ar.person_id = $1
            AND ar.employment_contract_id = $2
            AND ar.entry_date = $3::date
            AND ar.device_seconds > 0
            AND ar.times_unknown
          AND NOT EXISTS (
              SELECT 1 FROM punch_pair p
               WHERE p.person_id = ar.person_id
                 AND p.employment_contract_id = ar.employment_contract_id
                 AND p.entry_date = ar.entry_date
                 AND ${effectiveSegmentPredicate('p', 2)}
                 AND ${effectiveSegmentPredicateForDay('p')}
            )
          LIMIT 1`,
        [arriving.personId, arriving.contractId, arriving.entryDate],
      )
    : { rows: [] as { id: string; device_seconds: number; source_flag: string }[] }
  const total = approvedTotal[0]
  if (total) {
    const itemId = await raiseSegmentConflictAgainstApprovedTotal(tx, arriving, row, total)
    return { held: true, conflictItemId: itemId }
  }

  return { held: false, conflictItemId: null }
}

type ExistingEffectiveSegment = {
  id: string
  in_at: Date
  out_at: Date
  origin: SegmentOrigin
  entry_date: string
  employment_contract_id: string
  duration_seconds: number
}

/**
 * The critical `segment_conflict` item for a pair that overlaps an existing EFFECTIVE
 * SEGMENT, and the id the pair is held by.
 */
async function raiseSegmentConflict(
  tx: Tx,
  arriving: ArrivingSegment,
  arrivingRow: { in_at: Date; out_at: Date },
  existing: ExistingEffectiveSegment,
): Promise<string> {
  // §15.2: the evidence carries BOTH segments, so the person deciding is not asked to go and
  // look, plus the hour difference between them. `overlap_seconds` is the intersection,
  // because «overlapping» is a claim about instants and the reviewer needs its size, not just
  // its existence.
  const overlapSeconds = Math.max(
    0,
    Math.min(arrivingRow.out_at.getTime(), existing.out_at.getTime()) -
      Math.max(arrivingRow.in_at.getTime(), existing.in_at.getTime()),
  ) / 1000
  return insertSegmentConflictItem(tx, arriving, {
    conflict_with: 'effective_segment',
    held_pair: {
      punch_pair_id: arriving.pairId,
      in_at: arrivingRow.in_at.toISOString(),
      out_at: arrivingRow.out_at.toISOString(),
      origin: 'device',
      entry_date: arriving.entryDate,
      employment_contract_id: arriving.contractId,
    },
    existing_segment: {
      punch_pair_id: existing.id,
      in_at: existing.in_at.toISOString(),
      out_at: existing.out_at.toISOString(),
      origin: existing.origin,
      entry_date: existing.entry_date,
      employment_contract_id: existing.employment_contract_id,
      duration_seconds: existing.duration_seconds,
    },
    overlap_seconds: overlapSeconds,
    hour_difference_seconds:
      (arrivingRow.out_at.getTime() - arrivingRow.in_at.getTime()) / 1000 -
      existing.duration_seconds,
  })
}

/**
 * The same item for the pre-cut-over shape: the day's approved attendance is a clock-less
 * total (§15.4, L-1), so there is no second interval to quote and the evidence says so
 * rather than inventing one. The approval state IS quotable — the record's `source_flag` is
 * the origin rollup the reviewer needs — and the hour difference is the honest one: the
 * device segment's length against the approved total, which is the number §15.2 promises
 * them.
 */
async function raiseSegmentConflictAgainstApprovedTotal(
  tx: Tx,
  arriving: ArrivingSegment,
  arrivingRow: { in_at: Date; out_at: Date },
  approved: { id: string; device_seconds: number; source_flag: string },
): Promise<string> {
  const deviceSeconds = (arrivingRow.out_at.getTime() - arrivingRow.in_at.getTime()) / 1000
  return insertSegmentConflictItem(tx, arriving, {
    conflict_with: 'approved_total_without_clocks',
    held_pair: {
      punch_pair_id: arriving.pairId,
      in_at: arrivingRow.in_at.toISOString(),
      out_at: arrivingRow.out_at.toISOString(),
      origin: 'device',
      entry_date: arriving.entryDate,
      employment_contract_id: arriving.contractId,
    },
    existing_segment: {
      attendance_record_id: approved.id,
      // A pre-cut-over hours-only row has NO instants, and inventing them here would put
      // fabricated clocks in front of the person who has to decide. `null` is the answer.
      in_at: null,
      out_at: null,
      origin: approved.source_flag,
      entry_date: arriving.entryDate,
      employment_contract_id: arriving.contractId,
      duration_seconds: approved.device_seconds,
    },
    overlap_seconds: null,
    hour_difference_seconds: deviceSeconds - approved.device_seconds,
  })
}

/**
 * The INSERT, shared by both raise paths.
 *
 * `subject_ref` is EXACTLY the three keys `SUBJECT_REF_KEYS.segment_conflict` allows
 * (`packages/contracts/src/attendance/queue.ts:244`) and names the **HELD** pair, which is
 * the pair the conflict is ABOUT: `subject_ref.punch_pair_id` is what T-7 links to and what
 * «keep approved» leaves pointing at inert evidence forever. The generated `subject_key` is
 * `md5(subject_ref::text)`, so the partial UNIQUE
 * `review_queue_item_one_open_per_subject` on `(legal_entity_id, kind, subject_key) WHERE
 * status <> 'resolved'` (0308) is what stops a second open item for the same held pair even
 * if this were somehow reached twice — the `ON CONFLICT DO NOTHING` is the belt, the
 * `held_by_item_id` early return in `decideHeldOrEffective` is the braces.
 *
 * `severity = 'critical'` is the study's word (§10, §15.2) and is what puts the ticket at the
 * top of T-7. `blocks_close` is forced `true` rather than resolved from `queue_sla`, because
 * §15.4 makes the close block a DOMAIN INVARIANT of this kind — the precedent is the queue
 * writer's own `blocksCloseOverride` («A domain invariant may force a close blocker
 * irrespective of the mutable queue SLA»), and a site that later edits its `queue_sla` must
 * not be able to quietly unblock closing a month that still holds a conflict. The close LOOPS
 * that CONSUME this flag are WS-C's sibling C3; this row carries the fact they will read.
 */
async function insertSegmentConflictItem(
  tx: Tx,
  arriving: ArrivingSegment,
  evidence: Record<string, unknown>,
): Promise<string> {
  const subjectRef = {
    punch_pair_id: arriving.pairId,
    person_id: arriving.personId,
    entry_date: arriving.entryDate,
  }
  const { rows: existingItem } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'segment_conflict' AND status <> 'resolved'
        AND subject_ref ->> 'punch_pair_id' = $2
      LIMIT 1`,
    [arriving.legalEntityId, arriving.pairId],
  )
  if (existingItem[0]) return existingItem[0].id

  const itemId = ulid()
  await tx.query(
    `INSERT INTO review_queue_item
       (id, legal_entity_id, kind, subject_ref, evidence, person_id, site_id, department_id,
        severity, blocks_close, period)
     VALUES ($1, $2, 'segment_conflict', $3::jsonb, $4::jsonb, $5, $6, $7, 'critical', true, $8)
     ON CONFLICT (legal_entity_id, kind, subject_key) WHERE status <> 'resolved' DO NOTHING`,
    [
      itemId,
      arriving.legalEntityId,
      JSON.stringify(subjectRef),
      JSON.stringify(evidence),
      arriving.personId,
      arriving.siteId,
      arriving.departmentId,
      // WS-C3: `period` is what the CLOSE reads. `collectBlockers` scopes its open-item query by
      // `rqi.period = $3` (the department's `year_month`), so a conflict raised without this
      // column would be invisible to the very close block §15.4 makes it responsible for — the
      // item would sit at the top of T-7, halt the person's slip, and still let the month close
      // over a contested day. Derived from `entry_date` rather than from a period lookup, because
      // the conflict is about ONE day and the day already names its month exactly.
      arriving.entryDate.slice(0, 7),
    ],
  )
  // `DO NOTHING` can lose the race to a concurrent writer that inserted the same subject
  // first, so the id is read back rather than assumed: the pair must be held by the item
  // that actually exists, and `held_by_item_id` is a foreign key.
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM review_queue_item
      WHERE legal_entity_id = $1 AND kind = 'segment_conflict' AND status <> 'resolved'
        AND subject_ref ->> 'punch_pair_id' = $2
      LIMIT 1`,
    [arriving.legalEntityId, arriving.pairId],
  )
  return rows[0]?.id ?? itemId
}
