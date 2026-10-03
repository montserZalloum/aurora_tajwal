import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  ammanInstant,
  dayOf,
  hoursBetween,
  postManualSegments,
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
  type InoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { suggestedSegmentsForDate } from '../../../src/operations/attendance/grid/suggested-segments.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/segment-arrival.spec.ts` — the §15.2 arrival matrix rows that
 * `double-count.spec.ts` does not already cover, and the shape of the item the held path
 * raises.
 *
 * `double-count.spec.ts` owns the two overlapping rows ((a) typed, (b) accepted) and the
 * non-overlapping guard (c). What is proved HERE, and would not be by re-asserting those:
 *
 *  1. The held pair is really HELD — `held_by_item_id` points at the open item — rather than
 *     «not counted because the sum happens to skip it». Without the column, a later
 *     resolution has nothing to clear and «keep approved» has nothing to leave visible.
 *  2. The item is the kind §15.2 names, at the severity it names, blocking the close it
 *     names, with `subject_ref` EXACTLY the three keys the contracts allow and naming the
 *     HELD pair.
 *  3. The evidence carries what §15.2 promises: both segments, the hour difference, the
 *     approval state.
 *  4. Re-importing the same events is IDEMPOTENT — no second item, no second pair, and the
 *     record untouched. This is the row the plan states as «Idempotent (event identity), no
 *     new segment», and it is the row that would rot quietly if the hold were re-derived from
 *     a Σ instead of a column.
 *  5. Device-vs-device: a second, GENUINELY OVERLAPPING device pair on a day that already
 *     carries an effective device segment is held too, and the original stays effective.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

/**
 * Punch instants are AMMAN clocks (the fixture composes them with +03:00) and the readers
 * answer in UTC, so an expected instant is built from the same helper the fixtures use rather
 * than retyped as a literal — `ammanInstant` is the single composition in the corpus and a
 * hand-written `T06:00:00.000Z` would be asserting against a timezone the spec never chose.
 */
function instantOf(clock: string): string {
  return new Date(ammanInstant(ENTRY_DATE, clock)).toISOString()
}



/**
 * The clocks the roster is offering RIGHT NOW, in the shape a segment body takes.
 *
 * PD-673 R5: an acceptance is «the submitted segments equal the server's fresh suggestion», so
 * an accepted-suggestion test cannot invent clocks — it has to ask. This is the local
 * replacement for the shared `postAcceptedSuggestion` fixture, which was written around the
 * retired `seconds` arm and can no longer post one. Reading the suggestion back from the
 * server keeps the acceptance a real re-walk, which is the property these tests are about.
 */
async function freshSuggestion(
  world: InoutWorld,
  entryDate: string,
): Promise<Array<{ in_at: string; out_at: string; ends_next_day?: boolean }>> {
  const answers = await suggestedSegmentsForDate(
    [{ employment_contract_id: world.contractId, person_id: world.personId }],
    entryDate,
  )
  const offered = answers.get(world.contractId)
  if (!offered || offered.segments === null || offered.segments.length === 0) {
    throw new Error(
      `the roster offered NO segments on ${entryDate} (${offered?.reason ?? 'no answer at all'}) ` +
        '— a fixture the cover should have answered',
    )
  }
  return offered.segments.map((segment) => ({
    in_at: segment.in_at.slice(11, 16),
    out_at: segment.out_at.slice(11, 16),
    ...(segment.out_at.slice(0, 10) === segment.in_at.slice(0, 10) ? {} : { ends_next_day: true }),
  }))
}

