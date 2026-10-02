import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  HOUR,
  dayOf,
  queueItemsForPerson,
  readRecord,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/twenty-four-hour-review-queue.spec.ts` — WS-E5 (d): R-12's QUEUE ANSWER for a
 * legal 24-hour coverage day.
 *
 * ## WHAT IS ALREADY WITNESSED, AND WHAT WAS MISSING
 * `twenty-four-hour.spec.ts` proves the day can be CAPTURED: equal clocks plus `ends_next_day`
 * stores 86 400 s on one `entry_date`, and the same clocks without the flag are refused. That is the
 * write. Nobody had proved the RAISE — and the two queue items a 24 h day would trip are exactly
 * the ones §16 item 4 names:
 *
 *  · `over_20h_span` (`manual-entry.service.ts:504-523`) — the span ceiling widens to 24 h when the
 *    roster window covering the day is itself a full day, because «a person rostered to work all
 *    night has not done anything anomalous».
 *  · `over_16h_person_day` (`records/alerts.service.ts:193-197`) — EVIDENCE-ONLY, and suppressed on
 *    the same answer.
 *
 * A capture-only witness passes just as well when both items fire on every coverage day, which is
 * the failure a supervisor meets first: the queue says the shift the approver asked for is
 * implausible, forever, and the item is never auto-closed (§2.5).
 *
 * ## ONE FUNCTION ANSWERS BOTH, SO ONE FIXTURE BUILDS THE PRECONDITION
 * `segments/entry-date.ts:127` `hasFullDayWindowFor` is the §16 answer for both raisers: it asks
 * `rostering_shift_windows()` for the window covering the person/day and reports its LENGTH. A
 * 24-hour window is `06:00 → 06:00`, which `shift_type_nominal_matches_window` (`0200:122-125`)
 * already models — `window_end = window_start` means `nominal_seconds = 86400`, `crosses_midnight`
 * forced true. So the roster becomes legal by giving `pattern_day` a real 24-hour shift type on
 * that date, which is one of the two shapes §16 names, and no code path is bypassed.
 *
 * ## THE CONTROL CASE IS NOT DECORATION
 * The second `it` runs the SAME write on the DEFAULT 12 h cover and asserts both items DO fire.
 * Without it, «no item was raised» would also be satisfied by a raiser that had stopped working,
 * by a day that never reached the threshold, and by an attendance row nobody wrote — three
 * different failures with one green assertion between them.
 */

const PERIOD = '2026-07'
const ENTRY_DATE = dayOf(PERIOD, 8)

/** The 24-hour shift type `shift_type` is built to express: `window_end = window_start` ⇒ 86 400 s. */
const COVERAGE_SHIFT_ID = 'WSE5-COVERAGE-24H'

/**
 * Roster this contract-day as a 24-hour coverage shift: a real `shift_type` plus the `pattern_day`
 * row pointing at it. Both halves matter — `rostering_shift_windows()` joins
 * `pattern_day → shift_type` for the window, and `rostering_day()` reads `seconds` for the day, so a
 * window without the seconds would leave the day a zero-hour work day and fail its own CHECK.
 */
async function rosterTheDayAsCoverage24h(contractId: string, entryDate: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO shift_type
       (id, code, name_ar, window_start, window_end, crosses_midnight, nominal_seconds, created_by)
     VALUES ($1, 'SH-COVERAGE-24H', 'مناوبة ٢٤ ساعة', '06:00', '06:00', true, 86400, 'wse5-fixture')
     ON CONFLICT (id) DO NOTHING`,
    [COVERAGE_SHIFT_ID],
  )
  const { rowCount } = await ownerPool().query(
    `UPDATE pattern_day
        SET shift_type_id = $3, seconds = 86400, day_kind = 'work'
       FROM pattern_assignment assignment
      WHERE assignment.employment_contract_id = $1
        AND assignment.roster_pattern_id = pattern_day.roster_pattern_id
        AND pattern_day.date = $2::date`,
    [contractId, entryDate, COVERAGE_SHIFT_ID],
  )
  expect(
    rowCount,
    'fixture: no pattern_day row for the contract on this date — the cover does not reach it, so ' +
      'the roster could not be widened and the witness would measure nothing',
  ).toBe(1)
}

/**
 * `POST /attendance/manual` in R1's only 24-hour spelling, on the deprecated single-pair arm.
 *
 * Posted raw rather than through `postManualSegment`, for TWO reasons, and the second is the point
 * of this file: that helper has no `ends_next_day` field, and the single-pair arm is the ONLY write
 * that runs the span check at all — `manual-entry.service.ts:695` passes
 * `checkPairSpan: input.in_at !== undefined && input.out_at !== undefined`, which the segment arm is
 * structurally unable to satisfy. Witnessing `over_20h_span` through the segment arm would assert
 * nothing about it.
 */
async function postCoverageDay(
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent'],
  world: Awaited<ReturnType<typeof seedInoutWorld>>,
  reasonCodeId: string,
): Promise<{ status: number; text: string }> {
  const response = await agent.post('/api/attendance/manual').send({
    contract_id: world.contractId,
    entry_date: ENTRY_DATE,
    in_at: '06:00',
    out_at: '06:00',
    ends_next_day: true,
    reason_code_id: reasonCodeId,
    accepted_suggestion: false,
    note: 'مناوبة تغطية ٢٤ ساعة',
  })
  return { status: response.status, text: response.text }
}

