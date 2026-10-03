import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
  hoursBetween,
  postDeviceImport,
  postManualSegments,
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
import { suggestedSeconds } from '../../../src/operations/rostering/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/double-count.spec.ts` — PD-673 §3 «Existing defect», the §15 arrival matrix
 * and WS-C's write rules.
 *
 * ## The defect under test
 * `upsertAttributedRecord` recomputes the day as a blind Σ over every non-superseded pair
 * on the key — `record-upsert.ts:83-89`:
 *
 * ```sql
 * SELECT COALESCE(SUM(duration_seconds), 0) FROM punch_pair
 *  WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date
 *    AND duration_seconds IS NOT NULL AND superseded_by_pair_id IS NULL
 * ```
 *
 * A supervisor-typed segment IS a `punch_pair` (PD-140's from-to path synthesises one), so a
 * device pair arriving on a day that already carries a typed segment is ADDED to it. PD-673 R3
 * replaces that Σ with «Σ **effective** segments — attributed, not superseded, **not held**»
 * (§10's `held_by_item_id`), and the device pair that collides with an approved segment is
 * stored HELD plus a critical `segment_conflict` item (§15.2, R7), never auto-superseding.
 *
 * So the target for (a) and (b) is: **the record's `device_seconds` stays the typed value**,
 * because the device pair is held rather than summed. Today it becomes the sum of the two.
 *
 * ## Why these are `it.fails` and not guards
 * (c) is the one witness expected to be GREEN today and it is kept as a plain `it`: a
 * non-overlapping device pair on a day with a typed segment is the §15.2 row «same / device,
 * **not overlapping** → effective, the day becomes mixed-origin», which needs no new code. If
 * (c) ever goes red, the matrix has been over-applied and a legitimate mixed-origin day has
 * been refused — that is the regression this guard is for.
 *
 * ## The typed side is the real endpoint
 * `POST /api/attendance/manual` is registered (`attendance-grid.module.ts:31`), so a 404 here
 * means the route moved, not that the witness is red. `manual-from-to.spec.ts`'s
 * `assertSanity(response, [404, 201])` belongs to the 404 era and is deliberately NOT copied.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)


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

describe('PD-673 · double count — a device pair on a day that already carries an approved segment', () => {
  let app: TestApp
  let reasonCodeId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    // `rule_set`/`rule`/`rule_template` are truncated per test (PD-147), so the rule layer
    // belongs in `beforeEach`, never `beforeAll`. It is also what gives `queue_sla` a
    // `blocks_close` value for a queue item this file reads.
    await seedAttendanceRuleLayer()
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSAWIT' })
  })

  it('PD-673 WS-C: a device pair overlapping a supervisor-typed segment is held, so device_seconds stays the typed value', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // 1. The supervisor types 08:00 → 12:00 on the contract-day.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    const typedSeconds = hoursBetween('08:00', '12:00')
    const afterTyping = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      afterTyping?.device_seconds,
      'a lone typed segment IS its own day total today (Σ over one pair) — if this is not ' +
        'the typed value the fixture is wrong, not the witness',
    ).toBe(typedSeconds)

    // 2. A device file arrives carrying an OVERLAPPING 09:00 → 13:00 for the same person-day.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const afterImport = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)

    // PD-673 R3/R7: the device pair is HELD (§10 `held_by_item_id`), so the record's seconds
    // are unchanged. Today the Σ at record-upsert.ts:83-89 adds the device pair on top.
    expect(
      afterImport?.device_seconds,
      'PD-673 R3 — the overlapping device segment is held, not summed: the record keeps the ' +
        'typed value. Today `upsertAttributedRecord` sums every non-superseded pair, so this ' +
        'is the typed 08:00–12:00 PLUS the device 09:00–13:00 (the §3 double count)',
    ).toBe(typedSeconds)

    // The same rule on payable: pay follows the approved segment only.
    expect(
      afterImport?.payable_seconds,
      'PD-673 R3 — payable is derived from the EFFECTIVE segments, so a held device pair ' +
        'must not reach it either',
    ).toBe(typedSeconds)

    // And the visible origin must not be mislabelled: §3 «On conflict the upsert keeps
    // يدوي/مقترح» is exactly what PD-673 leaves in place — the typed origin SURVIVES.
    expect(
      afterImport?.source_flag,
      'PD-673 §10 — source_flag is derived from the effective segments; a held device pair ' +
        'does not make the day آلي',
    ).toBe('يدوي')
  })

  it('PD-673 WS-C: the same after an ACCEPTED suggestion — the §15 row whose origin is roster_suggestion_accepted', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // Accepting a suggestion is a TOTALS write, not a from-to one: `manualEntry` re-walks the
    // roster and only keeps `مقترح` when BOTH `seconds` and `suggested_seconds` equal what the
    // server would suggest right now (`manual-entry.service.ts:551-558`). A from-to with
    // `accepted_suggestion: true` is a stale reference by construction and lands `يدوي` — the
    // fixture error this file's first draft hit.
    //
    // So the number sent is read back from the server's own re-walk
    // (`suggestedSeconds` → `rostering_suggested_seconds()`) rather than assumed. The cover is
    // 12 h, but a witness that hard-codes 43200 would be asserting against a constant the
    // server is free to change, and a hard-coded wrong one is a fixture error that would
    // land this test on D2 with `يدوي` — the exact failure the previous draft produced.
    const acceptedSeconds = await suggestedSeconds(world.contractId, ENTRY_DATE)
    expect(
      acceptedSeconds,
      'the rostered day must carry a suggestion, or the accepted arm cannot be exercised',
    ).toBe(12 * HOUR)

    const accepted = await postManualSegments({
      world,
      agent,
      entryDate: ENTRY_DATE,
      segments: await freshSuggestion(world, ENTRY_DATE),
      reasonCodeId,
      acceptedSuggestion: true,
    })
    expect(
      accepted.status,
      `the accepted suggestion must be written first — got ${accepted.status} (${accepted.text})`,
    ).toBe(201)

    const afterAccept = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(afterAccept?.source_flag, 'FR-ATT-11 / D2 — an accepted suggestion reads مقترح').toBe('مقترح')

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '10:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '14:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const afterImport = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      afterImport?.device_seconds,
      'PD-673 R7 / §15.2 — a device segment overlapping an accepted suggestion is stored ' +
        'HELD and opens a critical segment_conflict; the record keeps the accepted value. ' +
        'Today the late device pair SUPERSEDES the accepted pair, so the record reads only ' +
        'the device 10:00–14:00 and the accepted 12 h is lost',
    ).toBe(acceptedSeconds)
    expect(
      afterImport?.payable_seconds,
      'PD-673 R3 — the held device pair must not reach payable',
    ).toBe(acceptedSeconds)
    expect(
      afterImport?.source_flag,
      'D2 — the accepted-suggestion origin stays visible; a late device file never relabels it',
    ).toBe('مقترح')
  })

  it('PD-673 guard: a device pair NOT overlapping a typed segment sums both — the §15.2 mixed-origin row needs no new code', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // 08:00 → 10:00 typed, then 14:00 → 16:00 on the device: no overlap, so R7's non-overlap
    // law is satisfied and BOTH are effective.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '10:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '14:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '16:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const typedSeconds = hoursBetween('08:00', '10:00')
    const deviceSeconds = hoursBetween('14:00', '16:00')
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)

    // This is the ONE cell of the §15.2 matrix that is TRUE today and must stay true: two
    // non-overlapping pairs on one key sum, because the Σ is over all of them.
    expect(
      record?.device_seconds,
      '§15.2 «device, NOT overlapping → effective, the day becomes mixed-origin. Rare and ' +
        'legitimate» — a typed morning plus a device afternoon is BOTH counted',
    ).toBe(typedSeconds + deviceSeconds)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(segments, 'both segments are effective on the day').toHaveLength(2)
    // Mixed origin is a legitimate state that T-4/T-9 show (PD-673 §15.2), not a conflict —
    // so NO segment_conflict may exist. Today there is no such kind at all; the assertion
    // holds either way and guards against an over-broad hold once WS-C lands.
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    expect(
      items.map((item) => item.kind),
      'a non-overlapping device pair raises nothing — no conflict for a legitimate mixed-origin day',
    ).not.toContain('segment_conflict')
  })
})
