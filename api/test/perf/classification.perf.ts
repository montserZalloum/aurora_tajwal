import type { ClassificationSummaryQuery, RunClassificationQuery } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../src/kernel/iam/index.js'
import {
  createClassificationRunner,
  createClassificationRunsQueryService,
  createClassificationSummaryService,
} from '../../src/operations/classification/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  PERF_HEADCOUNT,
  PERF_PERIOD,
  seedPerfCohort,
  type PerfCohort,
} from '../fixtures/p2/perf-shutdown-456.js'
import { seedReasonCode } from '../fixtures/p0/index.js'
import { seedAttendanceMonthFixture, seedAttendanceRuleLayer } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * Phase-4 gate §4 (`gate.md:52-60`) — the classification budgets, measured against the
 * seeded shutdown department rather than assumed:
 *
 *   | Single-record reclassification (the grid edit path) | any seeded department | < 300 ms |
 *   | Department-month run                                | 456 × 31 = 14,136 records | < 20 s |
 *   | Person-day pass                                     | same                 | included |
 *   | Summary query                                       | same                 | < 600 ms |
 *
 * ## Which call each budget measures, and why
 *
 * `spec.md` §4 and §7 name the synchronous single-record path
 * `POST /classification/reclassify` (< 300 ms) as "the path phase 3's `PUT /attendance/{id}`
 * calls in-process". It is not a registered route: `classification.controller.ts`'s own
 * header says it ships FOUR routes (`run`, `summary`, `runs/{id}`, `midnight-ph/{id}/decide`)
 * and the phase-3 `PUT /attendance/{id}` handler
 * (`attendance/grid/manual-entry.controller.ts:62-69`) reaches
 * `createGridService().adjust(...)`, which — as of P4-FIX-12a — dispatches the classification
 * trigger synchronously (`attendance_change`, one record). **The route now triggers the
 * runner**, so the `http` case below times the REAL `PUT /attendance/{id}` over HTTP — the
 * budget row's own measurement point — and asserts a `classification_run` followed it. Timing
 * a `POST /classification/reclassify` would still measure a 404, which is exactly the vacuous
 * timing this file's own discipline forbids; the `http` case therefore asserts the run row
 * BEFORE it reads the clock, so neither a 404 nor a write that classified nothing can pass.
 * The runner-only case is retained as the in-process steady-state measurement at the REAL
 * service the route calls — `createClassificationRunner().reclassify(recordId, ctx)` — the
 * same way `atwil-496h.spec.ts` measures the runner.
 *
 * The department-month run, the person-day pass it performs in the same call, and the
 * server-side summary are all real service calls through the module's public factories.
 *
 * ## Correctness BEFORE the clock (PD-149 / R-15)
 *
 * `api/vitest.config.ts` excludes `test/perf/**` from `pnpm gate` (and this is `*.perf.ts`,
 * not `*.spec.ts`, so the ordinary `include` never collects it either). A timing-only
 * assertion would therefore pass forever against a stub. Every `it()` below asserts the
 * RESPONSE shape and the row counts/values first, then the elapsed time — and it checks the
 * database read-back independently of the service so a fast answer over fewer rows is caught.
 *
 * ## The dataset
 *
 * `seedPerfCohort()` (P2's own `perf-shutdown-456.ts:39`) is the single seeded source of the
 * 456-person shutdown cohort: 456 persons and contracts, `PERF_PERIOD = 2026-08`, and the
 * `SHD-12` pattern (12 h on the first 27 days, nothing declared after). This file composes
 * it with `seedAttendanceMonthFixture` (`p3/attendance-records.ts:558`) — one `unnest`
 * INSERT, never a loop — to add a whole month of `attendance_record` rows: 456 × 31 = 14,136
 * (the literal is pinned in its own `it()`). No new fixture file and no hand-rolled dataset.
 *
 * `test/perf-setup.ts` migrates once and truncates ONCE in its own `beforeAll`, then leaves
 * the database alone, so this file seeds everything in ONE `beforeAll` and all four `it()`s
 * share it, exactly as `matloob-recompute.perf.ts:61-63` and `grid.perf.ts:235-244` do.
 *
 * ## Ordering
 *
 * Tests run in declaration order in one fork. The single-record case runs first, while the
 * two records it touches are still unclassified, so it times the real insertion path; the
 * department run then finds those two rows unchanged (`input_hash`) and classifies the other
 * 14,134. The summary reads the state the run just produced.
 */

const HOUR = 3600
const DAYS_IN_MONTH = 31
/** 456 × 31 — gate.md §4's own literal, pinned beside the product so a fixture edit cannot drag it. */
const RECORDS = PERF_HEADCOUNT * DAYS_IN_MONTH
/** The `SHD-12` pattern's own shift length (perf-shutdown-456.ts:33-37). */
const SHUTDOWN_SECONDS_PER_DAY = 12 * HOUR

const SINGLE_RECLASSIFY_BUDGET_MS = 300
const DEPARTMENT_RUN_BUDGET_MS = 20_000
const SUMMARY_BUDGET_MS = 600

const CTX: WriteContext = {
  actorId: 'p4-t13',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t13-classification',
}

/** One raw `attendance_record` row this file edits (a read-back, not a fixture write). */
type PersistedRecord = { id: string; entry_date: string; payable_seconds: number; version: number }

async function recordsForDepartment(departmentId: string, limit: number): Promise<PersistedRecord[]> {
  const { rows } = await ownerPool().query<PersistedRecord>(
    `SELECT id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date, payable_seconds, version
       FROM attendance_record
      WHERE department_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2
      ORDER BY entry_date, employment_contract_id, id
      LIMIT $3`,
    [departmentId, PERF_PERIOD, limit],
  )
  return rows
}

/**
 * The database's own count for the seeded cohort, read independently of any service — the
 * "denominator, asserted before the timing" discipline (`matloob-recompute.perf.ts:85-92`).
 * Scoped to the cohort's contracts so a sibling perf file's fixtures cannot flatter it.
 */
async function dayRowCount(contractIds: readonly string[]): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = ANY($1::text[])`,
    [contractIds],
  )
  return Number(rows[0]?.n ?? '0')
}

async function personDayRowCount(personIds: readonly string[]): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM person_day_classification
      WHERE person_id = ANY($1::text[]) AND superseded_at IS NULL`,
    [personIds],
  )
  return Number(rows[0]?.n ?? '0')
}

