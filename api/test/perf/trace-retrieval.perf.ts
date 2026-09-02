import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { createCompletenessChecker, createSeedCohortSource } from '../../src/kernel/rules/index.js'
import { createTraceStore } from '../../src/kernel/rules/index.js'
import { fixtureId, seedDraftRuleSet, seedTemplates, target } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'
import { RULE_KINDS, SCOPE_LEVELS } from '@tajwal/contracts'

/**
 * Phase-0 gate §4 — the two performance budgets, measured rather than assumed.
 *
 * These are excluded from `pnpm gate` and run by `pnpm perf`, because they need a
 * hundred thousand seeded rows and they measure wall-clock time, which is exactly
 * the sort of test that becomes flaky noise if it runs on every commit.
 *
 * Both budgets come from PRD §7.1 and both exist for the same reason: the answer to
 * "why this number?" has to be available while somebody is still asking. A trace you
 * can retrieve in ten seconds is a trace nobody retrieves, and a completeness check
 * that takes a minute is a check people learn to skip before activating.
 *
 * The trace budget is really a test of the PARTITION KEY. `resolution_trace` is
 * partitioned monthly and its id is a ULID whose time prefix is that key, so a
 * lookup that decodes the id reaches one partition. If the id ever stops carrying
 * its month — or the store stops using it — this test is what notices, because the
 * query silently degrades into a scan across every partition and still returns the
 * right answer.
 */

const TRACE_ROWS = 100_000
const TRACE_BUDGET_MS = 200
const COMPLETENESS_BUDGET_MS = 5_000

/** Crockford base32, as ULID uses. */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function ulidAt(atMs: number, seed: number): string {
  let time = ''
  let remaining = atMs
  for (let i = 9; i >= 0; i--) {
    time = B32[remaining % 32]! + time
    remaining = Math.floor(remaining / 32)
  }
  let random = ''
  let value = seed
  for (let i = 0; i < 16; i++) {
    random += B32[value % 32]!
    value = Math.floor(value / 32) + 7
  }
  return time + random
}

describe('phase-0 gate §4 · performance', () => {
  const sampled: string[] = []

  beforeAll(async () => {
    // 100k traces spread across twelve monthly partitions, generated rather than
    // committed — a hundred thousand rows of fixture in git is a repository nobody
    // can clone.
    const now = Date.now()
    const rows: string[] = []
    for (let i = 0; i < TRACE_ROWS; i++) {
      const monthsBack = i % 12
      const at = new Date(now)
      at.setUTCMonth(at.getUTCMonth() - monthsBack)
      const id = ulidAt(at.getTime(), i)
      if (i % 9_973 === 0) sampled.push(id)
      rows.push(
        [
          id,
          at.toISOString(),
          JSON.stringify({ person_id: `PERSON-${i % 650}`, site: `SITE-${i % 7}` }),
          JSON.stringify({ amount: '576.9230' }),
          JSON.stringify([{ kind: 'input', label: 'salary', from: 'contract', value: '600.0000' }]),
          `01RULESETPERF00000000000${i % 10}`,
          '1',
          '00000000000000000000000000',
        ].join('\t'),
      )
    }

    // Batched inserts rather than COPY: seeding is not what is being measured, and
    // an optional pg-copy-streams dependency would buy a few seconds at the cost of
    // a dependency the rest of the repo does not need.
    const client = await ownerPool().connect()
    try {
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500).map((r) => r.split('\t'))
        const values = batch
          .map(
            (_, n) =>
              `($${n * 8 + 1},$${n * 8 + 2},$${n * 8 + 3}::jsonb,$${n * 8 + 4}::jsonb,` +
              `$${n * 8 + 5}::jsonb,$${n * 8 + 6},$${n * 8 + 7}::int,$${n * 8 + 8})`,
          )
          .join(',')
        await client.query(
          `INSERT INTO resolution_trace (id, computed_at, subject_ref, produced_value, steps,
                                         rule_set_id, rule_set_version, legal_entity_id)
           VALUES ${values}`,
          batch.flat(),
        )
      }
    } finally {
      client.release()
    }
  }, 600_000)

  it(`retrieves a trace by id in under ${TRACE_BUDGET_MS} ms across ${TRACE_ROWS} rows`, async () => {
    const store = createTraceStore()
    // Warm the plan cache first: the budget is about the steady state a user meets,
    // not about the first query after a cold start.
    await store.get(sampled[0]!)

    const timings: number[] = []
    for (const id of sampled) {
      const started = performance.now()
      const trace = await store.get(id)
      timings.push(performance.now() - started)
      expect(trace, `trace ${id} should be retrievable`).toBeDefined()
    }

    const worst = Math.max(...timings)
    const median = [...timings].sort((a, b) => a - b)[Math.floor(timings.length / 2)]!
    console.log(
      `trace retrieval: median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms ` +
        `over ${timings.length} lookups against ${TRACE_ROWS} rows`,
    )
    expect(worst).toBeLessThan(TRACE_BUDGET_MS)
  }, 120_000)

  it(`runs the completeness check over the seed population in under ${COMPLETENESS_BUDGET_MS} ms`, async () => {
    const templates = await seedTemplates()
    const setId = fixtureId('SETPERF', 1)
    await seedDraftRuleSet({
      id: setId,
      name: 'perf baseline',
      // One system-scope rule per kind, so the check has a winner for every cohort
      // and is measuring the traversal rather than the error path.
      rules: RULE_KINDS.map((kind, index) => ({
        id: fixtureId(`RULEPERF${kind.replaceAll('_', '').slice(0, 8)}`, index + 1),
        kind,
        targeting: target('legal_entity', 'eq', 'TAJWAL'),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: templates.get(kind)!.id,
        parameters: {},
      })),
    })

    const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
    const started = performance.now()
    const report = await checker.check(setId, '2026-05', `perf-${randomUUID().slice(0, 8)}`)
    const elapsed = performance.now() - started

    console.log(
      `completeness: ${elapsed.toFixed(0)} ms over ${report.cohortCount} cohorts ` +
        `× ${RULE_KINDS.length} kinds`,
    )
    // The cohort count is asserted too: a check that got fast by enumerating fewer
    // cohorts has not got fast, it has stopped doing its job (third meeting §5.3).
    expect(report.cohortCount).toBeGreaterThan(100)
    expect(elapsed).toBeLessThan(COMPLETENESS_BUDGET_MS)
  }, 120_000)

  it('leaves the trace partitions balanced, so the budget was not measured on one month', async () => {
    // COUNT, not reltuples: reltuples is a planner estimate and reads 0 until
    // ANALYZE has run, which would have made this assertion pass for the wrong
    // reason on a freshly seeded database.
    const { rows } = await ownerPool().query<{ month: string; rows: string }>(
      `SELECT to_char(computed_at, 'YYYY-MM') AS month, count(*)::text AS rows
         FROM resolution_trace
        GROUP BY 1 ORDER BY 1`,
    )
    expect(rows.length, 'the rows should be spread across months, not piled into one').toBeGreaterThan(
      1,
    )
    const { rows: defaulted } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM resolution_trace_default',
    )
    expect(defaulted[0]?.count, 'nothing should have fallen into the default partition').toBe('0')
  })
})
