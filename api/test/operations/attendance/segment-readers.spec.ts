import { describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createGridService } from '../../../src/operations/attendance/index.js'
import {
  loadEffectiveSegments,
  loadOpenEvidence,
  loadSupersededSegments,
  segmentKey,
} from '../../../src/operations/attendance/segments/effective-segments.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf } from '../../fixtures/p2/index.js'
import { seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'

/**
 * EFFECTIVE SEGMENTS, READ OFF REAL ROWS (PD-673 R1, R2, R6).
 *
 * ## What this file guards, and what it deliberately does not
 *
 * `segment-origin.spec.ts` owns the LABELS (a pure function of `pairing_method` and
 * `source_flag`) and `suggested-segments.spec.ts` owns the SUGGESTION policy. Neither can
 * prove that the reader selects the right ROWS, which is what can silently go wrong: an
 * attribute missing, a `superseded_by_pair_id` filter dropped, a `LEFT JOIN` to
 * `attendance_record` that multiplies one segment into two, or a day key that does not match
 * the one the cell builder assembles. All four are invisible in a type and visible only in a
 * database, so the rows here are written by the same `seedPunchPairFixture` the rest of the
 * suite uses and read back through the same three functions the readers call.
 *
 * THE ATTRIBUTION PREDICATE IS TESTED, NOT ASSUMED. 627 pairs in the dev corpus are
 * unattributed — pairing has no contract yet — and a reader that omitted the attribution
 * predicate would show another man's afternoon on a grid row. The fixture writes one, and
 * asserts it is on no cell anywhere.
 *
 * ## `out_at IS NOT NULL` IS NOT A READER FILTER ANY MORE, AND THAT IS THE POINT
 *
 * `effectiveSegmentPredicateForDay` still carries the clause — WS-B made it always true and
 * did NOT delete the line, because the same shape is how a held or an unattributed row must
 * stay out — but `punch_pair.out_at` is NOT NULL now, so a case that planted an open pair to
 * exercise the clause would be asserting a predicate the schema has made unreachable. What is
 * left to prove is the RULING, and it is stronger stated as one: the half interval is REFUSED,
 * so a lone IN leaves the day with no segment rather than a `null.toISOString()` in
 * `groupSegments`. An IN with no OUT is evidence waiting for a supervisor — the open
 * `unpaired_punch` item `loadOpenEvidence` reports below — and never a segment.
 */

const DAY = dateOf(JULY, 6)
const NEXT_DAY = dateOf(JULY, 7)

/** The house `ScopeContext` for an owner reading one legal entity — `day-facts.spec.ts:74`. */
async function scopeFor(): Promise<ScopeContext> {
  const org = await seedOrgFixture()
  return {
    principal: {
      userAccountId: 'segment-readers',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId: org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dateOf(JULY, 31),
  }
}

describe('loadEffectiveSegments — the effective predicate (R3)', () => {
  it('reads attributed, non-superseded segments, in the order a reader renders them', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 1,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })

    // A SPLIT DAY: two complete segments on the same contract-day. §16 makes this ordinary,
    // not exceptional, and it is the case the legacy `first_in_at`/`last_out_at` pair
    // cannot express — 08:00–12:00 · 14:00–18:00 reads as a ten-hour day with no gap.
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '08:00'),
      outAt: ammanInstant(DAY, '12:00'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '14:00'),
      outAt: ammanInstant(DAY, '18:00'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })
    // A NIGHT segment that STARTS on DAY and ends the next morning. BR-5: `entry_date` is
    // the day the shift STARTED, so the pair belongs to DAY and the reader must fold it
    // there — while `crosses_midnight` says the second clock is on the 7th. The two fields
    // are about different things and a reader that derived one from the other gets one of
    // them wrong: grouping by the out-clock would put a 22:00 shift on two days' totals.
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '22:00'),
      outAt: ammanInstant(NEXT_DAY, '06:00'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })
    // An UNATTRIBUTED pair on the same dates and person — evidence, not attendance.
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '07:00'),
      outAt: ammanInstant(DAY, '09:00'),
      entryDate: DAY,
      personId: contract.personId,
      pairingMethod: 'state_machine',
    })

    const segments = await loadEffectiveSegments(ctx, [contract.id], DAY, NEXT_DAY)

    const onDay = segments.get(segmentKey(contract.id, DAY)) ?? []
    // Ordered by `in_at`: a renderer that reversed these would draw the afternoon first.
    // `in_at` crosses the wire as an INSTANT in UTC (`toISOString()`), not as an Amman wall
    // clock — the segment type says ISO instant and the grid's other instants agree. The
    // Amman wall clock is recoverable from it; a client must not re-derive one from a clock.
    expect(onDay.slice(0, 2).map((s) => s.in_at)).toEqual([
      new Date(ammanInstant(DAY, '08:00')).toISOString(),
      new Date(ammanInstant(DAY, '14:00')).toISOString(),
    ])
    expect(onDay.every((s) => s.origin === 'device')).toBe(true)
    // Only the two daytime segments are same-day; the night shift below is not.
    expect(onDay.slice(0, 2).every((s) => s.crosses_midnight === false)).toBe(true)
    // The 07:00 unattributed pair is on NO cell: it is not in `onDay` at all.
    expect(onDay.some((s) => s.in_at === new Date(ammanInstant(DAY, '07:00')).toISOString())).toBe(false)

    // THREE segments on DAY now: the split pair and the night shift. The night shift is
    // flagged from its composed instants via `toBusinessDate` rather than from `in > out` —
    // the 24 h spelling (equal clocks) would otherwise read as not crossing.
    expect(onDay).toHaveLength(3)
    expect(onDay[2]?.crosses_midnight).toBe(true)
    // The 7th carries nothing of its own: BR-5 means a shift that started on the 6th is the
    // 6th's, and a reader that grouped by the out-clock would report the 7th as worked.
    expect(segments.get(segmentKey(contract.id, NEXT_DAY))).toBeUndefined()

  })

  it('an IN with no OUT is not representable, so it is not a segment — R1 is a COMPLETE IN→OUT pair', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 6,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    // PD-673 R1 / WS-B: `punch_pair.out_at` is NOT NULL, and `duration_seconds` is tied to it
    // by `punch_pair_duration_is_exact` (0300:343), so a half interval cannot be stored at all.
    // The refusal IS the assertion: what `effectiveSegmentPredicateForDay`'s `out_at IS NOT NULL`
    // used to filter out is now refused before a reader ever sees it, and a day whose only
    // evidence is a lone IN therefore has NO segment rather than a `null.toISOString()` in
    // `groupSegments` taking a whole grid down over one incomplete day.
    await expect(
      seedPunchPairFixture({
        inAt: ammanInstant(DAY, '06:00'),
        outAt: null,
        entryDate: DAY,
        personId: contract.personId,
        employmentContractId: contract.id,
        // `state_machine`, not `manual_completion`: the latter is CHECKed to carry exactly one
        // event (`punch_pair_manual_completion_has_one_event`), and this fixture builds the row
        // from instants alone. What is under test is the SHAPE — an IN with no OUT — not the
        // method that produced it.
        pairingMethod: 'state_machine',
      }),
    ).rejects.toThrow(/out_at/)
    const segments = await loadEffectiveSegments(ctx, [contract.id], DAY, DAY)
    expect(segments.get(segmentKey(contract.id, DAY))).toBeUndefined()
  })

  it('a day with no segments maps to an empty list, never to a missing key', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 2,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const segments = await loadEffectiveSegments(ctx, [contract.id], DAY, DAY)
    // `GridCell.segments` is `[]` on a blank day and the cell builder relies on `?? []`;
    // a missing key and an empty list are the same to a reader, and that is intentional.
    expect(segments.get(segmentKey(contract.id, DAY))).toBeUndefined()
    expect(segments.size).toBe(0)
  })
})

