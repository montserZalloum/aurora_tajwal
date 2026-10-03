import type { DailySheetPrintView } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedDailySheetFixture } from '../../fixtures/p3/attendance-records.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/inout/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/print-row-segments.spec.ts` — PD-673 §20 (T-9) and R9, the PRINT side of the
 * in/out model: `DailySheetPrintRow.segments` and `DailySheetPrintRow.contract_exempt`.
 *
 * ## Why this file exists beside `gates/p3/daily-sheet-print.spec.ts`
 *
 * That file owns PD-325's print view — the population, the ordering, the four facts per row,
 * the footer and both signature blocks — and this one owns NOTHING it owns. What is here is
 * the pair of facts T-9 needs and that file's rows could not express, each of which is a
 * printed-word decision rather than a count:
 *
 *   1. **`segments`** (R1, §14/§16). `in_at`/`out_at` are ONE pair — MIN in, MAX out — and on
 *      a split day that pair is not what happened: the world below seeds 08:00–12:00 and
 *      14:00–18:00, whose MIN/MAX is «08:00 – 18:00», ten hours that nobody worked and that a
 *      client representative is being asked to sign. The row must carry the segments, in
 *      order, as AMMAN `HH:mm` clocks — the API's own `ammanClock()` composition, never an
 *      ISO instant (CONVENTIONS §3) and never a `pair_id`, which is database vocabulary on a
 *      piece of paper.
 *   2. **`contract_exempt`** (R9). A fixed-pay exempt contract needs no segments (§12.0), so
 *      it arrives on the sheet with no record and no clocks. `loadPrintContracts` lists EVERY
 *      contract on the date — that must not change, or the exemption would delete the worker
 *      from the sheet — and this field is what keeps the row from printing as a blank cell
 *      indistinguishable from an absent worker.
 *
 * ## The world, and the goldens derived by hand from it (never from the SUT)
 *
 * One department (`seedOrgFixture`), one date — `2026-07-17`, a Friday (the same date that
 * file uses, for the same reason its header gives). Four contracts, `period 2026-07`:
 *
 * | #  | person     | cover | record                                  | segments | exempt |
 * |----|------------|-------|-----------------------------------------|----------|--------|
 * | A  | رانيا (n=1)| 8 h   | TWO segments 08:00→12:00, 14:00→18:00   | 2, in order | false |
 * | B  | سامر (n=2) | 8 h   | ONE segment 20:00→04:00 (+1)            | 1, crosses_midnight | false |
 * | C  | هالة (n=3) | 8 h   | NONE, rostered, nobody decided (absent) | 0      | false  |
 * | D  | مؤيد (n=4) | 8 h   | NONE, and the person is flagged exempt  | 0      | TRUE   |
 *
 * Order by `person.name_ar, employment_contract_id`: مؤيد(4) · رانيا(1) · سامر(2) · هالة(3).
 * `total_row_count` 4 — INCLUDING the exempt contract D, which is the row this file exists
 * for: dropping it (the tempting fix for a blank-looking row) is a different defect, and this
 * file's `total_row_count` pin is what would catch it.
 *
 * Rows C and D are BOTH «no clocks and no record», and they are the pair this file exists to
 * tell apart: a worker nobody decided about, and a worker whose pay does not depend on the
 * clock. `contract_exempt` is the only field that separates them, and on paper they are the
 * same blank cell — which is why one row is each.
 *
 * Row C was a legacy `times_unknown` totals-only record until lane F1. R10 retired the shape (a
 * record with no segment is refused at COMMIT once the cut-over date is set, and the shared
 * fixture writes a segment for every record it creates), so there is nothing to plant. Its
 * replacement is the absence the reader had to handle anyway and never had a row for: the old
 * row HAD a record, so the record-less-and-blank contrast was never actually in this world.
 * The `«بلا أوقات»` read branch itself is still shipped (R4, until WS-G) and has its own
 * witnesses — `gates/inout/segment-resolution.spec.ts:144` and the cut-over spec — so the
 * branch is not left unwitnessed by this file ceasing to build it.
 *
 * Row D needs the §12.0 predicate to be TRUE, which is all three clauses: the person flag
 * (`fingerprintExempt: true`), the contract's `pay_rate_kind = 'monthly'` (the fixture
 * default), and a resolved `fingerprint_exempt_policy = 'fixed_salary_no_premiums'` on the
 * date. `seedPayrollRuleLayer({ parameters: EXEMPT_RULES })` is what supplies the third —
 * without it the world is a `policy_not_fixed` CONFIGURATION CONFLICT and D prints `false`,
 * which is exactly what `exempt.spec.ts` already records.
 *
 * ## Boundary
 *
 * `gates/p3/daily-sheet-print.spec.ts` owns the rest of the view. This file asserts only the
 * two new fields and the row count they must not shrink.
 */

