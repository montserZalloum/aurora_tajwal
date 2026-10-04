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
import { seedAttendanceMonthFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2, `gates/p4/atwil-496h.spec.ts`:
 *
 *   > the gate's named case end to end through the runner (not the pure function): two
 *   > contracts, 31 days, 8 h each ⇒ 0 contract-OT on 62 rows **and** 31 person-day rows with
 *   > 8 h statutory overtime each.
 *
 * OWNERSHIP (ORCHESTRATION §2.5 A). `gate.md` says **through the runner**, so this file is a
 * P4-T09 test and is red on `createClassificationRunner()`. `tasks.md`'s T08 row currently
 * names `atwil-496h` too; **this file reports that mapping as needing correction** (the doc is
 * not edited here). T08's direct coverage is `person-day-layer.spec.ts` and `d2-*.spec.ts`,
 * which call `createPersonDayClassificationService()` on pre-existing day rows. Here NOTHING
 * pre-writes a `day_classification` row: the runner produces the 62 contract-day rows AND the
 * 31 person-day rows from the seeded attendance records.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createClassificationRunner()` throws
 *   `owedBy('ClassificationRunner', 'P4-T09')`.
 * - **Reaches the writer.** The runner writes `day_classification` and (through T08)
 *   `person_day_classification`; the fixture seeds only the two contracts and their month of
 *   8 h attendance records.
 * - **Golden not from the SUT.** `05-cementra-other/grid.json`: عتويل's two 248 h rows with
 *   zero overtime; spec §2.7's 8 h × 31 statutory figure.
 * - **Negative control is reachable.** 16 h is NOT > 16 h; every seeded record has an effective
 *   segment, so the interval union and zero overlap are checked from real clocks.
 * - **Pins sourced.** spec §2.7 (FR-EMP-16, PRD §5.4.4–5.4.5), gate.md's `atwil-496h` row.
 * - **Tenancy probe: N/A.** In-process runner, no route.
 */

const HOUR = 3600
const PERIOD = '2026-05'

const CTX: WriteContext = {
  actorId: 'p4-t09',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t09-atwil-496h',
}

describe('atwil-496h · two contracts of 8 h/day through the runner', () => {
  it('the runner writes 62 contract-day rows with 0 OT and 31 person-days with 8 h statutory OT', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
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
    // The SUBJECT records: two 8 h contracts on every day, no punch times (Cementra totals-only).
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: [contractA.id, contractB.id],
      period: PERIOD,
      secondsPerDay: 8 * HOUR,
      payable: true,
    })
    expect(recordCount).toBe(62)
    const { rows: before } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE person_id = $1`,
      [person.id],
    )
    expect(before[0]?.n, 'no day row is pre-written — the runner is the writer').toBe('0')

    const query: RunClassificationQuery = { scope: 'person', ref: person.id, period: PERIOD }

    // RED HERE: the factory throws `owedBy('ClassificationRunner', 'P4-T09')`.
    const runner = createClassificationRunner()
    const { run_id } = await runner.run(query, CTX)
    expect(run_id).toBeTruthy()

    const { rows: dayRows } = await ownerPool().query<{ n: string; overtime: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(overtime_seconds), 0)::text AS overtime
         FROM day_classification WHERE person_id = $1`,
      [person.id],
    )
    expect(dayRows[0]?.n).toBe('62')
    expect(dayRows[0]?.overtime).toBe('0')

    const { rows: personDays } = await ownerPool().query<{
      n: string
      statutory: string
      kind: string
      over16: boolean
    }>(
      `SELECT count(*)::text AS n, COALESCE(sum(statutory_overtime_seconds), 0)::text AS statutory,
              min(concurrency_check_kind) AS kind, bool_or(over_16h) AS over16
         FROM person_day_classification
        WHERE person_id = $1 AND superseded_at IS NULL`,
      [person.id],
    )
    expect(personDays[0]?.n).toBe('31')
    expect(personDays[0]?.statutory).toBe(String(248 * HOUR))
    expect(personDays[0]?.over16, '16 h is not > 16 h').toBe(false)
    // PD-673 R1 + PD-198/PD-240/PD-661 L4: every attended day is segment-backed since the
    // cut-over (2000-01-01), so the person-day layer always runs the interval check. The day-sum
    // fallback is legacy-only and unreachable for any row the product can now write; it stays in
    // the code until WS-G drops it, so nothing here is asserting the branch is gone.
    expect(personDays[0]?.kind).toBe('time_overlap')
  })
})