describe('loadSupersededSegments — the evidence, on demand (R2)', () => {
  it('excludes a superseded pair from the effective read and returns it on the evidence read', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 3,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })

    // The machine's FIRST pairing, later re-paired by a human (T-6). R2: a correction of
    // what happened supersedes a segment, and the superseded segment stays readable as
    // evidence FOREVER — not for a retention window, not until the next month.
    const first = await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '07:50'),
      outAt: ammanInstant(DAY, '16:10'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })
    // ONE TRANSACTION, because the exclusion constraint is DEFERRABLE INITIALLY DEFERRED and
    // therefore asks at COMMIT: at the moment the replacement lands, `first` is still
    // effective and the two overlap. The real writer (offline-capture.ts:629-658) inserts and
    // supersedes for exactly this reason, and this fixture's `tx` option is how a spec can
    // reproduce that ordering rather than seed a state the database now — correctly — refuses.
    const corrected = await inTransaction(async (tx) => {
      const pair = await seedPunchPairFixture({
        inAt: ammanInstant(DAY, '08:00'),
        outAt: ammanInstant(DAY, '16:00'),
        entryDate: DAY,
        personId: contract.personId,
        employmentContractId: contract.id,
        pairingMethod: 'state_machine',
        tx,
      })
      await tx.query('UPDATE punch_pair SET superseded_by_pair_id = $1 WHERE id = $2', [
        pair.id,
        first.id,
      ])
      return pair
    })

    const effective = await loadEffectiveSegments(ctx, [contract.id], DAY, DAY)
    const onDay = effective.get(segmentKey(contract.id, DAY)) ?? []
    // Exactly ONE segment, and it is the correction. A cell listing both would show a
    // supervisor two shifts beside one set of hours, and the hours would be one of them.
    expect(onDay).toHaveLength(1)
    expect(onDay[0]?.pair_id).toBe(corrected.id)
    expect(onDay[0]?.in_at).toBe(new Date(ammanInstant(DAY, '08:00')).toISOString())
    // The machine's own pairing, so the origin is `device` — the correction here is only a
    // supersession, not a re-pairing. (`device_repaired` needs a `manual_pair` with BOTH
    // events or a `manual_completion` with one, which `seedPunchPairFixture` will not build
    // from instants alone; that origin is pinned by `segment-origin.spec.ts` instead.)
    expect(onDay[0]?.origin).toBe('device')

    const superseded = await loadSupersededSegments(ctx, [contract.id], DAY, DAY)
    const evidence = superseded.get(segmentKey(contract.id, DAY)) ?? []
    expect(evidence).toHaveLength(1)
    expect(evidence[0]?.pair_id).toBe(first.id)
    expect(evidence[0]?.in_at).toBe(new Date(ammanInstant(DAY, '07:50')).toISOString())
    expect(evidence[0]?.origin).toBe('device')

  })
})

