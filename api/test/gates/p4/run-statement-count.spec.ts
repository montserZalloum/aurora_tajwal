import pg from 'pg'
import type { RunClassificationQuery } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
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
 * P4-FIX-15 — the department-month run is SET-ORIENTED in its writes, not only in its reads.
 *
 * ## Why a statement count and not a stopwatch
 *
 * `gate.md` §4 budgets the department-month run at 20 s over 14,136 records, and
 * `test/perf/classification.perf.ts` measures it. On 16 Sep 2026 the same tree measured
 * 17.8 s on one machine state and 32–36 s on another (`docs/handoffs/2026-09-16-p4-t14-gate-rerun.md`,
 * «Performance and its limit»). The statement log explains the spread: the run issued
 * **87,328 statements** for 14,136 records — six per record (the coverage reader's legal-entity
 * gate and covering-authorisation reads, the trace insert, the audit writer's `is_sensitive`
 * lookup, the `day_classification` insert and its `audit_event`) — of which the server spent
 * 3 s executing; the rest was round trips at 0.13–0.27 ms each. A budget that is 85 % network
 * latency measures the machine, not the runner. P4-T13 already made the READS set-oriented
 * (`loadRunInputs`, `lockDayRows`, `classifyMany`); this file pins the same shape for the
 * writes, so the wall-clock budget stops depending on where the database lives.
 *
 * ## What it pins
 *
 * A run over 2 contracts × 31 days = 62 records issues FEWER statements than it has records,
 * and doubling the records adds at most a handful of statements. The run keeps its reads,
 * person-day overlap reconciliation, sheet re-check and persisted rows/traces/audit events
 * set-oriented; this counter catches a future per-record round trip in any of those paths. The counter is
 * `pg.Client.prototype.query` — every statement the pool and every transaction issue goes
 * through it (`platform/db/tx.ts` wraps a pool client; `appPool()` is a `pg.Pool`), so the
 * count is the wire's, not a service's self-report. Nothing here asserts a time.
 *
 * ## §2.5 A
 *
 * - **Red for the right reason.** The run completes today; only the counts fail, with the
 *   measured number in the message.
 * - **Reaches the writer.** The rows, traces and audit events are asserted from the database
 *   after the run — one `day_classification`, one `resolution_trace` and one `audit_event`
 *   (`entity_type = 'day_classification'`, `action = 'create'`) per record — so a batch that
 *   drops the audit spine to hit the count fails.
 * - **Golden not from the SUT.** 62 = 2 × 31 (May has 31 days); the bounds are this header's.
 * - **Pins sourced.** gate §4; the 16 Sep handoff; spec §2.7 (every write audited); P4-T13.
 */

const PERIOD = '2026-05'
const DAYS = 31
const HOUR = 3600

const CTX: WriteContext = {
  actorId: 'p4-fix-15',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-fix-15-statement-count',
}

type World = { departmentId: string; contractIds: string[]; recordCount: number }

async function seedWorld(contracts: number): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const contractIds: string[] = []
  for (let n = 1; n <= contracts; n += 1) {
    const person = await seedPersonFixture({ n })
    const contract = await seedContractFixture({
      n,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    contractIds.push(contract.id)
  }
  await seedRosterCoverFixture({ contractIds, period: PERIOD, hours: 8 })
  const { recordCount } = await seedAttendanceMonthFixture({
    contractIds,
    period: PERIOD,
    secondsPerDay: 10 * HOUR,
  })
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  return { departmentId: org.openDepartmentId, contractIds, recordCount }
}

/** Every statement any pool client issues while `work` runs — the wire's count. */
async function countStatements<T>(work: () => Promise<T>): Promise<{ result: T; statements: number }> {
  const original = pg.Client.prototype.query
  let statements = 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pg.Client.prototype.query = function patched(this: pg.Client, ...args: any[]) {
    statements += 1
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any
    return (original as any).apply(this, args)
  } as typeof original
  try {
    const result = await work()
    return { result, statements }
  } finally {
    pg.Client.prototype.query = original
  }
}

async function runDepartment(world: World): Promise<{ runId: string; statements: number }> {
  const query: RunClassificationQuery = { scope: 'department', ref: world.departmentId, period: PERIOD }
  const { result, statements } = await countStatements(() => createClassificationRunner().run(query, CTX))
  return { runId: result.run_id, statements }
}

async function count(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(sql, [...values])
  return Number(rows[0]?.n ?? '0')
}

async function assertSpineIntact(world: World, runId: string): Promise<void> {
  expect(
    await count(`SELECT count(*)::text AS n FROM day_classification WHERE computed_by_run_id = $1`, [runId]),
    'one day_classification row per record, stamped with this run',
  ).toBe(world.recordCount)
  expect(
    await count(
      `SELECT count(DISTINCT trace_id)::text AS n FROM day_classification WHERE computed_by_run_id = $1
          AND trace_id IN (SELECT id FROM resolution_trace)`,
      [runId],
    ),
    'one persisted resolution_trace per row, referenced by the row',
  ).toBe(world.recordCount)
  expect(
    await count(
      `SELECT count(*)::text AS n FROM audit_event
        WHERE entity_type = 'day_classification' AND action = 'create'
          AND entity_id IN (SELECT id FROM day_classification WHERE computed_by_run_id = $1)`,
      [runId],
    ),
    'one audit_event per day_classification row (spec §2.7) — the batch keeps the spine',
  ).toBe(world.recordCount)
  expect(
    await count(`SELECT record_count::text AS n FROM classification_run WHERE id = $1`, [runId]),
    'the run row counts every seeded record',
  ).toBe(world.recordCount)
}

/** Shared between the two sequential cases below; the harness truncates between them. */
const measured: { statements: number; records: number }[] = []

describe('run-statement-count · the classification run is set-oriented (P4-FIX-15)', () => {
  it('a 1 × 31 department-month run keeps the audit spine (control for the scaling case)', async () => {
    const world = await seedWorld(1)
    expect(world.recordCount, '1 contract × 31 days').toBe(DAYS)
    const { runId, statements } = await runDepartment(world)
    await assertSpineIntact(world, runId)
    measured.push({ statements, records: world.recordCount })
  }, 120_000)

  it('a 2 × 31 department-month run issues fewer statements than it has records', async () => {
    const world = await seedWorld(2)
    expect(world.recordCount, '2 contracts × 31 days').toBe(2 * DAYS)

    const { runId, statements } = await runDepartment(world)
    await assertSpineIntact(world, runId)
    measured.push({ statements, records: world.recordCount })

    expect(
      statements,
      `the run issued ${statements} statements for ${world.recordCount} records — a classification, person-day, workflow or persistence path still has per-record round trips`,
    ).toBeLessThan(world.recordCount)
  }, 120_000)

  it('doubling the records adds a bounded number of statements, not one per record', () => {
    const [small, large] = measured
    expect(small, 'the 1 × 31 run measured first').toBeDefined()
    expect(large, 'the 2 × 31 run measured second').toBeDefined()
    const added = large!.statements - small!.statements
    expect(
      added,
      `${large!.records - small!.records} more records cost ${added} more statements (${small!.statements} → ${large!.statements}) — a per-record round trip remains in the run`,
    ).toBeLessThanOrEqual(8)
  })
})
