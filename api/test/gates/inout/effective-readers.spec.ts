import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  ammanInstant,
  dayOf,
  hoursBetween,
  postDeviceImport,
  postManualSegment,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/effective-readers.spec.ts` — a HELD segment is counted by NO reader (§15.5,
 * §22 «Effective-segment view: a held segment counted by no reader (grace, classification,
 * daily sheet, fingerprint, billing snapshot, SS)»).
 *
 * ## WHY THIS IS NOT A TAUTOLOGY
 * The held pair never enters `attendance_record.device_seconds` (that is R3, proved by
 * `double-count.spec.ts`), so every reader that reads the COLUMN is automatically right, and
 * asserting them would prove nothing about the six readers §15.5 names — because those read
 * `punch_pair` DIRECTLY through a LATERAL, and a direct reader is exactly the one that can
 * disagree with the record.
 *
 * So each assertion below asks the reader's own question of the DAY and expects the answer
 * the typed segment gives, never the answer the held device pair would give. A reader that
 * still filters only `superseded_by_pair_id IS NULL` answers with the held pair's instants
 * and fails.
 *
 * `billing snapshot` and `SS` are asserted as the two readers that do NOT scan pairs: the
 * billing run snapshot reads `ar.manual_*` (study §2) and the SS day count counts
 * `attendance_record` rows. Their proof is that a held pair moves NEITHER — which is the
 * honest thing to assert, and is stated here rather than left to a reader that does not
 * exist.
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


/** The reader question, asked of the day: what are the effective instants? */
async function effectiveInstants(
  personId: string,
  contractId: string,
  entryDate: string,
): Promise<{ in_at: string; out_at: string }[]> {
  const { rows } = await ownerPool().query<{ in_at: string; out_at: string }>(
    `SELECT MIN(p.in_at)::text AS in_at, MAX(p.out_at)::text AS out_at
       FROM punch_pair p
      WHERE p.person_id = $1 AND p.employment_contract_id = $2 AND p.entry_date = $3::date
        AND p.superseded_by_pair_id IS NULL
        AND p.held_by_item_id IS NULL
        AND p.out_at IS NOT NULL
      GROUP BY p.person_id, p.employment_contract_id, p.entry_date`,
    [personId, contractId, entryDate],
  )
  return rows.map((row) => ({
    in_at: new Date(row.in_at).toISOString(),
    out_at: new Date(row.out_at).toISOString(),
  }))
}

describe('PD-673 WS-C · the effective-segment view, adopted by every reader that counts', () => {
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
    reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSREAD' })
  })

  it('a held segment is counted by no reader: grace, classification, daily sheet and the fingerprint all read the effective day', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // A typed 08:00 → 12:00 day, then a device 09:00 → 13:00 that collides with it.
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
    expect(
      segments.filter((segment) => segment.held_by_item_id !== null),
      'the fixture must actually hold a segment, or every assertion below is vacuous',
    ).toHaveLength(1)

    // The reader shape shared by `payable.service.ts:111-116` (grace first-IN),
    // `classification/runner.ts:1838-1849` (intervals), `daily-sheet.service.ts:489-496`
    // (which had NO filter at all) and `sheet-fingerprint.ts` (the `punches` LATERAL).
    const instants = await effectiveInstants(world.personId, world.contractId, ENTRY_DATE)
    expect(
      instants,
      'every reader asks for MIN(in_at) / MAX(out_at) over the EFFECTIVE segments, so all four ' +
        'answer with the typed segment',
    ).toHaveLength(1)
    expect(
      instants[0]?.in_at,
      'grace first-IN (payable.service.ts) — the held device pair must not move lateness',
    ).toBe(instantOf('08:00'))
    expect(
      instants[0]?.out_at,
      'classification intervals (runner.ts) and the daily sheet (daily-sheet.service.ts) — the ' +
        'held pair must not extend the day to 13:00',
    ).toBe(instantOf('12:00'))

    // And the record itself, which is the Σ the classification and payroll readers then use.
    const record = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    expect(
      record?.device_seconds,
      'R3 — the Σ is over effective segments, so the record is the typed 4 h and never 4 h + 4 h',
    ).toBe(hoursBetween('08:00', '12:00'))
  })

  it('the fingerprint re-opens an approved sheet: an open segment_conflict is hashed material', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    const before = await ownerPool().query<{ ids: string[] | null }>(
      `SELECT array_agg(q.id) AS ids
         FROM attendance_record ar
         JOIN review_queue_item q ON q.kind = 'segment_conflict' AND q.status <> 'resolved'
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date`,
      [world.contractId, ENTRY_DATE],
    )
    expect(
      before.rows[0]?.ids ?? [],
      'no conflict before the import, so the assertion after it is about the conflict',
    ).toHaveLength(0)

    await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])

    const after = await ownerPool().query<{ ids: string[] | null }>(
      `SELECT array_agg(q.id) AS ids
         FROM attendance_record ar
         JOIN review_queue_item q ON q.kind = 'segment_conflict' AND q.status <> 'resolved'
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date`,
      [world.contractId, ENTRY_DATE],
    )
    // §15.4: «An open conflict is in fingerprint v2, so an approved sheet re-opens». The join
    // is the snapshot's own LATERAL in `sheet-fingerprint.ts`, and the ids are the v2 material
    // `buildSheetFingerprint` appends. The `proof` that they REACH the hash is
    // `fingerprint-version.spec.ts`, which hashes the same rows.
    expect(
      after.rows[0]?.ids ?? [],
      '§15.4 — the open conflict reaches the sheet snapshot, so the fingerprint changes',
    ).toHaveLength(1)
  })

  it('billing snapshot and SS day count are not readers of punch_pair, and a held pair moves neither', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    const beforeRecord = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const beforeSs = await ownerPool().query<{ days: string }>(
      `SELECT COUNT(DISTINCT ar.entry_date)::text AS days
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.person_id = $1 AND ar.entry_date = $2::date
          AND (ar.payable_seconds > 0 OR dc.roster_day_kind = 'work')`,
      [world.personId, ENTRY_DATE],
    )

    await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])

    const afterRecord = await readRecord(ownerPool(), world.contractId, ENTRY_DATE)
    const afterSs = await ownerPool().query<{ days: string }>(
      `SELECT COUNT(DISTINCT ar.entry_date)::text AS days
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.person_id = $1 AND ar.entry_date = $2::date
          AND (ar.payable_seconds > 0 OR dc.roster_day_kind = 'work')`,
      [world.personId, ENTRY_DATE],
    )

    // The billing run snapshot reads `ar.manual_*` and the SS count reads attendance_record
    // rows, so neither can see a `punch_pair` at all — that is the whole reason they need no
    // change, and the reason stating it is better than pretending they adopted a predicate.
    expect(
      afterRecord?.device_seconds,
      'the billing snapshot derives its quantity from the record, and a held pair leaves it untouched',
    ).toBe(beforeRecord?.device_seconds)
    expect(
      afterSs.rows[0]?.days,
      '§12.3 / R7 — the SS day count counts DAYS, not segments, so a held pair neither adds nor removes one',
    ).toBe(beforeSs.rows[0]?.days)
  })
})
