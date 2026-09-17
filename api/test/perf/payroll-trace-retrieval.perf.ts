import { beforeAll, describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../src/kernel/iam/index.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { createPayrollSlipReadService } from '../../src/money/payroll/run/reads.js'
import { ownerPool } from '../setup.js'
import { seedPayrollPerfMonth, type PayrollPerfCohort } from './seed-payroll.js'

/**
 * P5-T28 — the trace budget re-measured on the three-year table EXTENDED WITH PHASE-5
 * TRACES: PRD §7.1's «"Why this number?" trace retrieval | three-year trace table |
 * < 200 ms», through the phase-5 consumer `GET /payslips/{id}/trace`
 * (`createPayrollSlipReadService().trace()`, the service the route calls).
 *
 * WHY A SEPARATE FILE. `trace-retrieval.perf.ts` already seeds phase-0's `seedTemplates`
 * for its completeness case; the payroll rule layer seeds the SAME template rows through
 * `db/seed/templates.ts` (a different id, the same `(kind, code, template_version)` unique
 * key), and the two template loaders cannot share one database state. This file seeds the
 * three-year table FIRST (the generator `trace-retrieval.perf.ts:29-105` uses, copied
 * here so the phase-0 file stays untouched), then the payroll layer and a real run, and
 * times the payslip trace reader against the combined table.
 *
 * MEASURED (2026-09-17, solo lane, local PostgreSQL on `localhost:5433`,
 * `TEST_DATABASE_URL=…/tajwal_test_p5t28`): median **2.1 ms**, worst **4.3 ms** over 7
 * payslips against the 200 ms budget, on 100,000 generated traces + the run's own.
 */

const TRACE_ROWS = 100_000
const TRACE_BUDGET_MS = 200

/** Crockford base32, as ULID uses (phase-0's own generator). */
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

/** The scoped context a payslip read is served under (the default entity). */
function payslipScopeContext(legalEntityId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'p5-t28-payroll-trace',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: '2026-05-31',
  }
}

describe('phase-5 gate §4 · payslip trace retrieval on the three-year table', () => {
  let cohort: PayrollPerfCohort

  beforeAll(async () => {
    // The three-year table: 100k generated traces across twelve monthly partitions
    // (trace-retrieval.perf.ts:55-105, reproduced — seeding is not what is measured).
    const now = Date.now()
    const rows: string[] = []
    for (let i = 0; i < TRACE_ROWS; i++) {
      const monthsBack = i % 12
      const at = new Date(now)
      at.setUTCMonth(at.getUTCMonth() - monthsBack)
      const id = ulidAt(at.getTime(), i)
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

    // The phase-5 traces: a real payroll run's own `resolution_trace` rows, in the
    // current-month partition, on top of the three-year volume.
    cohort = await seedPayrollPerfMonth({ headcount: 24, prefix: 'P5TRC' })
    await createPayrollRunService().start(
      { department_id: cohort.departmentIds[0], year_month: cohort.period, version_kind: 'payment' },
      { actorId: 'p5-t28-payroll-trace', actorRole: 'system', realm: 'staff', requestId: 'p5-t28-payroll-trace' },
    )
  }, 900_000)

  it(`serves GET /payslips/{id}/trace in under ${TRACE_BUDGET_MS} ms`, async () => {
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip ORDER BY id LIMIT 8`,
    )
    expect(slips.length, 'the payroll run produced payslips').toBeGreaterThan(0)

    const service = createPayrollSlipReadService()
    const ctx = payslipScopeContext(cohort.legalEntityId)

    // Warm the plan cache on the first slip, then time the rest (the steady state a user
    // meets, not the first query after a cold start — phase 0's own rule).
    await service.trace(ctx, slips[0]!.id)

    const timings: number[] = []
    for (const slip of slips.slice(1)) {
      const started = performance.now()
      const trace = await service.trace(ctx, slip.id)
      timings.push(performance.now() - started)
      expect(trace.payslip_id).toBe(slip.id)
      expect(trace.lines.length, 'a payslip trace carries its lines').toBeGreaterThan(0)
      expect(
        trace.lines.some((line) => line.steps.length > 0),
        'at least one line carries its resolution steps',
      ).toBe(true)
    }

    const worst = Math.max(...timings)
    const median = [...timings].sort((a, b) => a - b)[Math.floor(timings.length / 2)]!
    console.log(
      `payslip trace retrieval: median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms ` +
        `over ${timings.length} payslips on the three-year table extended with phase-5 traces ` +
        `(${TRACE_ROWS} generated + the run's own)`,
    )
    expect(worst).toBeLessThan(TRACE_BUDGET_MS)
  }, 300_000)

  it('leaves the trace partitions balanced and the default partition empty', async () => {
    // The phase-0 balance assertion, re-read on the combined table: the payroll traces must
    // land in a real monthly partition, never the default.
    const { rows: defaulted } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM resolution_trace_default',
    )
    expect(defaulted[0]?.count, 'nothing falls into the default partition').toBe('0')
    const { rows: months } = await ownerPool().query<{ month: string }>(
      `SELECT DISTINCT to_char(computed_at, 'YYYY-MM') AS month FROM resolution_trace`,
    )
    expect(months.length, 'the rows stay spread across months').toBeGreaterThan(1)
  })
})