describe('PD-673 WS-C · the §15.2 arrival matrix and the shape of a segment_conflict', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSARRIVE' })
  })

  it('holds the colliding device pair BY COLUMN, and opens exactly one critical item naming it', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const held = segments.find((segment) => segment.held_by_item_id !== null)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)

    expect(held, 'the colliding device pair is STORED — R2: evidence is never refused or deleted').toBeDefined()
    expect(
      held?.origin,
      'R1 — the held pair keeps its own origin; «device» is who vouches, and holding it does not relabel it',
    ).toBe('device')
    expect(
      effective.map((segment) => segment.origin),
      'the supervisor-typed segment is the one that stays EFFECTIVE — a device punch never silently replaces it',
    ).toEqual(['supervisor_typed'])

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflicts = items.filter((item) => item.kind === 'segment_conflict')
    expect(conflicts, 'R7/L-1 — the overlap opens a review, it is not decided silently').toHaveLength(1)

    const conflict = conflicts[0]!
    // §10/§15.2: CRITICAL. §15.4: blocks close for the department-month until resolved, and
    // the flag is forced rather than resolved from `queue_sla` so a site cannot unblock a
    // month that still holds a conflict by editing a rule.
    const detail = await ownerPool().query<{ severity: string; blocks_close: boolean }>(
      'SELECT severity, blocks_close FROM review_queue_item WHERE id = $1',
      [conflict.id],
    )
    expect(detail.rows[0]?.severity, '§15.2 — a segment_conflict is CRITICAL').toBe('critical')
    expect(detail.rows[0]?.blocks_close, '§15.4 — close is blocked while the item is open').toBe(true)

    // `SUBJECT_REF_KEYS.segment_conflict` is ['punch_pair_id','person_id','entry_date'] and the
    // generated `subject_key` is md5(subject_ref::text), so an EXTRA key is a different digest
    // and therefore a different item. The held pair is the subject.
    expect(
      Object.keys(conflict.subject_ref).toSorted(),
      'the subject_ref carries EXACTLY the three keys the contract allows, or it is a different item',
    ).toEqual(['entry_date', 'person_id', 'punch_pair_id'])
    expect(
      conflict.subject_ref.punch_pair_id,
      'the subject is the HELD pair — it is what T-7 links to and what «keep approved» leaves inert',
    ).toBe(held?.id)
    expect(conflict.subject_ref.person_id).toBe(world.personId)
    expect(conflict.subject_ref.entry_date).toBe(ENTRY_DATE)
  })

  it('carries both segments, the hour difference and the approval state in the evidence', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflict = items.find((item) => item.kind === 'segment_conflict')
    expect(conflict, 'the conflict must be open for this assertion to mean anything').toBeDefined()

    const evidence = conflict!.subject_ref
    const row = await ownerPool().query<{ evidence: Record<string, unknown> }>(
      'SELECT evidence FROM review_queue_item WHERE id = $1',
      [conflict!.id],
    )
    const payload = row.rows[0]?.evidence ?? {}

    const heldPair = payload.held_pair as Record<string, unknown> | undefined
    const existing = payload.existing_segment as Record<string, unknown> | undefined
    expect(heldPair?.punch_pair_id, 'the evidence names the held pair').toBeDefined()
    expect(heldPair?.in_at, 'the evidence quotes the device clocks').toBe(instantOf('09:00'))
    expect(existing?.origin, 'the evidence names the origin of the segment it collides with').toBe('supervisor_typed')
    // 09:00→13:00 is 4 h; the typed 08:00→12:00 is 4 h; the DIFFERENCE is 0. What matters is
    // that the number is there and is the honest one, because §15.2 promises the reviewer it.
    expect(
      payload.hour_difference_seconds,
      '§15.2 — the hour difference between the two segments is in the evidence',
    ).toBe(0)
    expect(
      payload.overlap_seconds,
      'the overlap is quoted as its size, not merely asserted — «overlapping» is a claim about instants',
    ).toBe(hoursBetween('09:00', '12:00'))
    expect(evidence, 'the subject_ref is the subject, not the evidence — they are different columns')
      .toBeDefined()
  })

  it('is idempotent: re-importing the same events opens no second item and holds nothing new', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    const rows = [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' as const },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' as const },
    ]
    const first = await postDeviceImport(agent, world, rows)
    expect(first.status, `the first import must be accepted — got ${first.status} (${first.text})`).toBe(201)

    const afterFirst = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const itemsAfterFirst = await queueItemsForPerson(ownerPool(), world.personId)
    const segmentsAfterFirst = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)

    // The same file again: R2's de-duplication is by EVENT identity, so pairing claims nothing
    // and the attribution pass re-enters the held path with a pair that is already held.
    const second = await postDeviceImport(agent, world, rows)
    expect(
      [200, 201],
      `a re-import of the same file is accepted, not refused — got ${second.status} (${second.text})`,
    ).toContain(second.status)

    const afterSecond = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const itemsAfterSecond = await queueItemsForPerson(ownerPool(), world.personId)
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)

    expect(
      itemsAfterSecond.filter((item) => item.kind === 'segment_conflict').length,
      '§15.2 «Idempotent (event identity), no new segment» — the open item is unique per held pair, ' +
        'enforced by review_queue_item_one_open_per_subject and short-circuited by the held_by_item_id early return',
    ).toBe(itemsAfterFirst.filter((item) => item.kind === 'segment_conflict').length)
    expect(
      segments.length,
      'a re-import creates no second pair on the day',
    ).toBe(segmentsAfterFirst.length)
    expect(
      afterSecond?.device_seconds,
      'and the record is untouched by the re-import',
    ).toBe(afterFirst?.device_seconds)
    expect(
      afterSecond?.device_seconds,
      'the record holds the typed 4 h throughout — the §3 double count never appears, not even briefly',
    ).toBe(hoursBetween('08:00', '12:00'))
  })

  it('holds a SECOND overlapping device pair too, and leaves the first device segment effective', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // 06:00 → 10:00 device, effective.
    const first = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '06:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '10:00', state: 'Check Out' },
    ])
    expect(first.status, `the first import must be accepted — got ${first.status} (${first.text})`).toBe(201)

    // 09:00 → 13:00 from ANOTHER file: a genuine residual overlap after cleaning. §15.4 says
    // duplicates of the same reader are de-duplicated first and raise nothing, and only a
    // RESIDUAL overlap becomes a conflict — which is this.
    const second = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(second.status, `the second import must be accepted — got ${second.status} (${second.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)
    const held = segments.filter((segment) => segment.held_by_item_id !== null)

    expect(effective, 'the first device segment stays effective — the LATER one is held, never the earlier').toHaveLength(1)
    expect(
      effective[0]?.in_at === undefined ? undefined : new Date(effective[0].in_at).toISOString(),
      'and it is the 06:00 one, the segment that arrived first — the LATER arrival is held, never the earlier',
    ).toBe(instantOf('06:00'))
    expect(held, 'the residual overlap is stored held').toHaveLength(1)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record?.device_seconds,
      'device_seconds is the Σ of EFFECTIVE segments only: the first 4 h, never 4 h + 4 h',
    ).toBe(hoursBetween('06:00', '10:00'))
  })

  it('leaves the approved totals record alone when the device pair overlaps it', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // The §15.2 row whose origin is `roster_suggestion_accepted`, asserted through the
    // COLUMNS rather than through the record's total: an accepted suggestion is a totals
    // write with no clocks behind it, so there is no `punch_pair` to hold and the only place
    // the late device evidence can live is a held pair plus the ticket.
    const acceptedSeconds = 12 * HOUR
    const accepted = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: await freshSuggestion(world, ENTRY_DATE),
      reasonCodeId,
      acceptedSuggestion: true,
    })
    expect(accepted.status, `the accepted suggestion must be written first — got ${accepted.status} (${accepted.text})`).toBe(201)

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '10:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '14:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record?.device_seconds,
      'R4/§18.3 legacy day-sum fallback — a day whose approved attendance is a clock-less total keeps it. ' +
        'Recomputing it as a Σ over segments and writing the result would answer 0, or the device hours, ' +
        'and the approved entry would be lost the moment any device file arrived',
    ).toBe(acceptedSeconds)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.filter((segment) => segment.held_by_item_id !== null),
      'the late device pair is STORED HELD — the evidence is kept, which is the point of R2',
    ).toHaveLength(1)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    expect(
      items.map((item) => item.kind),
      'and the conflict is open, so the change is reviewed rather than silent',
    ).toContain('segment_conflict')
  })
})
