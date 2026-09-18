import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clientSheetResponseSchema } from '@tajwal/contracts'
import { seedContractFixture, seedOrgFixture, seedPersonFixture, type OrgFixture } from '../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../fixtures/p3/index.js'
import { seedChainFixture, seedExternalRepOf } from '../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md` §4 / PRD §7.1 (line 2248): "Client-portal daily sheet, first paint | 456
 * rows | < 1.5 s". `api/test/perf/portal-sheet.perf.ts`, `@perf` (the `.perf.ts`
 * suffix + `include` glob in `vitest.perf.config.ts` — CONVENTIONS §5's own reading of
 * the tag: no test file anywhere carries a literal `@perf` string, `matloob-
 * recompute.perf.ts:34`).
 *
 * The idiom follows `perf/payroll-run-456.perf.ts` and `perf/settlement-assembly-456.
 * perf.ts`: a `beforeAll` cohort, CORRECTNESS asserted before the clock (the row count
 * first), the measured figure printed on every run. Unlike those two, the population
 * is NOT `fixtures/p2/perf-shutdown-456.ts`'s bulk `unnest` cohort — that builder dates
 * everyone from `PERF_FROM` (2026-08) with no chain, no client-rep session and no
 * `approval_chain`/`approval_station` rows, none of which this budget can measure
 * without. 456 persons through the ordinary fixture path (`seedPersonFixture` →
 * `seedContractFixture` → one shared `seedRosterCoverFixture` call → `seedAttendance
 * RecordFixture`) is slower to SEED than a bulk `unnest`, but it is the SUBJECT setup
 * (ORCHESTRATION §2.5 A), never the timed operation — only the `GET` call below is
 * inside the `performance.now()` window.
 *
 * RED (today): `PortalsModule` is `@Module({})` (P6-T02a) — `GET /portal/client/
 * sheets/daily` 404s, so the very first assertion (`status === 200`) fails before the
 * timing assertion is ever reached. The budget itself cannot be measured until P6-T10
 * lands `ClientPortalService.dailySheet`.
 */

const HEADCOUNT = 456
const BUDGET_MS = 1_500
const DATE = '2026-05-11'

describe(`phase-6 gate §4 (authored) · client-portal daily sheet, ${HEADCOUNT} rows (< ${BUDGET_MS} ms)`, () => {
  let app: TestApp
  let org: OrgFixture
  let recordIds: string[]

  beforeAll(async () => {
    app = await createTestApp()
    org = await seedOrgFixture({ n: 9_456 })
    await seedChainFixture({
      scopeKind: 'department',
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: true,
    })

    const contractIds: string[] = []
    const seeded: string[] = []
    for (let i = 1; i <= HEADCOUNT; i += 1) {
      const person = await seedPersonFixture({ n: 900_000 + i, nameAr: `عامل الأداء ${i}` })
      // `n` MUST be passed: seedContractFixture's own id is `fixtureId('EMPC', n)`
      // (fixtures/p1/index.ts:848) and defaults to `n = 1` when omitted — every one
      // of the 456 calls would derive the SAME contract id and collide on
      // `employment_contract_pkey` from the second iteration on (found by running
      // this file: it failed at 426ms with exactly that error).
      const contract = await seedContractFixture({
        n: 900_000 + i,
        personId: person.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
      })
      contractIds.push(contract.id)
    }
    // ONE roster-cover call for all 456 contracts (seedRosterCoverFixture takes the
    // whole array in one statement — perf/seed-attendance.ts's own idiom), not 456.
    await seedRosterCoverFixture({ contractIds, period: DATE.slice(0, 7), hours: 8, restWeekdays: [] })

    for (const contractId of contractIds) {
      const record = await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId: org.openDepartmentId,
        entryDate: DATE,
        payableSeconds: 8 * 3600,
        deviceSeconds: 8 * 3600,
        status: 'captured',
      })
      seeded.push(record.id)
    }
    recordIds = seeded
  }, 900_000)

  afterAll(async () => {
    await app?.close()
  }, 120_000)

  it(`serves ${HEADCOUNT} rows in under ${BUDGET_MS} ms`, async () => {
    expect(recordIds, 'the seeded population').toHaveLength(HEADCOUNT)

    const rep = await seedExternalRepOf(app, {
      clientId: org.clientId,
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })

    const started = performance.now()
    const response = await rep.agent.get(
      `/api/portal/client/sheets/daily?department_id=${org.openDepartmentId}&date=${DATE}`,
    )
    const elapsed = performance.now() - started

    // eslint-disable-next-line no-console
    console.log(`client-portal daily sheet: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} rows`)

    expect(response.status, `daily sheet answered ${response.status}`).toBe(200)
    const parsed = clientSheetResponseSchema.parse(response.body)

    // CORRECTNESS BEFORE THE CLOCK (PD-149/R-15's reasoning, restated here): the row
    // count is asserted first, so a fast answer over fewer rows is caught by the
    // count, never by the clock.
    expect(parsed.rows).toHaveLength(HEADCOUNT)
    expect(new Set(parsed.rows.map((r) => r.attendance_record_id))).toEqual(new Set(recordIds))

    expect(elapsed, `budget is ${BUDGET_MS} ms`).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