function scopeContext(legalEntityId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'p4-t13',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: `${PERF_PERIOD}-${DAYS_IN_MONTH}`,
  }
}

describe(`phase-4 gate §4 · classification performance (${PERF_HEADCOUNT} × ${DAYS_IN_MONTH} = ${RECORDS})`, () => {
  let cohort: PerfCohort
  let legalEntityId: string
  let app: TestApp

  beforeAll(async () => {
    cohort = await seedPerfCohort()
    await seedAttendanceRuleLayer()
    // The active system set must be effective for the shutdown month or the runner throws
    // "no active system rule set for … on 2026-08-01" (runner.ts:1460) — the same one-line
    // fixture adjustment atwil-496h.spec.ts:59-61 performs for its own period.
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const { rows } = await ownerPool().query<{ id: string }>('SELECT default_legal_entity_id() AS id')
    legalEntityId = rows[0]!.id

    // ONE statement over `unnest` for the whole month (attendance-records.ts:530-540).
    const { recordCount } = await seedAttendanceMonthFixture({
      contractIds: cohort.contractIds,
      period: PERF_PERIOD,
      secondsPerDay: SHUTDOWN_SECONDS_PER_DAY,
    })
    expect(recordCount, 'seedAttendanceMonthFixture: one row per contract per day').toBe(RECORDS)

    // The real HTTP app, once — `cell-edit.perf.ts`'s own harness for timing this same route.
    app = await createTestApp()
  }, 600_000)

  afterAll(async () => {
    // The perf harness owns its pool lifecycle; `perf-setup.ts`'s own afterAll closes every
    // pool this file opened. The test app is this file's to close.
    await app?.close()
  })

  describe('golden numbers — pinned literally, not merely self-consistent (gate.md §4)', () => {
    it('456 × 31 is 14,136', () => {
      expect(RECORDS).toBe(14_136)
    })
  })

  it(`reclassifies one record end to end in under ${SINGLE_RECLASSIFY_BUDGET_MS} ms`, async () => {
    const runner = createClassificationRunner()
    const [warmUp, target] = await recordsForDepartment(cohort.departmentId, 2)
    expect(warmUp, 'the seeded month must contain at least two records').toBeDefined()
    expect(target, 'the seeded month must contain at least two records').toBeDefined()
    if (!warmUp || !target) return

    // Warm the resolver/compiler and the prepared statements on an untimed record: the
    // budget is the steady state the grid edit meets, not the first query after a cold start
    // (`matloob-recompute.perf.ts:66-70`).
    await runner.reclassify(warmUp.id, CTX)

    const started = performance.now()
    const result = await runner.reclassify(target.id, CTX)
    const elapsed = performance.now() - started

    console.log(`single-record reclassify: ${elapsed.toFixed(1)} ms`)

    // RESPONSE FIRST. The row the runner returned is the classified record, and its buckets
    // satisfy the identity the production CHECK enforces (spec §1.1).
    const row = result.day_classification
    expect(row.attendance_record_id).toBe(target.id)
    expect(row.actual_seconds, 'actual = the seeded payable_seconds, exactly').toBe(
      SHUTDOWN_SECONDS_PER_DAY,
    )
    expect(
      row.basic_seconds + row.overtime_seconds + row.rest_day_seconds + row.holiday_seconds,
      'BR-1: the buckets sum to actual — the CHECK the row passed on insert',
    ).toBe(row.actual_seconds)
    expect(typeof result.trace_id, 'CONVENTIONS §4: every classified row has a trace').toBe('string')

    // PERSISTED, not merely returned — read the row back by primary key, independently.
    const { rows: persisted } = await ownerPool().query<{
      actual_seconds: number
      basic_seconds: number
      attendance_record_id: string
    }>(
      `SELECT attendance_record_id, actual_seconds, basic_seconds
         FROM day_classification WHERE attendance_record_id = $1`,
      [target.id],
    )
    expect(persisted[0]?.attendance_record_id).toBe(target.id)
    expect(persisted[0]?.actual_seconds).toBe(SHUTDOWN_SECONDS_PER_DAY)
    expect(persisted[0]?.basic_seconds).toBeGreaterThan(0)

    expect(elapsed).toBeLessThan(SINGLE_RECLASSIFY_BUDGET_MS)
  }, 120_000)

  it(
    `the REAL PUT /attendance/{id} reclassifies the record and answers in under ${SINGLE_RECLASSIFY_BUDGET_MS} ms`,
    async () => {
      // The `attendance_correction` domain, not `attendance`: MA-2's reason rule
      // (`manual-write-rules.ts:459-473`, a file the R8 lane has in flight) accepts only a live
      // code of THIS domain for a manual write, and refuses the others with
      // «reason code is not a live attendance correction reason». Seeded through
      // `seedReasonCode` (p0/index.ts:393), never inlined.
      const reasonCodeId = await seedReasonCode({
        domain: 'attendance_correction',
        code: 'P4_FIX12A_PERF',
      })
      const { agent } = await app.asStaff()
      // The case above already classified records [0],[1]; use [2],[3] so this case times the
      // real insertion path through the route rather than a re-run of an already-classified row.
      const [, , warmUp, target] = await recordsForDepartment(cohort.departmentId, 4)
      expect(warmUp, 'the seeded month must contain at least four records').toBeDefined()
      expect(target, 'the seeded month must contain at least four records').toBeDefined()
      if (!warmUp || !target) return

      // PD-673 R4/R8 retired the hours-only `to_seconds` arm, and this case is measured on the
      // arm that SURVIVED it: the from-to re-time, which is still `PUT /attendance/{id}` and
      // still the route this file's header names. 08:00→22:00 is the 14 h this case has always
      // written, kept as an exact multiple of every ROUNDING_STEP_SECONDS.
      //
      // WHY NOT `POST /attendance/{id}/adjustments`, the endpoint R8 moved a payable target to:
      // that endpoint does NOT dispatch `attendance_change`. `attendanceRecordWriteHooks.run`
      // is called from `grid/manual-entry.service.ts:721/845/982` and from the paste, queue,
      // punch and offline paths — and from nowhere in `postAdjustment`
      // (`segments/conflict-resolution.service.ts:1173-1355`). A payable-target edit through it
      // therefore commits the hours and classifies NOTHING, which is the exact vacuity this
      // file's own header forbids, so this case would sit RED on a real product gap rather than
      // on a timing. REPORTED for the R8 endpoint, not worked around here: the assertion below
      // is the whole point of the case, so it is kept exactly as it was.
      const correctedSeconds = 14 * HOUR
      const restoreInClock = '22:00'
      const restoreOutClock = '10:00'
      const restoreEndsNextDay = false
      expect(
        correctedSeconds,
        '08:00→22:00 must stay an exact multiple of every ROUNDING_STEP_SECONDS',
      ).toBe(14 * HOUR)
      expect(
        12 * HOUR,
        'the restore 22:00→10:00+1d must be the shutdown day\'s own 12 h, exactly',
      ).toBe(SHUTDOWN_SECONDS_PER_DAY)
      try {
        const warmUpResponse = await agent.put(`/api/attendance/${warmUp.id}`).send({
          kind: 'discretion',
          in_at: '08:00',
          out_at: '22:00',
          ends_next_day: false,
          reason_code_id: reasonCodeId,
          note: 'تقدير معتمد',
          override_id: null,
          expected_version: warmUp.version,
        })
        expect(
          warmUpResponse.status,
          `warm-up PUT /attendance/{id} failed: ${warmUpResponse.text}`,
        ).toBe(200)

        const started = performance.now()
        const response = await agent.put(`/api/attendance/${target.id}`).send({
          kind: 'discretion',
          in_at: '08:00',
          out_at: '22:00',
          ends_next_day: false,
          reason_code_id: reasonCodeId,
          note: 'تقدير معتمد',
          override_id: null,
          expected_version: target.version,
        })
        const elapsed = performance.now() - started

        console.log(
          `single-record PUT /attendance/{id} -> persisted + reclassified: ${elapsed.toFixed(1)} ms`,
        )

        // CORRECTNESS BEFORE THE CLOCK (the file header's own discipline): the route must have
        // followed the write with a classification_run for THAT record, or the timing above is
        // vacuous — a fast 404 or a write that classified nothing must not pass.
        expect(response.status, `PUT /attendance/{id} failed: ${response.text}`).toBe(200)
        const { rows } = await ownerPool().query<{ n: string }>(
          `SELECT count(*)::text AS n FROM classification_run
            WHERE scope_ref = $1 AND trigger_kind = 'attendance_change' AND status = 'complete'`,
          [target.id],
        )
        expect(
          Number(rows[0]?.n ?? '0'),
          'the adjustment must be followed by a completed attendance_change classification_run for that record',
        ).toBe(1)
        const { rows: dayRows } = await ownerPool().query<{ n: string }>(
          'SELECT count(*)::text AS n FROM day_classification WHERE attendance_record_id = $1',
          [target.id],
        )
        expect(
          Number(dayRows[0]?.n ?? '0'),
          'the adjustment must leave a CURRENT day_classification row for the adjusted record',
        ).toBe(1)

        expect(elapsed).toBeLessThan(SINGLE_RECLASSIFY_BUDGET_MS)
      } finally {
        // RESTORE the seeded 12 h so the department-run and summary cases below still see the
        // dataset they were written against (the summary totals assert every record is 12 h).
        // In `finally`, so the restore also runs while this case is RED on the missing run.
        for (const record of [warmUp, target]) {
          // The version is RE-READ, not the one this case captured before the raise: a from-to
          // writes `manual_in_at`/`manual_out_at`, and both are in `attendance_record_touch()`'s
          // bump list (0301:320-326), so the raise moved this row to version 2. The retired
          // `to_seconds` arm is the one that did NOT move it (PD-156, `cell-edit.perf.ts`'s own
          // header) — which is why the pre-R8 restore could reuse the captured number.
          const { rows: currentRows } = await ownerPool().query<{ version: number }>(
            'SELECT version FROM attendance_record WHERE id = $1',
            [record.id],
          )
          // Back to the shutdown day's own 12 h. The restore starts where the raise ENDED
          // (22:00) and runs to 10:00 the next morning — `out_at` reading earlier than `in_at`
          // IS the next day, which is why `ends_next_day` stays false (it is the 24 h flag, for
          // EQUAL clocks) — so the two segments of this same person-day do not OVERLAP. 1151's
          // exclusion constraint refuses overlapping effective segments of one person, and the
          // raise's 08:00 start is already spent: a from-to cannot re-use it, because
          // `punch_pair_one_manual_per_person_start` (0300:370) holds one manual pair per start.
          const restored = await agent.put(`/api/attendance/${record.id}`).send({
            kind: 'discretion',
            in_at: restoreInClock,
            out_at: restoreOutClock,
            ends_next_day: restoreEndsNextDay,
            // The restore carries the same `attendance_correction` code as the raise above:
            // MA-2's reason rule (`manual-write-rules.ts:447-448`) ends `checkManualWrite`,
            // so it applies to a CUT as much as to a raise.
            reason_code_id: reasonCodeId,
            note: 'إعادة إلى يوم الإيقاف',
            override_id: null,
            expected_version: currentRows[0]!.version,
          })
          expect(restored.status, `restore PUT /attendance/{id} failed: ${restored.text}`).toBe(200)
        }
      }
    },
    300_000,
  )

  it(
    `classifies the shutdown department ${RECORDS} records (person-day pass included) in under ${DEPARTMENT_RUN_BUDGET_MS} ms`,
    async () => {
      const runner = createClassificationRunner()
      const query: RunClassificationQuery = {
        scope: 'department',
        ref: cohort.departmentId,
        period: PERF_PERIOD,
      }

      const started = performance.now()
      const { run_id } = await runner.run(query, CTX)
      const elapsed = performance.now() - started

      console.log(
        `department-month classification run (${RECORDS} records, person-day pass included): ${elapsed.toFixed(0)} ms`,
      )

      expect(run_id).toBeTruthy()

      // The persisted run row states what the run actually processed (INV-9's row count).
      const run = await createClassificationRunsQueryService().get(scopeContext(legalEntityId), run_id)
      expect(run.record_count, 'every seeded contract-day was selected').toBe(RECORDS)
      expect(run.halted_count, 'the shipped rule layer resolves for every cohort').toBe(0)
      expect(run.locked_skipped, 'NeverLocked skips none in phase 4').toBe(0)
      expect(
        run.changed_count + run.unchanged_count,
        'processed = changed + unchanged; the two reclassified records are the unchanged pair',
      ).toBe(RECORDS)

      // The database's own counts, independent of the run row and the services.
      expect(await dayRowCount(cohort.contractIds), 'one day row per contract-day').toBe(RECORDS)
      expect(
        await personDayRowCount(cohort.personIds),
        'the person-day pass ran in the same call: one CURRENT row per person-day (PD-347)',
      ).toBe(RECORDS)

      expect(elapsed).toBeLessThan(DEPARTMENT_RUN_BUDGET_MS)
    },
    300_000,
  )

  it(`summarises the department-month in under ${SUMMARY_BUDGET_MS} ms`, async () => {
    const query: ClassificationSummaryQuery = { department: cohort.departmentId, period: PERF_PERIOD }

    const started = performance.now()
    const summary = await createClassificationSummaryService().summary(
      scopeContext(legalEntityId),
      query,
    )
    const elapsed = performance.now() - started

    console.log(`department-month summary (${RECORDS} rows): ${elapsed.toFixed(0)} ms`)

    // SHAPE AND TOTALS FIRST. The service aggregates the full set, states the row count, and
    // returns one group per contract (spec §4, INV-9).
    expect(summary.total_row_count, 'the count of underlying day rows, not contract groups').toBe(
      RECORDS,
    )
    expect(summary.rows).toHaveLength(PERF_HEADCOUNT)

    const summedActual = summary.rows.reduce((sum, row) => sum + row.actual.seconds, 0)
    expect(summary.totals.actual.seconds, 'totals sum the groups').toBe(summedActual)
    expect(
      summary.totals.actual.seconds,
      'every seeded record is 12 h, so the whole month is 14,136 × 12 h',
    ).toBe(RECORDS * SHUTDOWN_SECONDS_PER_DAY)

    // An independent read of the same underlying rows, so a summary over a page is caught.
    const { rows } = await ownerPool().query<{ n: string; actual: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(actual_seconds), 0)::text AS actual
         FROM day_classification
        WHERE employment_contract_id = ANY($1::text[])`,
      [cohort.contractIds],
    )
    expect(Number(rows[0]?.n ?? '0')).toBe(RECORDS)
    expect(Number(rows[0]?.actual ?? '0')).toBe(summedActual)

    expect(elapsed).toBeLessThan(SUMMARY_BUDGET_MS)
  }, 120_000)
})
