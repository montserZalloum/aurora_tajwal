import type { GridCell, GridResponse } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P4-FIX-09 — the grid's BR-5a midnight split (P4-T14 repair scope 4).
 *
 * The T14 gate found the last hardcoded read residual on T-1:
 *
 *   > day presentation … still open … `grid.service.ts:502` hardcodes a null midnight split.
 *   > (handoff, scope 4)
 *
 * `GridCell.midnight_split` (`packages/contracts/src/attendance/grid.ts:240`, type at
 * `:246-253`) is the server's `{ holiday_hours, basic_hours, holiday_date }` division of a
 * crossing shift; the prototype's 50/50 halving is exactly what it exists to delete. This
 * file pins the REAL production route, `GET /api/attendance/grid`, against persisted
 * evidence — not a private helper.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `grid.service.ts:502` answers `midnight_split: null` for
 *   every cell, so the positive assertion fails on the actual `null` and prints the cell.
 *   The route itself is registered and 200s, so this is a projection red, never a
 *   router-miss or a throwing handler.
 * - **Reaches the writer/reader surface.** The SUBJECTS are seeded ONLY: org, persons,
 *   contracts, roster cover, a real `holiday` row, two `attendance_record` rows whose
 *   manual clock times cross local midnight, and two `day_classification` rows. Nothing
 *   pre-builds a grid payload or patches a cell.
 * - **Golden not from the SUT.** The expected split is chosen by this file from the
 *   persisted classification evidence (14 h actual = 8 h basic + 0 OT + 0 rest + 6 h
 *   holiday, `overtime_first`) and the seeded holiday date. No service is called to
 *   produce an expected value.
 * - **Negative control is reachable.** A second record CROSSES midnight but its
 *   classification did not apply a split (`midnight_split_applied = false`,
 *   `holiday_seconds = 0`); its cell must stay `null`. That is what distinguishes a real
 *   classification projection from a rule that keys on `crosses_midnight` alone.
 * - **BOTH PD-349 orientations are pinned to DIFFERENT holiday dates.** The forward
 *   crossing (entry `2026-05-24`, a work day, crossing INTO the PH) must answer
 *   `holiday_date = 2026-05-25` — the NEXT date. The reverse crossing (entry `2026-05-30`,
 *   which IS the PH, crossing OUT, PD-349) must answer `holiday_date = 2026-05-30` — the
 *   ENTRY date. The two expected dates differ, so the pair kills both naive constants: a
 *   projection that always echoes the entry date fails the forward assertion, and one that
 *   always adds a day fails the reverse assertion.
 * - **Pins sourced.** `packages/contracts/src/attendance/grid.ts:234-253`
 *   (`GridMidnightSplit`), spec §2.3 / PRD §5.4.3 (`BR-5a`, the forward example) and
 *   PD-349 (the reverse, entry-day-is-PH orientation), and the house hours format
 *   `hoursOf`/`grid-support.ts:93-105` already renders every other `GridCell.hours` string
 *   in (`"8"`, not `"8.0"`; `daily-sheet-print.spec.ts:90` pins the same form).
 * - **The values are deliberately distinct.** holiday `6` ≠ basic `8`; the forward holiday
 *   follows the entry day while the reverse holiday IS the entry day — so a `null`, a
 *   constant, an entry-date echo, an entry-plus-one echo or a contract-count-as-split
 *   implementation cannot pass.
 */

const HOUR = 3600

const PERIOD = '2026-05'
/** Forward (crossing INTO a PH): the entry day is a work day; the PH is the NEXT day. */
const CROSS_IN_ENTRY = '2026-05-24'
const CROSS_IN_HOLIDAY = '2026-05-25'
/** Reverse (crossing OUT of a PH, PD-349): the ENTRY day itself is the PH. */
const CROSS_OUT_ENTRY = '2026-05-30'
/** A third entry day that crosses midnight into a NON-holiday day (the negative control). */
const ORDINARY_ENTRY = '2026-05-26'

/** 14 h actual = 8 h basic + 0 OT + 0 rest + 6 h on the holiday (PRD §5.4.3 / PD-349). */
const SPLIT_ACTUAL = 14 * HOUR
const SPLIT_BASIC = 8 * HOUR
const SPLIT_HOLIDAY = 6 * HOUR
/** A plain 10 h ordinary shift with no split applied. */
const ORDINARY_ACTUAL = 10 * HOUR

type SplitWorld = {
  legalEntityId: string
  departmentId: string
  crossInContractId: string
  crossOutContractId: string
  ordinaryContractId: string
  crossInRecordId: string
  crossOutRecordId: string
  ordinaryRecordId: string
}

