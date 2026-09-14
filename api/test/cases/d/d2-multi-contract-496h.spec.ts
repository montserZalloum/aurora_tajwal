import { describe, expect, it } from 'vitest'
import { seedOrgFixture, seedLookupsFixture, seedPersonFixture, seedContractFixture } from '../../fixtures/p1/index.js'
import { datesOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceMonthFixture } from '../../fixtures/p3/index.js'
import { createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { GRID_CEMENTRA_OTHER } from '../../fixtures/p4/index.js'

/**
 * `gate.md` §2, `cases/d/d2-multi-contract-496h.spec.ts` (D2):
 *
 *   > النجار (Cementra-other May) and عتويل (two contracts): per-contract overtime 0 on each
 *   > row; `person_day_classification.total = 16 h` per day, `statutory_overtime = 8 h` per
 *   > day, **248 h** for the month, `concurrency_check_kind = day_sum_only`.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPersonDayClassificationService().classify(…)` throws
 *   `owedBy('PersonDayClassificationService', 'P4-T08')`.
 * - **Reaches the writer.** T08's person-day pass; fixtures seed the two contracts and their
 *   month of 8 h records — never a person-day row.
 * - **Golden not from the SUT.** `api/test/fixtures/corpus/05-cementra-other/grid.json`:
 *   عتويل's two rows carry 248 h actual and 0 overtime each (16 h/day on the person).
 * - **Negative control is reachable.** `day_sum_only` fails a service that claimed a
 *   `time_overlap` check on records with no times; 16 h fails an `over_16h` that used `>=`.
 * - **Pins sourced.** spec §2.7, `totals-only-day.json`, gate.md's D2 row.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const DAYS = datesOf(PERIOD)

const CTX: WriteContext = {
  actorId: 'p4-t08',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t08-d2',
}

/** The corpus evidence: two rows, 248 h each, and the engine's own zero overtime. */
function assertGridEvidence(): void {
  const rows = GRID_CEMENTRA_OTHER.rows.filter((row) => row.person.startsWith('عتويل علي سالم'))
  expect(rows.map((row) => row.expected_totals.actual)).toEqual([248, 248])
  expect(rows.map((row) => row.expected_totals.overtime)).toEqual([0, 0])
}

describe('D2 · two 8 h contracts, 0 contract overtime, 8 h person-day statutory overtime', () => {
  it('classifies 31 person-days of 16 h with 8 h statutory overtime and day_sum_only', async () => {
    assertGridEvidence()

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 1, nameAr: 'عتويل علي سالم' })
    const contractA = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      attendanceType: 'شهري',
    })
    const contractB = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
      gradeId: lookups.gradeIds[1],
      attendanceType: 'شهري',
    })
    await seedRosterCoverFixture({ contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8 })

    // Cementra records daily totals with no times (spec §2.1): one bulk month, 8 h a day.
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: [contractA.id, contractB.id],
      period: PERIOD,
      secondsPerDay: 8 * HOUR,
      payable: true,
    })
    expect(recordCount).toBe(62)

    await ownerPool().query(
      `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
       VALUES ('RS-P4-D2', default_legal_entity_id(), 'p4 d2', 'system', 'draft', 1, 'fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
       VALUES ('CRUN-P4-D2', default_legal_entity_id(), 'person', $1, $2, 'manual',
               'running', 'RS-P4-D2')`,
      [person.id, PERIOD],
    )
    await ownerPool().query(
      `INSERT INTO day_classification
         (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
          roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
          rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
          unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
          rule_set_version, trace_id, classification_source, standard_day_applied,
          qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
          computed_by_run_id)
       SELECT 'DC-D2-' || ar.id, default_legal_entity_id(), ar.id, ar.employment_contract_id,
              ar.person_id, ar.entry_date, 28800, 'work', ar.payable_seconds, ar.payable_seconds,
              0, 0, 0, 0, 0, 0, false, NULL, 'RS-P4-D2', 1, NULL, 'roster_comparison', false,
              true, '{}'::jsonb, NULL, 'p4-d2-' || ar.id, 'CRUN-P4-D2'
         FROM attendance_record ar
        WHERE ar.employment_contract_id IN ($1, $2)`,
      [contractA.id, contractB.id],
    )

    const { rows: dayRows } = await ownerPool().query<{ n: string; overtime: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(overtime_seconds), 0)::text AS overtime
         FROM day_classification WHERE person_id = $1`,
      [person.id],
    )
    expect(dayRows[0]?.n, '62 classified contract-days').toBe('62')
    expect(dayRows[0]?.overtime, '0 contract overtime on every row').toBe('0')

    // RED HERE: the factory throws `owedBy('PersonDayClassificationService', 'P4-T08')`.
    const service = createPersonDayClassificationService()
    let statutoryOvertime = 0
    for (const date of DAYS) {
      const row = await service.classify(
        { personId: person.id, entryDate: date, statutoryDaySeconds: 8 * HOUR },
        CTX,
      )
      expect(row.total_actual_seconds).toBe(16 * HOUR)
      expect(row.statutory_basic_seconds).toBe(8 * HOUR)
      expect(row.statutory_overtime_seconds).toBe(8 * HOUR)
      expect(row.contract_count).toBe(2)
      expect(row.concurrency_check_kind).toBe('day_sum_only')
      statutoryOvertime += row.statutory_overtime_seconds
    }
    expect(statutoryOvertime).toBe(248 * HOUR)
  })
})
