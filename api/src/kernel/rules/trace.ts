import type { ResolutionTrace, ResolutionTraceStep } from '@tajwal/contracts'
import type pg from 'pg'
import { decodeTime, ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'
import type { TraceInsert, TraceStore } from './index.js'

/**
 * The trace store (PRD §4.5, spec §2.3). Not logging: a first-class, queryable,
 * retained structure — the answer to "why this number?" has to survive the run that
 * produced it, because the question is usually asked a month later by someone
 * holding a payslip.
 *
 * `resolution_trace` is partitioned monthly on `computed_at` and append-only by
 * grant (migration 0006). The id is a ULID whose time prefix IS the row's
 * `computed_at`, so `get()` can decode the id, aim at the one monthly partition the
 * row can live in, and never touch the other twenty-four (spec §2.3: GET
 * /traces/{id} reaches one partition, < 200 ms over 100k seeded rows).
 */

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when there is one (tx.ts), the app pool otherwise. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

type TraceRow = {
  id: string
  subject_ref: Record<string, unknown>
  produced_value: unknown
  steps: ResolutionTraceStep[]
  rule_set_id: string
  rule_set_version: number
  computed_at: Date | string
}

/** The UTC month containing `ms`, as `[start, end)` — the partition the instant lives in. */
function monthWindow(ms: number): [Date, Date] {
  const start = new Date(ms)
  start.setUTCDate(1)
  start.setUTCHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setUTCMonth(end.getUTCMonth() + 1)
  return [start, end]
}

function toTrace(row: TraceRow): ResolutionTrace {
  return {
    id: row.id,
    subject: row.subject_ref,
    producedValue: row.produced_value,
    steps: row.steps,
    ruleSetId: row.rule_set_id,
    ruleSetVersion: row.rule_set_version,
    computedAt:
      row.computed_at instanceof Date ? row.computed_at.toISOString() : String(row.computed_at),
  }
}

export function createPgTraceStore(): TraceStore {
  /**
   * P4-FIX-15 — the one trace write path: `record` mints the id and `computed_at` from ONE
   * instant and delegates here, so the batched and single forms cannot drift. One statement
   * for the whole batch; each row keeps the id↔`computed_at` identity the partition lookup
   * depends on (spec §2.3).
   */
  async function insertMany(traces: readonly TraceInsert[]): Promise<void> {
    if (traces.length === 0) return
    await queryable().query(
      `INSERT INTO resolution_trace
         (id, computed_at, subject_ref, produced_value, steps, rule_set_id, rule_set_version)
       SELECT m.id, m.computed_at::timestamptz, m.subject_ref::jsonb, m.produced_value::jsonb,
              m.steps::jsonb, m.rule_set_id, m.rule_set_version
         FROM jsonb_to_recordset($1::jsonb) AS m(
           id text, computed_at text, subject_ref jsonb, produced_value jsonb, steps jsonb,
           rule_set_id text, rule_set_version int)`,
      [
        JSON.stringify(
          traces.map((trace) => ({
            id: trace.id,
            computed_at: trace.computedAt,
            subject_ref: trace.subject,
            produced_value: trace.producedValue ?? null,
            steps: trace.steps,
            rule_set_id: trace.ruleSetId,
            rule_set_version: trace.ruleSetVersion,
          })),
        ),
      ],
    )
  }

  return {
    async record(trace: Omit<ResolutionTrace, 'id' | 'computedAt'>): Promise<string> {
      // One instant for both the id's time prefix and computed_at: that identity is
      // what makes the id double as the partition key (spec §2.3).
      const at = new Date()
      const id = ulid(at.getTime())
      await insertMany([
        {
          id,
          computedAt: at.toISOString(),
          subject: trace.subject,
          producedValue: trace.producedValue,
          steps: trace.steps,
          ruleSetId: trace.ruleSetId,
          ruleSetVersion: trace.ruleSetVersion,
        },
      ])
      return id
    },

    insertMany,

    async get(id: string): Promise<ResolutionTrace | undefined> {
      let window: [Date, Date] | undefined
      try {
        window = monthWindow(decodeTime(id))
      } catch {
        window = undefined // not a ULID: search every partition rather than fail the lookup
      }

      const { rows } = window
        ? await queryable().query<TraceRow>(
            `SELECT id, subject_ref, produced_value, steps, rule_set_id, rule_set_version, computed_at
               FROM resolution_trace
              WHERE id = $1 AND computed_at >= $2::timestamptz AND computed_at < $3::timestamptz`,
            [id, window[0].toISOString(), window[1].toISOString()],
          )
        : await queryable().query<TraceRow>(
            `SELECT id, subject_ref, produced_value, steps, rule_set_id, rule_set_version, computed_at
               FROM resolution_trace
              WHERE id = $1`,
            [id],
          )
      return rows[0] ? toTrace(rows[0]) : undefined
    },
  }
}