/**
 * One department, three contracts/persons, one month, and two public holidays.
 *
 * `2026-05-25` is the forward holiday (the crossing-IN case) and `2026-05-30` is the reverse
 * holiday (the entry-day-is-PH case). Both are real `holiday` rows AND converted live
 * `pattern_day` rows (PD-66), so the roster and the calendar agree and the split's
 * `holiday_date` is supported by persisted holiday evidence either way it is read. The
 * ordinary record (`2026-05-26`) crosses into a NON-holiday day and is the null control.
 *
 * The one `classification_run` is `scope_kind = 'department'` over the seeded department, so
 * it honestly covers every `day_classification` row inserted below regardless of contract.
 */
async function seedSplitWorld(suffix: string): Promise<SplitWorld> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const crossInPerson = await seedPersonFixture({ n: 1 })
  const ordinaryPerson = await seedPersonFixture({ n: 2 })
  const crossOutPerson = await seedPersonFixture({ n: 3 })
  const contractOf = (n: number, personId: string) =>
    seedContractFixture({
      n,
      personId,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
  const crossInContract = await contractOf(1, crossInPerson.id)
  const ordinaryContract = await contractOf(2, ordinaryPerson.id)
  const crossOutContract = await contractOf(3, crossOutPerson.id)

  await seedRosterCoverFixture({
    contractIds: [crossInContract.id, ordinaryContract.id, crossOutContract.id],
    period: PERIOD,
    hours: 8,
  })
  // Two real holiday rows — one per orientation — plus the pattern-day conversion
  // `HolidayService` performs (PD-66). Distinct calendar `n` values keep the holiday ids
  // from colliding; each date is a single-day block.
  await seedHolidayFixture({ n: 1, dates: [CROSS_IN_HOLIDAY] })
  await seedHolidayFixture({ n: 2, dates: [CROSS_OUT_ENTRY] })
  for (const holidayDate of [CROSS_IN_HOLIDAY, CROSS_OUT_ENTRY]) {
    await ownerPool().query(
      `UPDATE pattern_day pd
          SET day_kind = 'public_holiday'
         FROM roster_pattern rp
        WHERE pd.roster_pattern_id = rp.id
          AND rp.legal_entity_id = $1
          AND rp.retired_at IS NULL
          AND pd.date = $2::date
          AND pd.day_kind = 'work'`,
      [org.legalEntityId, holidayDate],
    )
  }

  const crossInRecord = await seedAttendanceRecordFixture({
    employmentContractId: crossInContract.id,
    departmentId: org.openDepartmentId,
    entryDate: CROSS_IN_ENTRY,
    deviceSeconds: SPLIT_ACTUAL,
    payableSeconds: SPLIT_ACTUAL,
    sourceFlag: 'يدوي',
    segments: [{ inAt: `${CROSS_IN_ENTRY}T16:00:00+03:00`, outAt: `${CROSS_IN_HOLIDAY}T06:00:00+03:00`, origin: 'supervisor_typed' }],
  })
  const crossOutRecord = await seedAttendanceRecordFixture({
    employmentContractId: crossOutContract.id,
    departmentId: org.openDepartmentId,
    entryDate: CROSS_OUT_ENTRY,
    deviceSeconds: SPLIT_ACTUAL,
    payableSeconds: SPLIT_ACTUAL,
    sourceFlag: 'يدوي',
    segments: [{ inAt: `${CROSS_OUT_ENTRY}T16:00:00+03:00`, outAt: '2026-05-31T06:00:00+03:00', origin: 'supervisor_typed' }],
    // 0301's out-of-roster trigger walks only `work` roster days, so a PH entry is flagged
    // out of roster (identity-br1 still classifies and shows it). Accept it so its payable is
    // not withheld and the cell carries the real 14 h — the split is the subject here.
    acceptOutOfRoster: true,
  })
  const ordinaryRecord = await seedAttendanceRecordFixture({
    employmentContractId: ordinaryContract.id,
    departmentId: org.openDepartmentId,
    entryDate: ORDINARY_ENTRY,
    deviceSeconds: ORDINARY_ACTUAL,
    payableSeconds: ORDINARY_ACTUAL,
    sourceFlag: 'يدوي',
    segments: [{ inAt: `${ORDINARY_ENTRY}T20:00:00+03:00`, outAt: '2026-05-27T06:00:00+03:00', origin: 'supervisor_typed' }],
  })
  // The forward and ordinary records must have landed IN roster — a withheld out-of-roster
  // day would make the classification evidence describe a zero-hour payable day (PD-137).
  expect(crossInRecord.outOfRoster, 'PD-137: the crossing-IN record must be in roster').toBe(false)
  expect(ordinaryRecord.outOfRoster, 'PD-137: the ordinary record must be in roster').toBe(false)
  // The reverse record's entry is the PH itself: no `work` day covers it, so 0301 flags it
  // out of roster and the fixture accepts it (above). Asserted, never assumed.
  expect(
    crossOutRecord.outOfRoster,
    'a PH entry has no work roster day, so phase 3 flags it out of roster',
  ).toBe(true)
  expect(crossOutRecord.outOfRosterAccepted, 'the accepted PH entry keeps its payable').toBe(true)

  const ruleSetId = `RS-P4-FIX09-${suffix}`
  const runId = `CRUN-P4-FIX09-${suffix}`
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, $2, 'p4 fix09 grid split', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [ruleSetId, org.legalEntityId],
  )
  // DEPARTMENT scope, so the single run honestly covers all three classification rows below
  // — not a contract-scoped run wearing another contract's row.
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ($1, $2, 'department', $3, $4, 'manual', 'running', $5)`,
    [runId, org.legalEntityId, org.openDepartmentId, PERIOD, ruleSetId],
  )

  // Forward: a work day crossing INTO the PH. `overtime_first` over the PRD §5.4.3 example
  // gives basic 8 / OT 0 / rest 0 / holiday 6; the holiday half falls on the NEXT day.
  await insertDayClassification({
    id: `DC-P4-FIX09-IN-${suffix}`,
    legalEntityId: org.legalEntityId,
    recordId: crossInRecord.id,
    contractId: crossInContract.id,
    personId: crossInPerson.id,
    entryDate: CROSS_IN_ENTRY,
    rosterDayKind: 'work',
    actual: SPLIT_ACTUAL,
    basic: SPLIT_BASIC,
    overtime: 0,
    rest: 0,
    holiday: SPLIT_HOLIDAY,
    splitApplied: true,
    splitSource: 'overtime_first',
    ruleSetId,
    runId,
    inputHash: `p4-fix09-cross-in-${suffix}`,
  })
  // Reverse: the ENTRY day IS the PH and the shift crosses OUT (PD-349). Both candidates
  // coincide at basic 8 / OT 0 / rest 0 / holiday 6; the holiday half falls on the ENTRY day.
  await insertDayClassification({
    id: `DC-P4-FIX09-OUT-${suffix}`,
    legalEntityId: org.legalEntityId,
    recordId: crossOutRecord.id,
    contractId: crossOutContract.id,
    personId: crossOutPerson.id,
    entryDate: CROSS_OUT_ENTRY,
    rosterDayKind: 'public_holiday',
    actual: SPLIT_ACTUAL,
    basic: SPLIT_BASIC,
    overtime: 0,
    rest: 0,
    holiday: SPLIT_HOLIDAY,
    splitApplied: true,
    splitSource: 'overtime_first',
    ruleSetId,
    runId,
    inputHash: `p4-fix09-cross-out-${suffix}`,
  })
  // The null control: crosses midnight, but no split was applied.
  await insertDayClassification({
    id: `DC-P4-FIX09-ORD-${suffix}`,
    legalEntityId: org.legalEntityId,
    recordId: ordinaryRecord.id,
    contractId: ordinaryContract.id,
    personId: ordinaryPerson.id,
    entryDate: ORDINARY_ENTRY,
    rosterDayKind: 'work',
    actual: ORDINARY_ACTUAL,
    basic: ORDINARY_ACTUAL,
    overtime: 0,
    rest: 0,
    holiday: 0,
    splitApplied: false,
    splitSource: null,
    ruleSetId,
    runId,
    inputHash: `p4-fix09-ordinary-${suffix}`,
  })

  await ownerPool().query(
    `UPDATE classification_run
        SET status = 'complete', record_count = 3, finished_at = '2026-05-31T06:00:00Z'
      WHERE id = $1`,
    [runId],
  )

  return {
    legalEntityId: org.legalEntityId,
    departmentId: org.openDepartmentId,
    crossInContractId: crossInContract.id,
    crossOutContractId: crossOutContract.id,
    ordinaryContractId: ordinaryContract.id,
    crossInRecordId: crossInRecord.id,
    crossOutRecordId: crossOutRecord.id,
    ordinaryRecordId: ordinaryRecord.id,
  }
}

type DayClassificationInsert = {
  id: string
  legalEntityId: string
  recordId: string
  contractId: string
  personId: string
  entryDate: string
  /** `work` for an ordinary day, `public_holiday` for the entry-day-is-PH reverse case. */
  rosterDayKind: 'work' | 'public_holiday'
  actual: number
  basic: number
  overtime: number
  rest: number
  holiday: number
  splitApplied: boolean
  splitSource: 'overtime_first' | 'basic_first' | null
  ruleSetId: string
  runId: string
  inputHash: string
}

async function insertDayClassification(row: DayClassificationInsert): Promise<void> {
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
        unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
        rule_set_version, trace_id, classification_source, standard_day_applied,
        qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
        computed_by_run_id)
     VALUES ($1, $2, $3, $4, $5, $6::date, 28800, $7, $8, $9, $10, $11, $12, 0, 0, 0,
             $13, $14, $15, 1, $16, 'roster_comparison', false, true, '{}'::jsonb, NULL, $17, $18)`,
    [
      row.id,
      row.legalEntityId,
      row.recordId,
      row.contractId,
      row.personId,
      row.entryDate,
      row.rosterDayKind,
      row.actual,
      row.basic,
      row.overtime,
      row.rest,
      row.holiday,
      row.splitApplied,
      row.splitSource,
      row.ruleSetId,
      `TR-P4-FIX09-${row.id}`,
      row.inputHash,
      row.runId,
    ],
  )
}