describe('WS-E5 (d) · R-12 — a LEGAL 24 h coverage day raises neither long-span queue item', () => {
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
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSE5D' })
  })

  it('on a 24-hour roster window: the day is written, and `over_20h_span` is NOT raised', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    await rosterTheDayAsCoverage24h(world.contractId, ENTRY_DATE)

    const coverage = await postCoverageDay(agent, world, reasonCodeId)
    expect(
      coverage.status,
      'R1 — equal clocks plus `ends_next_day` is a full day, and a roster that asked for it must ' +
        `not refuse the write (${coverage.text})`,
    ).toBe(201)

    // The day really was written, so «no item was raised» is a statement about the raisers rather
    // than about an absent record.
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record?.payable_seconds,
      'R12 — a coverage day is 24 h of payable time on ONE entry_date, which is what makes it a ' +
        'legal 24 h day in the first place',
    ).toBe(24 * HOUR)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const kinds = items.map((item) => item.kind)
    expect(
      kinds.filter((kind) => kind === 'over_20h_span'),
      '§16 item 4 — a day the roster itself calls 24 hours long is measured against 24 h, so ' +
        'over_20h_span must NOT fire on it. The item is never auto-closed (§2.5), so a false one ' +
        'is a permanent queue entry against an approved shift.',
    ).toHaveLength(0)

    // The 24 h hard ceiling is NOT relaxed by any of this: `over_24h_person_day` is deliberately
    // still armed, so a witness that suppressed the span alert by suppressing everything would be
    // caught here.
    expect(
      kinds.filter((kind) => kind === 'over_24h_person_day'),
      'and the day is exactly 24 h, so the one alert that stays armed on every origin stays quiet too',
    ).toHaveLength(0)
  })

  it.fails(
    'PD-673 xfail (flips in WS-?): on a 24-hour roster window `over_16h_person_day` is raised ANYWAY — ' +
      'the phase-4 authoritative pass re-raises what the write-time check suppressed',
    async () => {
      // §16 item 4 puts `over_16h_person_day` on the SAME answer as `over_20h_span`: «it is
      // EVIDENCE-ONLY, so it is SUPPRESSED when the roster itself explains the span — a 24-hour
      // shift type or an approved 24-hour coverage exception» (`records/alerts.service.ts:187-197`).
      // That writer implements it, and the span half of the pair passes above — same day, same
      // window, same `hasFullDayWindowFor` answer.
      //
      // IT IS RAISED ANYWAY, by the OTHER implementation of the same rule:
      // `classification/person-day.ts:809` computes `const over16h = total > OVER_16H_SECONDS` with
      // no roster term at all, and its own header calls it «the AUTHORITATIVE re-evaluation of
      // phase 3's `over_16h_person_day` / `over_24h_person_day`». Nothing runs it here by accident:
      // `classification.module.ts:79` registers a synchronous `attendance_change` dispatcher, so
      // every attendance write classifies the person-day and reconciles the item immediately after
      // the write-time check declined to raise it. The result is worse than no suppression — a
      // resolution of the item would be re-opened by the next classification pass — and it is the
      // permanent queue entry §16 item 4 exists to prevent.
      //
      // The fix is in `person-day.ts`: gate `over16h` on the same `hasFullDayWindowFor` answer
      // `alerts.service.ts:193` reads, so the authoritative pass cannot re-raise a suppression.
      // `over24h` stays ungated on purpose — that one is the plan's hard ceiling, not evidence.
      const { agent } = await app.asStaff()
      const world = await seedInoutWorld({ period: PERIOD })
      await rosterTheDayAsCoverage24h(world.contractId, ENTRY_DATE)

      const coverage = await postCoverageDay(agent, world, reasonCodeId)
      expect(coverage.status, `the coverage day must be written — got ${coverage.status} (${coverage.text})`).toBe(201)

      const items = await queueItemsForPerson(ownerPool(), world.personId)
      expect(
        items.map((item) => item.kind).filter((kind) => kind === 'over_16h_person_day'),
        '§16 item 4 — sixteen-plus hours is not an anomaly on a day the person was rostered to work ' +
          'all night. The item is never auto-closed, so the shift an approver authorised is flagged ' +
          'for ever against the person who worked it.',
      ).toHaveLength(0)
    },
  )

  it('CONTROL — the same 24 h day on an ORDINARY 12 h roster raises BOTH items, so the case above is the roster\'s doing', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD }) // the default 12 h cover, untouched

    const coverage = await postCoverageDay(agent, world, reasonCodeId)
    expect(
      coverage.status,
      'the write itself is not what suppresses anything — it must be admitted here too, or this ' +
        `case would be measuring a refusal (${coverage.text})`,
    ).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const kinds = items.map((item) => item.kind)
    expect(
      kinds.filter((kind) => kind === 'over_20h_span'),
      'CONTROL — 24 h is over the policy ceiling of 20 h, so on a 12 h roster the span alert MUST ' +
        'fire. If it does not, the alert is broken and the passing case above proves nothing.',
    ).toHaveLength(1)
    expect(
      kinds.filter((kind) => kind === 'over_16h_person_day'),
      'CONTROL — and 24 h is over 16 h with no roster to explain it, so the person-day alert MUST ' +
        'fire too. This is the pair of items a 24 h capture raises when no approver asked for it.',
    ).toHaveLength(1)
  })
})