describe('loadOpenEvidence — a person-day with an unpaired punch (R6)', () => {
  it('flags the person-day from the queue item, joining the punch it names', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 4,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })

    // A lone IN. There is no `punch_pair` at all, so nothing in the segments read can see
    // this day — which is exactly why the flag is a SEPARATE field rather than something
    // derived from `segments.length`.
    // The punch names a device, and `punch_event_device_serial_fk` binds it — so the
    // device row exists before the punch rather than after. The serial is this spec's own,
    // so nothing else in the suite can collide on it.
    await ownerPool().query(
      `INSERT INTO device (id, serial, name, site_id) VALUES ($1::text, 'WS-OPEN-EV', 'Station — open evidence', $2::text)
       ON CONFLICT (serial) DO NOTHING`,
      [ulid(), org.siteId],
    )
    const batchId = ulid()
    await ownerPool().query(
      // `biotime_export` is a PULL, so `import_batch_file_has_checksum` does not apply — a file
    // upload would need `source_file_name` + `source_file_checksum` (0300:96-99).
      `INSERT INTO import_batch (id, source_kind) VALUES ($1::text, 'biotime_pull') ON CONFLICT DO NOTHING`,
      [batchId],
    )
    const eventId = ulid()
    await ownerPool().query(
      // `punch_state` is the direction ('check_in'/'check_out', `0300:155`) and `raw_badge`
      // is NOT NULL (`0300:153`) — both are the ingestion table's own vocabulary, not a
      // naming this spec gets to choose.
      `INSERT INTO punch_event
         (id, import_batch_id, device_serial, raw_badge, person_id, punch_state, punched_at,
          entry_date_provisional)
       VALUES ($1::text, $2::text, 'WS-OPEN-EV', 'BADGE-1', $3::text, 'check_in', $4::timestamptz, $5::date)`,
      [eventId, batchId, contract.personId, ammanInstant(DAY, '06:00'), DAY],
    )
    await ownerPool().query(
      `INSERT INTO review_queue_item (id, kind, subject_ref, status)
       VALUES ($1::text, 'unpaired_punch', jsonb_build_object('punch_event_id', $2::text), 'open')`,
      [ulid(), eventId],
    )

    const open = await loadOpenEvidence(ctx, [contract.personId], DAY, NEXT_DAY)
    expect(open.has(`${contract.personId}|${DAY}`)).toBe(true)
    // And the adjacent day is NOT flagged: the predicate is the punch's own provisional
    // entry date, so a lone IN on the 6th does not make the 7th look unpaired.
    expect(open.has(`${contract.personId}|${NEXT_DAY}`)).toBe(false)

  })
})

describe('the grid cell carries all three (the T-1 read)', () => {
  it('renders segments, segment_count and has_open_evidence on the cells it built', async () => {
    const ctx = await scopeFor()
    const org = await seedOrgFixture()
    const contract = await seedContractFixture({
      n: 5,
      orgN: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '08:00'),
      outAt: ammanInstant(DAY, '12:00'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })
    await seedPunchPairFixture({
      inAt: ammanInstant(DAY, '14:00'),
      outAt: ammanInstant(DAY, '18:00'),
      entryDate: DAY,
      personId: contract.personId,
      employmentContractId: contract.id,
      pairingMethod: 'state_machine',
    })

    const response = await createGridService().grid(ctx, {
      department: org.openDepartmentId,
      period: JULY,
      exceptions_only: false,
    })
    // `GridResponse` carries `groups`, and the CONTRACT rows are inside them — the same
    // walk `paste.service.ts` position matching reuses rather than re-deriving.
    const rows = response.groups.flatMap((group) => group.rows)
    const row = rows.find((r) => r.employment_contract_id === contract.id)
    const cell = row?.cells.find((c) => c.date === DAY)
    expect(cell).toBeDefined()
    expect(cell?.segment_count).toBe(2)
    expect(cell?.segments).toHaveLength(2)
    expect(cell?.has_open_evidence).toBe(false)
    // Additive ONLY: the fields a client already reads are unchanged on a day that now also
    // carries segments. `hours` is still null because no record was written.
    expect(cell?.hours).toBeNull()
    expect(cell?.record_id).toBeNull()

  })
})