/** §12.0's third clause — the resolved policy that makes the exemption true on the date. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

const PERIOD = '2026-07'
const SHEET_DATE = '2026-07-17'
const NEXT_DAY = '2026-07-18'

/** `2026-07-17` + `07:00` → the Asia/Amman instant (+03:00, no DST). */
function amman(date: string, time: string): string {
  return `${date}T${time}:00+03:00`
}

/** `ammanClock`'s own output shape — `HH:mm`, never an ISO instant (CONVENTIONS §3). */
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

function printPath(id: string): string {
  return `/api/daily-sheets/${id}/print`
}

type World = {
  sheetId: string
  contracts: { split: string; overnight: string; absent: string; exempt: string }
}

async function seedWorld(): Promise<World> {
  await seedAttendanceRuleLayer()
  await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
  const org = await seedOrgFixture({ n: 7 })
  const siteId = org.siteId
  const departmentId = org.openDepartmentId

  const contract = async (n: number, nameAr: string, fingerprintExempt = false) => {
    const person = await seedPersonFixture({ n, nameAr, fingerprintExempt })
    const row = await seedContractFixture({ n, personId: person.id, siteId, departmentId })
    // The contract id is all any row needs now: rows A and B name their segments as the
    // RECORD's segments, so no caller reaches for the person to plant a pair of its own.
    return { id: row.id }
  }
  const split = await contract(1, 'رانيا')
  const overnight = await contract(2, 'سامر')
  const absent = await contract(3, 'هالة')
  const exempt = await contract(4, 'مؤيد', true)

  await seedRosterCoverFixture({
    contractIds: [split.id, overnight.id, absent.id, exempt.id],
    period: PERIOD,
    hours: 8,
  })

  // A — the SPLIT DAY. The two segments ARE the record's own (`segments`, R1), listed 14:00
  // FIRST so a reader that sorts by pair id rather than by `in_at` (what
  // `loadEffectiveSegments` orders on) is caught.
  //
  // It used to take the fixture's default segment AND write its two pairs separately. With the
  // cut-over on that is three effective segments over one day, two of them overlapping, which
  // 1151 refuses — and correctly: the fixture's default is a SEGMENT, so a spec that also
  // states its own instants is stating them twice. Stating them once, here, is the same world.
  const splitRecord = await seedAttendanceRecordFixture({
    employmentContractId: split.id,
    departmentId,
    entryDate: SHEET_DATE,
    payableSeconds: 28_800,
    segments: [
      {
        inAt: amman(SHEET_DATE, '14:00'),
        outAt: amman(SHEET_DATE, '18:00'),
        origin: 'supervisor_typed',
      },
      { inAt: amman(SHEET_DATE, '08:00'), outAt: amman(SHEET_DATE, '12:00'), origin: 'device' },
    ],
  })
  if (splitRecord.outOfRoster) {
    throw new Error('seedWorld: row A came back out of roster — the cover did not apply (PD-137)')
  }

  // B — the OVERNIGHT segment: one pair ending the next calendar day. Same reason as row A —
  // the instants are the record's segments, not a second set of evidence beside the default.
  const overnightRecord = await seedAttendanceRecordFixture({
    employmentContractId: overnight.id,
    departmentId,
    entryDate: SHEET_DATE,
    payableSeconds: 28_800,
    segments: [
      { inAt: amman(SHEET_DATE, '20:00'), outAt: amman(NEXT_DAY, '04:00'), origin: 'device' },
    ],
  })
  if (overnightRecord.outOfRoster) {
    throw new Error('seedWorld: row B came back out of roster — the cover did not apply (PD-137)')
  }

  // C — the ABSENT worker: rostered for 8 h, NO record, NOT exempt. The reader must list it and
  // print no clocks, and `contract_exempt` is the ONLY thing that tells it from row D.
  //
  // This row used to be a legacy `times_unknown` totals-only record, which R10 deleted: a record
  // with no segment is refused at COMMIT once `segments_required_from` is set, and after lane F1
  // the shared fixture writes a segment for any record it creates, so the shape this file was
  // built around could no longer be produced at all. Replacing it with an absence is not a
  // consolation prize — it is the contrast the file was reaching for and did not have. The
  // legacy row HAD a record, so the pair (record-less AND blank) never existed in this world,
  // and `contract_exempt`'s entire job is to separate exactly that pair.

  // D — NO RECORD AT ALL, and the person is flagged exempt. §12.0's first clause; the other
  // two come from the contract's monthly pay kind and `EXEMPT_RULES`.

  const sheet = await seedDailySheetFixture({
    departmentId,
    siteId,
    sheetDate: SHEET_DATE,
    status: 'supervisor_signed',
  })

  return {
    sheetId: sheet.id,
    contracts: { split: split.id, overnight: overnight.id, absent: absent.id, exempt: exempt.id },
  }
}

