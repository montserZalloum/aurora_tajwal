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
import {
  seedAssignmentFixture,
  seedPatternFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { GRID_JPMC_SHADEEH, dayBucketSums, type GridRow } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `cases/d/d3-jpmc-deleted-ot-link.spec.ts` (D3):
 *
 *   > the 7 monthly rows classify to **385.5 h** of overtime in total (the hours the file
 *   > dropped); قصي's day grid yields 6 h overtime + 27 h rest-day and nothing in this module
 *   > can produce the file's hand-typed 27/0; the corpus's `AR = FALSE` rows are
 *   > unrepresentable.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationRunner()` throws
 *   `owedBy('ClassificationRunner', 'P4-T09')`.
 * - **Reaches the writer.** The runner writes the day rows; the fixtures seed the seven
 *   subjects (contracts, the corpus roster per row, the month of records).
 * - **Golden not from the SUT.** `07-jpmc-shadeeh/grid.json`: the seven rows whose SALARY
 *   `AN` cell is BLANK (`cell_kinds.overtime === 'blank'`) and their per-day Over_1 cells.
 * - **Negative control is reachable.** قصي's file-side 27 typed into `AN` is a CONSTANT the
 *   engine's own 6 h contradicts, so a runner that copied the salary cell cannot match 385.5.
 * - **Pins sourced.** gate.md's D3 row; fixture `cell_kinds` / `continuity_flag`.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const PERIOD = '2026-07'
const PERIOD_START = '2026-07-01'
const PERIOD_END = '2026-08-01'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-d3',
}

/** The seven شهري rows whose SALARY overtime link was deleted (D3's selection criterion). */
function droppedRows(): GridRow[] {
  return GRID_JPMC_SHADEEH.rows.filter(
    (row) => row.attendance_type === 'شهري' && row.salary_row.cell_kinds.overtime === 'blank',
  )
}

function daysOf(row: GridRow): DaySpec[] {
  return row.days.map((day) => ({
    date: day.date,
    day_kind: day.roster_kind,
    seconds: day.roster_kind === 'rest' ? 0 : (day.roster_hours ?? 0) * HOUR,
    shift_type_id: null,
  }))
}

type RecordTuple = { contractId: string; personId: string; siteId: string; departmentId: string; date: string; seconds: number }

async function bulkSeedRecords(records: readonly RecordTuple[]): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    // PD-673 R1: the DEVICE segment behind each of these rows, in the same transaction and on
    // the same fixed 20:00 window the shared fixture derives. The rows are 'آلي', so the
    // machine's pairing is what stands behind them, and
    // `attendance_record_has_effective_segment` (1150:342-375) refuses a record with no
    // effective pair at COMMIT once WS-F's cut-over date is set. `g.sec` is the pair's own
    // duration, so the record's `device_seconds` (below) is R3's Σ and cannot drift from it.
    await client.query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, confidence,
          person_id, employment_contract_id, created_by)
       SELECT 'PPRF-' || g.contract || '-' || g.d,
              (g.d || 'T20:00:00+03:00')::timestamptz - make_interval(secs => g.sec),
              (g.d || 'T20:00:00+03:00')::timestamptz, g.d::date, g.sec,
              'state_machine', 'device', 'machine', g.person, g.contract, 'fixture'
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[])
                AS g(contract, person, site, dept, d, sec)
       ON CONFLICT (id) DO NOTHING`,
      [
        records.map((r) => r.contractId),
        records.map((r) => r.personId),
        records.map((r) => r.siteId),
        records.map((r) => r.departmentId),
        records.map((r) => r.date),
        records.map((r) => r.seconds),
      ],
    )
    await client.query(
      `INSERT INTO attendance_record
         (id, person_id, employment_contract_id, site_id, department_id, entry_date,
          device_seconds, payable_seconds, source_flag, billable, times_unknown,
          captured_at, created_by)
       SELECT 'ATRF-' || g.contract || '-' || g.d, g.person, g.contract, g.site, g.dept, g.d::date, g.sec, g.sec,
              'آلي', true, false, (g.d || 'T20:00:00+03:00')::timestamptz, 'fixture'
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[])
                AS g(contract, person, site, dept, d, sec)
       ON CONFLICT (person_id, employment_contract_id, entry_date) DO NOTHING`,
      [
        records.map((r) => r.contractId),
        records.map((r) => r.personId),
        records.map((r) => r.siteId),
        records.map((r) => r.departmentId),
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

describe('D3 · the seven deleted-link rows hold 385.5 h of engine overtime', () => {
  it('the corpus pins the golden: 385.5 h across the seven rows and قصي’s 6/27 engine split', () => {
    const dropped = droppedRows()
    expect(dropped.map((row) => row.row)).toEqual([29, 34, 35, 36, 37, 47, 54])
    const fromDays = dropped.reduce((sum, row) => sum + dayBucketSums(row).overtime, 0)
    expect(fromDays).toBe(385.5)

    const qusi = GRID_JPMC_SHADEEH.rows.find((row) => row.person === 'قصي جمال محمد الشوامره')!
    expect(qusi.expected_totals.overtime).toBe(6)
    expect(qusi.expected_totals.rest_day).toBe(27)
    expect(qusi.salary_row.cell_kinds.overtime).toBe('constant')
    expect(qusi.salary_row.overtime).toBe(27)
    const flagged = GRID_JPMC_SHADEEH.rows.filter((row) => row.salary_row.continuity_flag === false)
    expect(flagged.map((row) => row.row)).toEqual([29, 34, 35, 36, 37, 47, 48, 54])
  })

  it('a department-scope run classifies the seven subjects to 385.5 h overtime', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const dropped = droppedRows()
    const records: RecordTuple[] = []
    const contractIds: string[] = []

    for (const [index, row] of dropped.entries()) {
      const person = await seedPersonFixture({ n: index + 1, nameAr: row.person })
      const contract = await seedContractFixture({
        n: index + 1,
        personId: person.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[index % 2],
        gradeId: lookups.gradeIds[index % 3],
        attendanceType: 'شهري',
      })
      contractIds.push(contract.id)

      // The roster comes from the ROW's own day cells — the subject of the classification.
      const pattern = await seedPatternFixture({
        id: `PTRN-D3-${row.row}`,
        code: `D3-${row.row}`,
        nameAr: `نمط ${row.row}`,
        siteId: org.siteId,
        days: daysOf(row),
      })
      await seedAssignmentFixture({
        id: `ASGN-D3-${row.row}`,
        employmentContractId: contract.id,
        rosterPatternId: pattern.id,
        validFrom: PERIOD_START,
        validTo: PERIOD_END,
      })

      for (const day of row.days) {
        if (day.actual_hours === null) continue
        records.push({
          contractId: contract.id,
          personId: person.id,
          siteId: org.siteId,
          departmentId: org.openDepartmentId,
          date: day.date,
          seconds: day.actual_hours * HOUR,
        })
      }
    }
    await bulkSeedRecords(records)

    const query: RunClassificationQuery = {
      scope: 'department',
      ref: org.openDepartmentId,
      period: PERIOD,
    }

    // RED HERE: the factory throws `owedBy('ClassificationRunner', 'P4-T09')`.
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(query, CTX)
    expect(run_id).toBeTruthy()

    const { rows } = await ownerPool().query<{ overtime: string }>(
      `SELECT COALESCE(sum(overtime_seconds), 0)::text AS overtime
         FROM day_classification WHERE employment_contract_id = ANY($1::text[])`,
      [contractIds],
    )
    expect(rows[0]?.overtime).toBe(String(385.5 * HOUR))
  })
})