/** The cell of exactly one contract on one date, from the real grid payload. */
function cellFor(body: GridResponse, contractId: string, date: string): GridCell {
  for (const group of body.groups) {
    for (const contract of group.rows) {
      if (contract.employment_contract_id !== contractId) continue
      const cell = contract.cells.find((candidate) => candidate.date === date)
      if (!cell) throw new Error(`contract ${contractId} carries no cell for ${date}`)
      return cell
    }
  }
  throw new Error(`the grid returned no row for contract ${contractId}`)
}

describe('P4-FIX-09 · GET /attendance/grid projects the persisted BR-5a midnight split', () => {
  let app: TestApp
  let world: SplitWorld

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    world = await seedSplitWorld('split')
  })

  async function grid(): Promise<GridResponse> {
    const { agent } = await app.asStaff()
    const response = await agent
      .get('/api/attendance/grid')
      .query({ department: world.departmentId, period: PERIOD })
    expect(response.status, response.text).toBe(200)
    return response.body as GridResponse
  }

  it('leaves a crossing cell with NO applied split at null (the classification, not the crossing, is the source)', async () => {
    const body = await grid()
    const ordinary = cellFor(body, world.ordinaryContractId, ORDINARY_ENTRY)
    expect(
      ordinary.crosses_midnight,
      'the negative-control shift also crosses midnight, so null must come from its non-applied classification',
    ).toBe(true)
    expect(ordinary.record_id).toBe(world.ordinaryRecordId)
    expect(
      ordinary.midnight_split,
      'a record whose classification did not apply a split must keep a null split',
    ).toBeNull()
  })

  it('forward: a work day crossing INTO the PH answers holiday_date = the NEXT date', async () => {
    const body = await grid()
    const crossing = cellFor(body, world.crossInContractId, CROSS_IN_ENTRY)
    expect(crossing.crosses_midnight, 'the fixture shift must cross local midnight').toBe(true)
    expect(crossing.record_id).toBe(world.crossInRecordId)
    expect(
      crossing.midnight_split,
      'the crossing-IN cell must carry the classification split, not the hardcoded null (grid.service.ts:502)',
    ).toEqual({
      holiday_hours: '6',
      basic_hours: '8',
      holiday_date: CROSS_IN_HOLIDAY,
    })
  })

  it('reverse (PD-349): an entry day that IS the PH and crosses OUT answers holiday_date = the ENTRY date', async () => {
    const body = await grid()
    const crossing = cellFor(body, world.crossOutContractId, CROSS_OUT_ENTRY)
    expect(crossing.crosses_midnight, 'the reverse fixture shift must cross local midnight').toBe(true)
    expect(crossing.record_id).toBe(world.crossOutRecordId)
    expect(
      crossing.midnight_split,
      'the entry-day-is-PH cell must carry its own split; the entry-date/entry-plus-one constants cannot both pass it',
    ).toEqual({
      holiday_hours: '6',
      basic_hours: '8',
      holiday_date: CROSS_OUT_ENTRY,
    })
  })

  it('returns department coverage and the ISO finish time of the run that classified the grid records', async () => {
    const body = await grid()
    expect(body.classification_coverage).toMatchObject({
      status: 'stale', records: 3, classified: 3, missing: 0, stale: 3, halted: 0,
      in_flight: null,
    })
    expect(body.classification_coverage.last_run_at).toBe('2026-05-31T06:00:00.000Z')
  })

  it('surfaces the latest pending or failed department request in the grid coverage', async () => {
    const requestId = `CRQ-P4-FIX09-${ulid()}`
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind)
       VALUES ($1, $2, 'department', $3, $4, 'pending', 'manual')`,
      [requestId, world.legalEntityId, world.departmentId, PERIOD],
    )
    const pending = await grid()
    expect(pending.classification_coverage.in_flight).toBe('pending')

    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'failed', started_at = now(), finished_at = now(),
              last_error_code = 'no_active_rule_set'
        WHERE id = $1`,
      [requestId],
    )
    const failed = await grid()
    expect(failed.classification_coverage).toMatchObject({
      in_flight: 'failed',
      in_flight_error: 'لا توجد مجموعة قواعد فعّالة لهذا الشهر',
    })
  })
})