describe('PD-673 §20 (T-9) — the printed row carries the day\'s SEGMENTS and its exempt verdict', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('prints every segment as an Amman HH:mm pair with its origin, in order, and no pair id', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(printPath(world.sheetId))
    expect([200], response.text).toContain(response.status)

    const view = response.body as DailySheetPrintView
    const byContract = new Map(view.rows.map((row) => [row.employment_contract_id, row]))

    const split = byContract.get(world.contracts.split)
    expect(split, 'the split-day contract is not a row').toBeDefined()

    // TWO segments, in `in_at` order — the pair was seeded 14:00 FIRST, so an implementation
    // that returns them as the reader hands them over (or sorts by id) answers in the wrong
    // order and the paper prints the day backwards.
    expect(split!.segments.map((segment) => segment.in_at), 'the segments are not in `in_at` order').toEqual([
      '08:00',
      '14:00',
    ])
    expect(split!.segments.map((segment) => segment.out_at)).toEqual(['12:00', '18:00'])
    expect(split!.segments.map((segment) => segment.origin)).toEqual(['device', 'supervisor_typed'])
    expect(split!.segments.every((segment) => segment.crosses_midnight === false)).toBe(true)

    // `HH:mm` CLOCKS, never an ISO instant: a UTC or offset-bearing string here is the client
    // formatting its own clock on a Jordanian shift (CONVENTIONS §3), and a client cannot be
    // trusted to hold the business timezone on every tablet.
    for (const segment of split!.segments) {
      expect(segment.in_at, `in_at "${segment.in_at}" is not an Amman HH:mm clock`).toMatch(CLOCK)
      expect(segment.out_at, `out_at "${segment.out_at}" is not an Amman HH:mm clock`).toMatch(CLOCK)
    }

    // NO `pair_id` ON PAPER. A ULID printed in front of a client who is being asked to sign
    // is database vocabulary, and nothing on a sheet can be clicked back to it.
    for (const segment of split!.segments) {
      expect(
        Object.keys(segment).toSorted(),
        'a printed segment carries a field it should not (pair_id is the one that matters)',
      ).toEqual(['crosses_midnight', 'in_at', 'origin', 'out_at'])
      expect(JSON.stringify(segment)).not.toMatch(/pair_id/)
    }

    // AND THE POINT OF THE WHOLE SLICE: the invented MIN/MAX pair must not be what a client
    // reads as the day's attendance. It is still on the row for the legacy/API consumers —
    // what must not happen is a print view that has ONLY it.
    expect(
      [split!.in_at, split!.out_at],
      'the row still carries the MIN/MAX pair (that is correct — `segments` is additive)',
    ).toEqual(['08:00', '18:00'])
    expect(split!.segments).toHaveLength(2)
  })

  it('marks the overnight segment itself, not only the legacy row-level flag', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(printPath(world.sheetId))
    expect([200], response.text).toContain(response.status)

    const view = response.body as DailySheetPrintView
    const overnight = view.rows.find((row) => row.employment_contract_id === world.contracts.overnight)
    expect(overnight?.segments, 'the overnight row carries no segment').toHaveLength(1)
    // R1's own rule: a 24 h segment is `in_at === out_at` plus the crossing, so the flag is
    // DERIVED from the instants (`crossesMidnightOf`), never re-decided from the clocks.
    expect(overnight!.segments[0]).toMatchObject({
      in_at: '20:00',
      out_at: '04:00',
      origin: 'device',
      crosses_midnight: true,
    })
  })

  it('prints an ABSENT worker as an empty segment list with `contract_exempt: false` — the one thing that is not an exemption', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(printPath(world.sheetId))
    expect([200], response.text).toContain(response.status)

    const view = response.body as DailySheetPrintView
    const absent = view.rows.find((row) => row.employment_contract_id === world.contracts.absent)
    expect(absent, 'the rostered absent contract is not a row — loadPrintContracts must keep listing EVERY contract').toBeDefined()
    expect(absent!.segments, 'a day nobody worked carries no segments').toEqual([])
    expect(absent!.record_id, 'nobody decided this day, so there is no record to point at').toBeNull()

    // THE POINT. Row C and row D are identical on the paper — no clocks, no record — and the
    // one field that tells a client representative which of the two they are holding is
    // `contract_exempt`. A reader that answered `true` for «could not prove it» (R9's own
    // comment on this line) would tell the client that an undecided worker had been exempted,
    // which is the worse of the two lies: it excuses the day instead of reporting it.
    expect(
      absent!.contract_exempt,
      '«no proof of exemption» is NOT an exemption — R9 reads absent from the map as false, and ' +
        'this row is what that branch has to be right about',
    ).toBe(false)
  })

  it('answers `contract_exempt: true` for a fixed-pay exempt contract, and STILL prints its row', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(printPath(world.sheetId))
    expect([200], response.text).toContain(response.status)

    const view = response.body as DailySheetPrintView
    const exempt = view.rows.find((row) => row.employment_contract_id === world.contracts.exempt)
    expect(exempt, 'the exempt contract is not a row — loadPrintContracts must keep listing EVERY contract').toBeDefined()

    // THE DEFECT THIS LANE FIXES: with no record and no segments the row used to print as a
    // blank cell, which on a signed sheet reads as «nobody checked this worker».
    expect(exempt!.contract_exempt, 'the §12.0 predicate did not resolve true for the exempt contract').toBe(true)
    expect(exempt!.segments, 'an exempt contract needs no segments (§12.0) — [] is the correct answer').toEqual([])
    expect(exempt!.record_id, 'the exempt world seeds no record on purpose').toBeNull()

    // …and the row is still COUNTED: an exemption is not an absence, and dropping the worker
    // from the sheet would be a worse lie than the blank cell ever was.
    expect(view.total_row_count, 'the exempt contract must not be dropped from the population').toBe(4)
    expect(view.rows.map((row) => row.employment_contract_id)).toContain(world.contracts.exempt)
  })

  it('answers `contract_exempt: false` for every non-exempt contract on the day', async () => {
    const world = await seedWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(printPath(world.sheetId))
    expect([200], response.text).toContain(response.status)

    const view = response.body as DailySheetPrintView
    const flagged = view.rows.filter((row) => row.contract_exempt).map((row) => row.employment_contract_id)
    expect(
      flagged,
      'only the fixed-pay exempt contract passes §12.0; a predicate that answers true for a ' +
        'rostered attendance contract is reading the person flag instead of the dated verdict',
    ).toEqual([world.contracts.exempt])
  })
})
