import { beforeAll, describe, expect, it } from 'vitest'
import type pg from 'pg'
import { createBillingRunService } from '../../src/money/billing/index.js'
import { appPool } from '../../src/platform/db/pool.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { ownerPool } from '../setup.js'
import {
  BILLING_PERF_HEADCOUNT,
  BILLING_PERF_PERIOD,
  BILLING_PERF_RECORDS,
  seedBillingPerfCohort,
  type BillingPerfCohort,
} from './seed-billing-456.js'

/**
 * Phase-7 gate §4, spec §2.1 and PD-149 — measured in
 * `/Users/montaser/projects/corex-customers/tajwal-p7-work/wt-w3` with the local
 * `tajwal_test_p7w3perf` database. The set-based subject is one department, one full 31-day
 * month, 456 approved workers and 14,136 live phase-4 classifications. Every billing cell in
 * the contract's active price list is populated before the run.
 *
 * The timed call is the same inline `createBillingRunService().start()` the controller calls.
 * It is checked against the approved input count, persisted run counts, and line rows before
 * the <60-second budget is trusted (PD-149).
 */

const BUDGET_MS = 60_000

type QueryProfile = {
  sql: string
  values: unknown[] | undefined
  calls: number
  totalMs: number
}

function profileAppQueries(): { profiles: Map<string, QueryProfile>; stop: () => void } {
  const pool = appPool()
  const profiles = new Map<string, QueryProfile>()
  const wrapped = new WeakSet<pg.PoolClient>()
  const onAcquire = (client: pg.PoolClient) => {
    if (wrapped.has(client)) return
    wrapped.add(client)
    const original = client.query.bind(client) as (
      query: unknown,
      ...args: unknown[]
    ) => Promise<unknown>
    client.query = ((query: unknown, ...args: unknown[]) => {
      const queryConfig = typeof query === 'object' && query !== null ? query : undefined
      const sql = typeof query === 'string'
        ? query
        : queryConfig && 'text' in queryConfig && typeof queryConfig.text === 'string'
          ? queryConfig.text
          : undefined
      const values = queryConfig && 'values' in queryConfig && Array.isArray(queryConfig.values)
        ? queryConfig.values
        : Array.isArray(args[0])
          ? args[0]
          : undefined
      if (sql === undefined) return original(query, ...args)

      const key = sql.replace(/\s+/g, ' ').trim()
      const started = performance.now()
      const result = original(query, ...args)
      if (typeof result?.then !== 'function') return result
      return result.then((response) => {
        const profile = profiles.get(key) ?? { sql, values, calls: 0, totalMs: 0 }
        profile.calls += 1
        profile.totalMs += performance.now() - started
        profiles.set(key, profile)
        return response
      })
    }) as typeof client.query
  }
  pool.on('acquire', onAcquire)
  return { profiles, stop: () => pool.off('acquire', onAcquire) }
}

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p7-t18-billing-run-perf',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p7-t18-billing-run-perf',
}

type BillingRunCounts = {
  records: number
  lines_by_hour_class: Record<string, number>
  held: number
  no_rate: number
}

describe(`phase-7 gate §4 · billing run, one department of ${BILLING_PERF_HEADCOUNT} (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: BillingPerfCohort

  beforeAll(async () => {
    cohort = await seedBillingPerfCohort('P7BR456')
  }, 900_000)

  it('runs the inline department billing service over a complete month', async () => {
    expect(cohort.personIds).toHaveLength(BILLING_PERF_HEADCOUNT)
    expect(cohort.contractIds).toHaveLength(BILLING_PERF_HEADCOUNT)
    expect(cohort.records).toBe(BILLING_PERF_RECORDS)
    expect(cohort.classifiedRecords).toBe(BILLING_PERF_RECORDS)

    const departmentId = cohort.departmentIds[0]
    if (!departmentId) throw new Error('billing perf cohort has no department')
    const context = { ...CTX, legalEntityId: cohort.legalEntityId }
    const queryProfile = process.env.P7_PERF_PROFILE === 'explain' ? profileAppQueries() : undefined
    const started = performance.now()
    const response = await createBillingRunService().start(
      { scope: { department_id: departmentId }, period: BILLING_PERF_PERIOD },
      context,
    )
    const elapsed = performance.now() - started
    queryProfile?.stop()

    if (queryProfile) {
      const ranked = [...queryProfile.profiles.values()].sort((left, right) => right.totalMs - left.totalMs)
      for (const profile of ranked.slice(0, 8)) {
        // eslint-disable-next-line no-console
        console.log(
          `billing SQL profile: ${profile.calls} calls, ${profile.totalMs.toFixed(0)} ms cumulative: ` +
            profile.sql.replace(/\s+/g, ' ').trim().slice(0, 220),
        )
      }
      const dominantRead = ranked.find((profile) => /^\s*select\b/i.test(profile.sql))
      if (dominantRead) {
        const { rows: planRows } = await ownerPool().query<{ 'QUERY PLAN': string }>(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${dominantRead.sql}`,
          dominantRead.values,
        )
        // eslint-disable-next-line no-console
        console.log(
          `billing dominant SELECT EXPLAIN ANALYZE (${dominantRead.calls} calls, ` +
            `${dominantRead.totalMs.toFixed(0)} ms cumulative):\n` +
            planRows.map((row) => row['QUERY PLAN']).join('\n'),
        )
      }
    }

    expect(response.run_id).toBeTruthy()
    expect(response.job_id).toBeTruthy()
    const { rows: runRows } = await ownerPool().query<{
      status: string
      counts: BillingRunCounts
    }>('SELECT status, counts FROM billing_run WHERE id = $1', [response.run_id])
    const run = runRows[0]
    if (!run) throw new Error(`billing run ${response.run_id} was not persisted`)

    const { rows: lineRows } = await ownerPool().query<{
      lines: string
      covered_records: string
      held: string
      no_rate: string
    }>(
      `SELECT count(*)::text AS lines,
              count(DISTINCT attendance_record_id)::text AS covered_records,
              count(*) FILTER (WHERE status = 'held')::text AS held,
              count(*) FILTER (WHERE hold_reason = 'no_rate')::text AS no_rate
         FROM billing_line
        WHERE run_id = $1 AND source_kind = 'attendance' AND status <> 'void'`,
      [response.run_id],
    )
    const lineCounts = lineRows[0]!
    const lineCount = Number(lineCounts.lines)
    const reportedLineCount = Object.values(run.counts.lines_by_hour_class).reduce(
      (sum, count) => sum + count,
      0,
    )

    // PD-149: validate the service response and persisted output before the budget assertion.
    expect(run.status).toBe('complete')
    expect(run.counts.records).toBe(BILLING_PERF_RECORDS)
    expect(lineCount).toBeGreaterThan(0)
    expect(lineCount).toBe(reportedLineCount)
    expect(Number(lineCounts.covered_records)).toBe(BILLING_PERF_RECORDS)
    expect(Number(lineCounts.no_rate)).toBe(0)

    // eslint-disable-next-line no-console
    console.log(
      `billing run one department: ${elapsed.toFixed(0)} ms for ${BILLING_PERF_HEADCOUNT} workers × 31 days ` +
        `(${run.counts.records} approved records, ${lineCount} billing lines, ` +
        `${lineCounts.held} held, ${lineCounts.no_rate} no_rate)`,
    )
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
