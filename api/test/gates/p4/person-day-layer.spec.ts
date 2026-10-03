import { describe, expect, it } from 'vitest'
import { seedOrgFixture, seedLookupsFixture, seedPersonFixture, seedContractFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2, `gates/p4/person-day-layer.spec.ts`:
 *
 *   > one CURRENT row per (entity, person, date) regardless of contract count; `over_16h` false
 *   > at exactly 16 h and true at 16 h 1 s; `over_24h` at 24 h 1 s; timed rows with an overlap ⇒
 *   > `time_overlap` and a repair-only `cross_contract_overlap` item; phase-3 `over_16h_person_day` items are
 *   > closed when the total drops below 16 h and opened when it rises; a same-day duplicate
 *   > merge combines a colliding pair.
 *
 * The MERGE collision is the landed `classification-movers.spec.ts`; this file cites it rather
 * than duplicating it, and owns the reconciliation, the current-row lifecycle and the
 * boundaries.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPersonDayClassificationService().classify(…)` throws
 *   `owedBy('PersonDayClassificationService', 'P4-T08')`.
 * - **Reaches the writer.** T08 writes the person-day row and OPENs/CLOSEs the phase-3
 *   `over_16h_person_day` / `over_24h_person_day` queue items; fixtures seed only the
 *   attendance records and day rows, and the STALE item the service must close.
 * - **Golden not from the SUT.** spec §2.7's thresholds (`> 16 h`, `> 24 h`), PD-347
 *   (supersession), `overlapping-timed-records.json` (3,600 s window).
 * - **Negative control is reachable.** 16 h (false) vs 16 h 1 s (true); an existing stale item
 *   (must close) vs no item (must open); a non-overlapping timed pair vs the overlapping one.
 * - **Pins sourced.** spec §2.7–§2.8 (FR-ATT-9, PRD §5.4.4–5.4.5), PD-347.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const DAY = '2026-05-14'

const CTX: WriteContext = {
  actorId: 'p4-t08',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t08-person-day-layer',
}

type Spec = {
  seconds: number
  inAt?: string
  outAt?: string
  /**
   * R7's arriving device evidence, stored HELD. It is a SECOND segment on this record, never the
   * only one: R1 refuses a record with no EFFECTIVE segment, and in the product the held arrival
   * sits beside the day that is already established.
   */
  heldWindow?: { inAt: string; outAt: string }
  heldByItemId?: string
  origin?: 'device' | 'supervisor_typed'
}

/**
 * WHERE each contract's segment sits on the day, when the test does not state instants.
 *
 * PD-673 R1/R7: one person's day is a SEQUENCE, and `1151`'s
 * `punch_pair_effective_segments_do_not_overlap` refuses two effective segments covering the same
 * minutes — with no test escape. So a >20 h person-day is NOT an overlap, it is a long day laid
 * out back to back, and that is how it is planted here. The cursor TOUCHES rather than overlaps:
 * `[a, b)` and `[b, c)` are disjoint, which is what makes the day legal.
 *
 * The start is 06:00 Amman so a 24 h first segment ends at 06:00 the NEXT day — R1's only 24 h
 * spelling (equal clocks plus `ends_next_day`, realised here by `out_at > in_at` across midnight).
 */
const DAY_START_MS = Date.parse(`${DAY}T06:00:00+03:00`)

function laidOutWindow(startMs: number, seconds: number): { inAt: string; outAt: string } {
  return {
    inAt: new Date(startMs).toISOString(),
    outAt: new Date(startMs + seconds * 1000).toISOString(),
  }
}

async function seedPersonDayWorld(specs: readonly Spec[]): Promise<{ personId: string }> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contracts: string[] = []
  let cursorMs = DAY_START_MS
  for (const [index, spec] of specs.entries()) {
    const contract = await seedContractFixture({
      n: index + 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[index % 2],
      gradeId: lookups.gradeIds[index % 3],
    })
    contracts.push(contract.id)
    // A stated instant is evidence and is never moved; a derived one is this file's convention
    // and is laid out after whatever the person already has that day.
    const window = spec.inAt !== undefined && spec.outAt !== undefined
      ? { inAt: spec.inAt, outAt: spec.outAt }
      : laidOutWindow(cursorMs, spec.seconds)
    cursorMs = new Date(window.outAt).getTime()
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: DAY,
      payableSeconds: spec.seconds,
      // PD-673 R1/R4: an attended day IS its segments. The `times_unknown: true` row this used
      // to write is refused at COMMIT by `attendance_record_has_effective_segment` since 1156,
      // and R4 retires it as a way to say anything — a day with no clocks is a day STATE now
      // (absence, leave, rest, public holiday, R13 exempt), not a record. What this file is
      // actually about is a day that WAS worked and produced money, so every row carries the
      // segment behind it and the classifier reads timed evidence.
      segments: [
        { ...window, origin: spec.origin ?? 'supervisor_typed' },
        ...(spec.heldWindow
          ? [{ ...spec.heldWindow, origin: 'device' as const, heldByItemId: spec.heldByItemId ?? null }]
          : []),
      ],
    })
  }
  await seedRosterCoverFixture({ contractIds: contracts, period: '2026-05', hours: 8 })

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-PDL', default_legal_entity_id(), 'p4 person-day', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-PDL', default_legal_entity_id(), 'person', $1, '2026-05', 'manual',
             'running', 'RS-P4-PDL')`,
    [person.id],
  )
  const dayRows = await ownerPool().query<{ id: string; employment_contract_id: string }>(
    `SELECT id, employment_contract_id FROM attendance_record WHERE person_id = $1`,
    [person.id],
  )
  for (const row of dayRows.rows) {
    const spec = specs[contracts.indexOf(row.employment_contract_id)]!
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       VALUES ('DC-PDL-' || $1, default_legal_entity_id(), $1, $2, $3, $4::date, 28800, 'work',
               $5, $5, 0, 0, 0, 0, 0, 0, false, NULL, 'RS-P4-PDL', 1, NULL, 'roster_comparison',
               false, true, '{}'::jsonb, NULL, 'p4-pdl-' || $1, 'CRUN-P4-PDL')`,
      [row.id, row.employment_contract_id, person.id, DAY, spec.seconds],
    )
  }
  return { personId: person.id }
}

function classify(personId: string) {
  // RED HERE: the factory throws `owedBy('PersonDayClassificationService', 'P4-T08')`.
  return createPersonDayClassificationService().classify(
    { personId, entryDate: DAY, statutoryDaySeconds: 8 * HOUR },
    CTX,
  )
}

function queueItemKindFor(personId: string): Promise<Array<{ kind: string; status: string; n: string }>> {
  return ownerPool()
    .query<{ kind: string; status: string; n: string }>(
      `SELECT kind, min(status) AS status, count(*)::text AS n FROM review_queue_item
        WHERE kind IN ('over_16h_person_day', 'over_24h_person_day')
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2
        GROUP BY kind ORDER BY kind`,
      [personId, DAY],
    )
    .then((result) => result.rows)
}

describe('person-day-layer · one CURRENT compliance row per person-day (FR-EMP-16)', () => {
  it('two 8 h contracts total 16 h — over_16h is FALSE at exactly 16 h', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(16 * HOUR)
    expect(row.summed_contract_seconds).toBe(16 * HOUR)
    // The two contracts are laid out back to back, so the union is the sum and nothing overlaps.
    expect(row.interval_union_seconds).toBe(16 * HOUR)
    expect(row.overlap_seconds).toBe(0)
    expect(row.contract_count).toBe(2)
    expect(row.over_16h, '16 h is not > 16 h').toBe(false)
    expect(row.over_24h).toBe(false)
    // PD-673 R1: every attended day is segment-backed since the cut-over, so the interval check
    // is the ONLY path and `day_sum_only` is legacy-only (PD-198/PD-240/PD-661 L4, dropped in
    // WS-G). The branch stays in the product; nothing post-cut-over can reach it.
    expect(row.concurrency_check_kind, 'a segment-backed day is timed, never day-summed').toBe(
      'time_overlap',
    )
    expect(row.superseded_at).toBeNull()
  })

  it('16 h 1 s crosses the 16 h line', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR + 1 }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(16 * HOUR + 1)
    expect(row.over_16h).toBe(true)
    expect(row.over_24h).toBe(false)
  })

  it('24 h 1 s crosses the 24 h line, opening BOTH independent alerts', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 12 * HOUR }, { seconds: 12 * HOUR + 1 }])
    const row = await classify(personId)
    expect(row.total_actual_seconds).toBe(24 * HOUR + 1)
    expect(row.over_16h).toBe(true)
    expect(row.over_24h).toBe(true)

    // PD-165: the two thresholds are INDEPENDENT, both raised at 25 h, never a ladder.
    // Removing either reconciliation call leaves one kind missing here.
    const items = await queueItemKindFor(personId)
    expect(items.map((item) => item.kind)).toEqual(['over_16h_person_day', 'over_24h_person_day'])
    for (const item of items) {
      expect(item.n, `${item.kind} opens exactly once`).toBe('1')
      expect(item.status).toBe('open')
    }
  })

  it('two device segments sharing an hour ⇒ the later one is HELD under a segment_conflict, and the person-day layer counts no overlap', async () => {
    // PD-673 R1/R7. This used to seed two EFFECTIVE segments covering the same hour and assert
    // that the person-day layer unioned them to 15 h and raised a repair-only
    // `cross_contract_overlap`. That world is gone: `1151`'s
    // `punch_pair_effective_segments_do_not_overlap` refuses two effective segments on the same
    // minutes and has no test escape, so an overlap between EFFECTIVE segments of one person is
    // unrepresentable.
    //
    // The R7 truth, planted the way the product does it: overlapping DEVICE evidence is stored
    // HELD — kept, never counted, never summed (R2/R3) — naming an open critical
    // `segment_conflict` for review. So the person-day layer reads ONE effective segment, sees no
    // overlap at all, and the review signal is the conflict item, not a cross-contract overlap.
    // The conflict item is the segment's `held_by_item_id`, so it has to exist first; its
    // `subject_ref` then names the segment, which only has an id once the row is written. Seed
    // with the exact key shape the fixture insists on (queue.ts:183-204) and backfill the id
    // below — `subject_key` is a digest of the ref, so the shape must never drift.
    const conflict = await seedReviewQueueItemFixture({
      kind: 'segment_conflict',
      subjectRef: { punch_pair_id: 'backfilled-below', person_id: 'p4-pdl', entry_date: DAY },
      status: 'open',
    })
    const { personId } = await seedPersonDayWorld([
      { seconds: 8 * HOUR, inAt: `${DAY}T06:00:00+03:00`, outAt: `${DAY}T14:00:00+03:00` },
      {
        // The day is already established 14:00→22:00; the 13:00→21:00 device file then arrives
        // overlapping both it and the first contract's hour, so it is stored HELD. A held
        // segment is never the record's only one — R1 refuses that — so it arrives beside the
        // day it conflicts with, exactly as ingest stores it.
        seconds: 8 * HOUR,
        heldWindow: { inAt: `${DAY}T13:00:00+03:00`, outAt: `${DAY}T21:00:00+03:00` },
        heldByItemId: conflict.id,
      },
    ])
    const { rows: heldRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM punch_pair WHERE held_by_item_id = $1`,
      [conflict.id],
    )
    await ownerPool().query(
      `UPDATE review_queue_item
          SET subject_ref = subject_ref || jsonb_build_object('punch_pair_id', $2::text)
        WHERE id = $1`,
      [conflict.id, heldRows[0]!.id],
    )
    const row = await classify(personId)
    // R3: the held segment is kept and never summed, so the person-day totals only the two
    // EFFECTIVE segments — 16 h, not the 24 h the raw clock span would suggest.
    expect(row.total_actual_seconds).toBe(16 * HOUR)
    expect(row.summed_contract_seconds).toBe(16 * HOUR)
    expect(row.over_16h).toBe(false)
    // Every row still has an effective segment, so the interval check runs and reports the union.
    expect(row.concurrency_check_kind).toBe('time_overlap')
    expect(row.interval_union_seconds).toBe(16 * HOUR)
    expect(row.overlap_seconds, 'effective segments of one person never overlap').toBe(0)

    const { rows: overlaps } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'cross_contract_overlap'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2`,
      [personId, DAY],
    )
    expect(
      overlaps[0]?.n,
      'no cross_contract_overlap can open: effective segments of one person never overlap',
    ).toBe('0')

    // The R7 review signal is the open conflict, and the held segment is still readable evidence.
    const { rows: conflicts } = await ownerPool().query<{ status: string; origin: string }>(
      `SELECT iq.status, pp.origin
         FROM review_queue_item iq
         JOIN punch_pair pp ON pp.held_by_item_id = iq.id
        WHERE iq.id = $1`,
      [conflict.id],
    )
    expect(conflicts, 'the held device segment names its open conflict').toEqual([
      { status: 'open', origin: 'device' },
    ])
  })

  it('two fully timed rows that only TOUCH at an endpoint run time_overlap and open NO item', async () => {
    // The interval check DID run (both rows carry instants), but 14:00 is both the first
    // row's out and the second's in: a shared boundary is not positive-duration overlap.
    // An always-true detector fails this negative control.
    const { personId } = await seedPersonDayWorld([
      { seconds: 8 * HOUR, inAt: `${DAY}T06:00:00+03:00`, outAt: `${DAY}T14:00:00+03:00` },
      { seconds: 8 * HOUR, inAt: `${DAY}T14:00:00+03:00`, outAt: `${DAY}T22:00:00+03:00` },
    ])
    const row = await classify(personId)
    expect(row.concurrency_check_kind, 'both rows have times ⇒ the interval check ran').toBe(
      'time_overlap',
    )

    const { rows: items } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'cross_contract_overlap'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2`,
      [personId, DAY],
    )
    expect(items[0]?.n, 'touching endpoints are not an overlap').toBe('0')
  })

  it('opens the missing over_16h item, exactly once, with reader-compatible evidence', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 9 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    const items = await queueItemKindFor(personId)
    const over16 = items.find((item) => item.kind === 'over_16h_person_day')
    expect(over16, 'the missing alert is opened by the pass').toBeDefined()
    expect(over16?.n, 'one open item, never a duplicate').toBe('1')
    expect(over16?.status).toBe('open')

    // T08 is authoritative on `day_classification.actual_seconds`, but the phase-3
    // person-month reader (`grid/person-month.service.ts:323-327,383-396`) consumes PD-199's
    // legacy evidence shape verbatim: assert every key and value it maps, not just the kind.
    const { rows: evidenceRows } = await ownerPool().query<{ evidence: Record<string, unknown> }>(
      `SELECT evidence FROM review_queue_item
        WHERE kind = 'over_16h_person_day'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2
          AND status <> 'resolved'`,
      [personId, DAY],
    )
    const evidence = evidenceRows[0]?.evidence
    expect(evidence?.total_payable_seconds, 'the legacy-named authoritative total').toBe(17 * HOUR)
    expect(evidence?.threshold_seconds).toBe(16 * HOUR)
    // R1 + PD-198/PD-240/PD-661 L4: a segment-backed day is never degraded to the day sum, so
    // this flag is false for every row the cut-over can produce. The day-sum path is legacy-only
    // and is dropped in WS-G; it is asserted here so a regression that reintroduces it is visible.
    expect(evidence?.degraded_to_day_sum).toBe(false)

    const contributions = (evidence?.contributions ?? []) as Array<Record<string, unknown>>
    expect(contributions).toHaveLength(2)
    expect(contributions.map((c) => Number(c.payable_seconds)).toSorted((a, b) => a - b)).toEqual([
      8 * HOUR,
      9 * HOUR,
    ])
    for (const contribution of contributions) {
      expect(typeof contribution.attendance_record_id).toBe('string')
      expect(typeof contribution.employment_contract_id).toBe('string')
      expect(typeof contribution.site_id).toBe('string')
      expect((contribution.site_id as string).length).toBeGreaterThan(0)
      expect(typeof contribution.payable_seconds).toBe('number')
      // R1: the evidence names the SEGMENT. Post-cut-over an attended day always has one, so
      // these are the clocks themselves rather than the nulls the hours-only world produced.
      expect(typeof contribution.in_at).toBe('string')
      expect(typeof contribution.out_at).toBe('string')
      expect(contribution.times_unknown).toBe(false)
    }
  })

  it('re-classifying an unchanged >16 h day keeps exactly ONE open over_16h item (idempotent)', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 9 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    await classify(personId)
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item
        WHERE kind = 'over_16h_person_day'
          AND subject_ref->>'person_id' = $1
          AND subject_ref->>'entry_date' = $2
          AND status <> 'resolved'`,
      [personId, DAY],
    )
    expect(rows[0]?.n, 'the second pass does not raise a duplicate alert').toBe('1')
  })

  it('closes a stale over_16h item when the total drops back to 16 h or below', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    const stale = await seedReviewQueueItemFixture({
      kind: 'over_16h_person_day',
      subjectRef: { person_id: personId, entry_date: DAY },
      status: 'open',
    })
    await classify(personId)
    // A close must satisfy 0302's `review_queue_item_resolved_is_complete`, not merely set
    // `status` — the CHECK names resolution_kind, resolved_by and resolved_at together.
    const { rows } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      resolved_by: string | null
      resolved_at: Date | null
    }>(
      `SELECT status, resolution_kind, resolved_by, resolved_at
         FROM review_queue_item WHERE id = $1`,
      [stale.id],
    )
    expect(rows[0]?.status, 'the stale phase-3 alert is closed by the authoritative pass').toBe(
      'resolved',
    )
    expect(rows[0]?.resolution_kind, 'resolved_is_complete needs a resolution kind').toBe(
      'acknowledged',
    )
    expect(rows[0]?.resolved_by, 'and the acting writer').toBe(CTX.actorId)
    expect(rows[0]?.resolved_at, 'and a resolution instant').not.toBeNull()
  })

  it('re-classifying supersedes the prior current row, leaving exactly one CURRENT (PD-347)', async () => {
    const { personId } = await seedPersonDayWorld([{ seconds: 8 * HOUR }, { seconds: 8 * HOUR }])
    await classify(personId)
    // T08's totals come from the CURRENT day_classification rows, so CHANGE THE DAY ROW —
    // moving only the attendance_record would leave the classification input untouched.
    await ownerPool().query(
      `UPDATE day_classification
          SET basic_seconds = basic_seconds + 3600, actual_seconds = actual_seconds + 3600
        WHERE person_id = $1`,
      [personId],
    )
    await classify(personId)

    const { rows } = await ownerPool().query<{ current: string; superseded: string }>(
      `SELECT
         count(*) FILTER (WHERE superseded_at IS NULL)::text AS current,
         count(*) FILTER (WHERE superseded_at IS NOT NULL)::text AS superseded
       FROM person_day_classification WHERE person_id = $1 AND entry_date = $2::date`,
      [personId, DAY],
    )
    expect(rows[0]?.current).toBe('1')
    expect(rows[0]?.superseded).toBe('1')
  })
})
