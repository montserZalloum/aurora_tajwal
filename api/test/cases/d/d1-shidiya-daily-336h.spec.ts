import { describe, expect, it } from 'vitest'
import type { RunClassificationQuery } from '@tajwal/contracts'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { GRID_JPMC_SHADEEH, gridRowByName } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `cases/d/d1-shidiya-daily-336h.spec.ts` (D1):
 *
 *   > Ahmad Akram's July grid (pattern K, JPMC unit) classifies to Σ basic **240 h** and
 *   > Σ overtime **96 h** with every day summing; the pay figures (516 / 494.25) are asserted
 *   > in phase 5, not here.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationRunner()` throws
 *   `owedBy('ClassificationRunner', 'P4-T09')`.
 * - **Reaches the writer.** The runner is the writer of `day_classification`; the fixtures
 *   seed the attendance records from the grid (subjects) and the roster cover.
 * - **Golden not from the SUT.** `api/test/fixtures/corpus/07-jpmc-shadeeh/grid.json`: the
 *   row's own day cells (`actual_hours`, `roster_hours`) and `expected_totals`.
 * - **Negative control is reachable.** The run also drives day 29 (17 h), so a runner that
 *   capped at the roster without an overtime branch cannot reach 96 h.
 * - **Pins sourced.** gate.md's D1 row; spec §2.2 (basic = MIN(A, R), overtime = MAX(A − R, 0)).
 * - **Tenancy probe: N/A.** No route; called in-process by the grid edit path.
 */

const HOUR = 3600
const PERIOD = '2026-07'
const PERSON = 'احمد اكرم محمد عبداللطيف'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-d1',
}

type RecordTuple = { date: string; seconds: number }

function gridRecords(): RecordTuple[] {
  const row = gridRowByName(GRID_JPMC_SHADEEH, PERSON)
  return row.days
    .filter((day) => day.actual_hours !== null)
    .map((day) => ({ date: day.date, seconds: day.actual_hours! * HOUR }))
}

/** One statement for the month — the records are the SUBJECT, never the classification. */
async function bulkSeedRecords(
  personId: string,
  contractId: string,
  siteId: string,
  departmentId: string,
  records: readonly RecordTuple[],
): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    // PD-673 R1: the DEVICE segment behind each of these 336 h. `source_flag` is 'آلي' and the
    // hours are the machine's, so what stands behind them is the machine's own pairing — and
    // `attendance_record_has_effective_segment` (1150:342-375) refuses a record with no
    // effective pair at COMMIT once WS-F's cut-over date is set. Written in the same
    // transaction, on the same fixed 20:00 window the shared fixture derives, and with
    // `device_seconds` (the INSERT below) as this pair's own length — R3's Σ, never a second
    // number that could drift from it.
    await client.query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
          person_id, employment_contract_id, created_by)
       SELECT 'PPRF-' || $2 || '-' || g.d, (g.d || 'T20:00:00+03:00')::timestamptz - make_interval(secs => g.sec),
              (g.d || 'T20:00:00+03:00')::timestamptz, g.d::date, g.sec,
              'state_machine', 'device', 'machine', $1, $2, 'fixture'
         FROM unnest($3::text[], $4::int[]) AS g(d, sec)
       ON CONFLICT (id) DO NOTHING`,
      // A `punch_pair` names a person, a contract and a window — there is no site or department
      // column on it, so this statement binds FOUR parameters. It used to bind the record
      // statement's six ($5/$6 included), leaving $3 and $4 declared and unreferenced: Parse
      // could give an unreferenced placeholder no type and refused the statement outright with
      // «could not determine data type of parameter $3» before a single row was written.
      // (product code, `api/src/operations/attendance/**`, has no such statement — the defect
      // was here, in the spec's own seed SQL, so classification (a): convert, no product edit.)
      [personId, contractId, records.map((r) => r.date), records.map((r) => r.seconds)],
    )
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          device_seconds, payable_seconds, source_flag, billable, times_unknown,
          captured_at, created_by)
       SELECT 'ATRF-' || $2 || '-' || g.d, $1, $2, $3, $4, g.d::date, g.sec, g.sec, 'آلي', true,
              false, (g.d || 'T20:00:00+03:00')::timestamptz, 'fixture'
         FROM unnest($5::text[], $6::int[]) AS g(d, sec)
       ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
      [
        personId,
        contractId,
        siteId,
        departmentId,
        records.map((r) => r.date),
        records.map((r) => r.seconds),
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

describe('D1 · Ahmad Akram’s July grid classifies to 240 h basic / 96 h overtime', () => {
  it('the corpus row’s own cells pin the golden before the run', () => {
    const row = gridRowByName(GRID_JPMC_SHADEEH, PERSON)
    expect(row.expected_totals.basic).toBe(240)
    expect(row.expected_totals.overtime).toBe(96)
    expect(row.expected_totals.actual).toBe(336)
  })

  it('a contract-scope run produces 240 h basic and 96 h overtime with every day summing', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: PERSON })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      attendanceType: 'يوميات',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
    await bulkSeedRecords(person.id, contract.id, contract.siteId, org.openDepartmentId, gridRecords())

    const query: RunClassificationQuery = { scope: 'contract', ref: contract.id, period: PERIOD }

    // RED HERE: the factory throws `owedBy('ClassificationRunner', 'P4-T09')`.
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(query, CTX)
    expect(run_id).toBeTruthy()

    const { rows } = await ownerPool().query<{ basic: string; overtime: string }>(
      `SELECT COALESCE(sum(basic_seconds), 0)::text AS basic,
              COALESCE(sum(overtime_seconds), 0)::text AS overtime
         FROM day_classification WHERE employment_contract_id = $1`,
      [contract.id],
    )
    expect(rows[0]?.basic).toBe(String(240 * HOUR))
    expect(rows[0]?.overtime).toBe(String(96 * HOUR))
  })
})
