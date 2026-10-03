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
 * ## THE `day_sum_only` PIN, CORRECTED POST-CUT-OVER (PD-673, 3 Oct)
 *
 * `day_sum_only` was the honest verdict when a record carried HOURS ONLY: with no instants,
 * `computeGroup` (`person-day.ts:786-819`) cannot subtract the minutes two contracts share, so
 * it sums the day and says so. R1 retired the hours-only record — migration 1156 sets
 * `segments_required_from = '2000-01-01'`, so no such row exists in any environment — and the
 * records this case seeds are now SEGMENT-backed. A timed row takes the real path:
 * `everyRowTimed` holds, so the verdict is **`time_overlap`**, and the engine computes the
 * overlap instead of assuming it.
 *
 * The MONEY IS UNCHANGED, and that is the point of this rewrite rather than an accident: R7
 * («effective segments of one person never overlap, ever») plus `punch_pair_effective_segments_do_not_overlap`
 * (1151) mean two contracts of one person on one day are SEQUENCED, so `overlap_seconds` is
 * 0 and `total = MAX(maxSingleContractSeconds, Σ − overlap) = 16 h` — the same figure the
 * day-sum produced. So the business behaviour the old pin protected is asserted here in its
 * post-cut-over form and is STRONGER, not weaker: both contracts' hours are counted
 * (`summed_contract_seconds = 16 h`), no minute is counted twice (`overlap_seconds = 0`), and
 * the two segments tile the day without a gap (`interval_union_seconds = 16 h`).
 *
 * The `day_sum_only` BRANCH is NOT deleted. It is still live for pre-cut-over rows, for a row
 * whose intervals are unreadable, and unconditionally on the identity-merge path
 * (`kernel/identity/merge/movers.ts:707`); removing it is WS-G's business, not this case's.
 * What this case now pins is that the branch is UNREACHABLE for a record that has segments:
 * the `day_sum_only` path returns `overlap_seconds = null`, so the `0` asserted below is what
 * the real overlap check produced, not a default.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPersonDayClassificationService().classify(…)` throws
 *   `owedBy('PersonDayClassificationService', 'P4-T08')`.
 * - **Reaches the writer.** T08's person-day pass; fixtures seed the two contracts and their
 *   month of 8 h records — never a person-day row.
 * - **Golden not from the SUT.** `api/test/fixtures/corpus/05-cementra-other/grid.json`:
 *   عتويل's two rows carry 248 h actual and 0 overtime each (16 h/day on the person).
 * - **Negative control is reachable.** `over_16h` stays `false` at exactly 16 h, so a `>=`
 *   would fail; and a `day_sum_only` verdict over segments would leave `overlap_seconds` null
 *   and be caught by the assertions below.
 * - **Pins sourced.** spec §2.7, `totals-only-day.json`, gate.md's D2 row (the `day_sum_only`
 *   cell is superseded by the correction above, and this file says which value replaced it).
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
      // Post-cut-over the verdict is the REAL overlap check, and the three columns that check
      // produces are what replaces the old `day_sum_only` pin (see the header). `day_sum_only`
      // returns nulls for the last two, so these are the assertions that say «the day-sum
      // fallback did not run» rather than merely «it would have given the same answer».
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
