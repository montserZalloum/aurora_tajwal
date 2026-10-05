import { describe, expect, it } from 'vitest'
import { seedOrgFixture, seedLookupsFixture, seedPersonFixture, seedContractFixture } from '../../fixtures/p1/index.js'
import { datesOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceMonthFixture } from '../../fixtures/p3/index.js'
import { createPersonDayClassificationService } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { GRID_CEMENTRA_OTHER } from '../../fixtures/p4/index.js'

/**
 * PD-673/PD-674 segment-backed D2 coverage. The two contracts contribute 8 h each per day;
 * R7 keeps their effective segments sequential, so the person-day classifier checks the real
 * interval union and reports zero overlap while preserving the 16 h statutory total.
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
  it('classifies 31 person-days of 16 h with 8 h statutory overtime, by a real time_overlap check', async () => {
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

    // PD-673 R1: these are COMPLETE SEGMENTS, not hours on a row. The shared month fixture
    // derives one 8 h segment per contract-day and SEQUENCES a second contract's derived window
    // after the first's, which is what R7 requires and what keeps `overlap_seconds` at 0.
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
      // Every input has effective segments, so these are values from the real interval check.
      expect(row.concurrency_check_kind).toBe('time_overlap')
      expect(row.summed_contract_seconds, 'both contracts are counted').toBe(16 * HOUR)
      expect(row.interval_union_seconds, "the two 8 h segments tile the day with no gap").toBe(16 * HOUR)
      expect(row.overlap_seconds, 'R7 — sequenced, so no minute is worked twice').toBe(0)
      expect(row.contributing_contract_ids.toSorted()).toEqual([contractA.id, contractB.id].toSorted())
      // Exactly 16 h is not OVER 16 h: the boundary stays strict, as spec §2.7 has it.
      expect(row.over_16h, 'over_16h is `>`, so 16 h itself is not over').toBe(false)
      expect(row.over_24h).toBe(false)
      statutoryOvertime += row.statutory_overtime_seconds
    }
    expect(statutoryOvertime).toBe(248 * HOUR)
  })
})
