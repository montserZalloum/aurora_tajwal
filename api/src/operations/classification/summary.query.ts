import {
  Hours,
  classificationRunRowSchema,
  type BucketAmount,
  type ClassificationRunRow,
  type ClassificationSummaryBuckets,
  type ClassificationSummaryQuery,
  type ClassificationSummaryResponse,
  type ClassificationSummaryRow,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, inTransaction } from '../../platform/db/tx.js'
import { readClassificationCoverage } from './coverage.js'

/**
 * P4-T10 — the classification module's SERVER-SIDE reads (phase-4 spec §4).
 *
 * `summary()` computes the per-contract bucket totals over the FULL set of the scope —
 * never over a page, never over rows a client already holds (INV-9, CONVENTIONS §4):
 * `total_row_count` states how many `day_classification` rows the totals were taken
 * over, so a paginated read can never be mistaken for the whole. Authorised and
 * unauthorised overtime are summed SEPARATELY (the CHECK makes them add up to
 * `overtime_seconds`, so a single "overtime" column would hide the FR-ATT-6 split).
 *
 * EVERY QUERY IS SCOPED BY THE CALLER'S LEGAL ENTITY through `scoped()`, exactly as
 * every other read in this repository is: an absent scope narrows to no rows, never
 * to all rows.
 *
 * No barrel import (the `summary.query.ts -> index.ts` cycle); the barrel's factory
 * return types are the compatibility check.
 */

/** A grouped aggregate row, integer seconds (pg returns these as JS numbers). */
type SummaryAggregateRow = {
  employment_contract_id: string
  person_id: string
  row_count: number
  qualifying_days: number
  actual_seconds: number
  basic_seconds: number
  overtime_authorised_seconds: number
  overtime_unauthorised_seconds: number
  rest_day_seconds: number
  holiday_seconds: number
  ph_allowance_seconds: number
}

/** The barrel's `ClassificationSummaryService`, declared locally (no barrel import). */
export type ClassificationSummaryServiceShape = {
  summary(
    ctx: ScopeContext,
    query: ClassificationSummaryQuery,
  ): Promise<ClassificationSummaryResponse>
}

/** The single-run read behind `GET /classification/runs/{id}` (spec §4). */
export type ClassificationRunsQueryServiceShape = {
  get(ctx: ScopeContext, runId: string): Promise<ClassificationRunRow>
}

/**
 * A bucket in SECONDS on the wire, with its decimal-hours string beside it
 * (`Hours.toDecimalHours()`) — the client formats, it never converts (CONVENTIONS §3).
 * The seconds half is the authoritative one; the hours half is derived here, once.
 */
function amount(seconds: number): BucketAmount {
  return {
    seconds,
    hours: Hours.fromSeconds(seconds).toDecimalHours().toString(),
  }
}

function buckets(row: SummaryAggregateRow): ClassificationSummaryBuckets {
  return {
    actual: amount(row.actual_seconds),
    basic: amount(row.basic_seconds),
    overtime_authorised: amount(row.overtime_authorised_seconds),
    overtime_unauthorised: amount(row.overtime_unauthorised_seconds),
    rest_day: amount(row.rest_day_seconds),
    holiday: amount(row.holiday_seconds),
    ph_allowance: amount(row.ph_allowance_seconds),
    qualifying_days: row.qualifying_days,
  }
}

const SUMMARY_COLUMNS = `
  employment_contract_id,
  person_id,
  COUNT(*)::int AS row_count,
  COUNT(*) FILTER (WHERE qualifies_as_worked_day)::int AS qualifying_days,
  COALESCE(SUM(actual_seconds), 0)::int AS actual_seconds,
  COALESCE(SUM(basic_seconds), 0)::int AS basic_seconds,
  COALESCE(SUM(authorised_overtime_seconds), 0)::int AS overtime_authorised_seconds,
  COALESCE(SUM(unauthorised_overtime_seconds), 0)::int AS overtime_unauthorised_seconds,
  COALESCE(SUM(rest_day_seconds), 0)::int AS rest_day_seconds,
  COALESCE(SUM(holiday_seconds), 0)::int AS holiday_seconds,
  COALESCE(SUM(ph_allowance_seconds), 0)::int AS ph_allowance_seconds
`

const RUN_COLUMNS = `
  id, classification_request_id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by,
  started_at::text AS started_at, finished_at::text AS finished_at, status, rule_set_id, error,
  record_count, changed_count, unchanged_count, halted_count, halts,
  queue_items_opened, queue_items_closed, locked_skipped, client_final_skipped
`

type RunRow = {
  id: string
  classification_request_id: string | null
  legal_entity_id: string
  scope_kind: ClassificationRunRow['scope_kind']
  scope_ref: string
  period: string
  trigger_kind: ClassificationRunRow['trigger_kind']
  triggered_by: string | null
  started_at: string
  finished_at: string | null
  status: ClassificationRunRow['status']
  rule_set_id: string | null
  error: string | null
  record_count: number
  changed_count: number
  unchanged_count: number
  halted_count: number
  halts: unknown[]
  queue_items_opened: number
  queue_items_closed: number
  locked_skipped: number
  client_final_skipped: number
}

export function buildClassificationSummaryService(): ClassificationSummaryServiceShape {
  return {
    async summary(
      ctx: ScopeContext,
      query: ClassificationSummaryQuery,
    ): Promise<ClassificationSummaryResponse> {
      const database = currentTx() ?? appPool()
      // The scope filter (exactly one of department/contract/site) is ANDed on top
      // of the mandatory entity predicate `scoped()` appends. `scoped()` appends its
      // predicate at the END of the text, so the grouped/ordered projection wraps the
      // scoped SELECT as a subquery — the `scoped()` + `ORDER BY` trap every caller
      // documents.
      const scopedDays = scoped(
        {
          text: `SELECT dc.employment_contract_id, dc.person_id, dc.qualifies_as_worked_day,
                        dc.actual_seconds, dc.basic_seconds, dc.authorised_overtime_seconds,
                        dc.unauthorised_overtime_seconds, dc.rest_day_seconds,
                        dc.holiday_seconds, dc.ph_allowance_seconds
                   FROM day_classification dc
                   JOIN employment_contract ec
                     ON ec.id = dc.employment_contract_id
                    AND ec.legal_entity_id = dc.legal_entity_id
                  WHERE to_char(dc.entry_date, 'YYYY-MM') = $1
                    AND ($2::text IS NULL OR ec.department_id = $2)
                    AND ($3::text IS NULL OR dc.employment_contract_id = $3)
                    AND ($4::text IS NULL OR ec.site_id = $4)`,
          values: [
            query.period,
            query.department ?? null,
            query.contract ?? null,
            query.site ?? null,
          ],
        },
        ctx,
        { legal_entity: 'dc.legal_entity_id' },
      )

      const statement = {
        text: `SELECT ${SUMMARY_COLUMNS}
                 FROM (${scopedDays.text}) AS scoped_days
                GROUP BY employment_contract_id, person_id
                ORDER BY employment_contract_id, person_id`,
        values: scopedDays.values,
      }

      const { rows } = await database.query<SummaryAggregateRow>(statement.text, statement.values)

      // Coverage uses the summary's whole contract scope, not only contracts that already
      // have a classification row. The contract department is authoritative (payroll's
      // selection, PD-436), while the SQL function clips individual attendance rows to
      // the contract's live dates.
      const periodStart = `${query.period}-01`
      const [year, month] = query.period.split('-').map(Number)
      const periodEnd = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
      const coverageScope = scoped(
        {
          text: `SELECT ec.id
                   FROM employment_contract ec
                  WHERE ec.effective_from <= $1::date
                    AND (ec.effective_to IS NULL OR ec.effective_to > $2::date)
                    AND ($3::text IS NULL OR ec.department_id = $3)
                    AND ($4::text IS NULL OR ec.id = $4)
                    AND ($5::text IS NULL OR ec.site_id = $5)
                  `,
          values: [
            periodEnd,
            periodStart,
            query.department ?? null,
            query.contract ?? null,
            query.site ?? null,
          ],
        },
        ctx,
        { legal_entity: 'ec.legal_entity_id' },
      )
      const { rows: contracts } = await database.query<{ id: string }>(
        `${coverageScope.text} ORDER BY ec.id`,
        coverageScope.values,
      )
      const { coverage } = await readClassificationCoverage({
        contractIds: contracts.map((contract) => contract.id),
        from: periodStart,
        to: periodEnd,
      })

      const summaryRows: ClassificationSummaryRow[] = rows.map((row) => ({
        employment_contract_id: row.employment_contract_id,
        person_id: row.person_id,
        ...buckets(row),
      }))

      // Totals sum the GROUPED integers, and `total_row_count` is the count of the
      // UNDERLYING day rows (`row_count`), not the number of contract groups: INV-9's
      // row count is what the totals were taken over.
      const totals: ClassificationSummaryBuckets = {
        actual: amount(rows.reduce((sum, row) => sum + row.actual_seconds, 0)),
        basic: amount(rows.reduce((sum, row) => sum + row.basic_seconds, 0)),
        overtime_authorised: amount(
          rows.reduce((sum, row) => sum + row.overtime_authorised_seconds, 0),
        ),
        overtime_unauthorised: amount(
          rows.reduce((sum, row) => sum + row.overtime_unauthorised_seconds, 0),
        ),
        rest_day: amount(rows.reduce((sum, row) => sum + row.rest_day_seconds, 0)),
        holiday: amount(rows.reduce((sum, row) => sum + row.holiday_seconds, 0)),
        ph_allowance: amount(rows.reduce((sum, row) => sum + row.ph_allowance_seconds, 0)),
        qualifying_days: rows.reduce((sum, row) => sum + row.qualifying_days, 0),
      }

      return {
        rows: summaryRows,
        totals,
        total_row_count: rows.reduce((sum, row) => sum + row.row_count, 0),
        coverage,
      }
    },
  }
}

export function buildClassificationRunsQueryService(): ClassificationRunsQueryServiceShape {
  return {
    async get(ctx: ScopeContext, runId: string): Promise<ClassificationRunRow> {
      // JOINS THE AMBIENT TRANSACTION when there is one (P4-FIX-12b): the rule-activation
      // hook reads a run it just opened back on the activation's own connection, meaning the
      // row is uncommitted and invisible to a sibling pool connection. Outside a request the
      // read opens its own short transaction exactly as before.
      return inTransaction(async (tx) => {
        const statement = scoped(
          {
            text: `SELECT ${RUN_COLUMNS} FROM classification_run WHERE id = $1`,
            values: [runId],
          },
          ctx,
          { legal_entity: 'legal_entity_id' },
        )
        const { rows } = await tx.query<RunRow>(statement.text, statement.values)
        const row = rows[0]
        if (!row) {
          throw new Error(`classification_run ${runId} does not exist`)
        }
        return classificationRunRowSchema.parse({
          id: row.id,
          classification_request_id: row.classification_request_id,
          legal_entity_id: row.legal_entity_id,
          scope_kind: row.scope_kind,
          scope_ref: row.scope_ref,
          period: row.period,
          trigger_kind: row.trigger_kind,
          triggered_by: row.triggered_by,
          started_at: row.started_at,
          finished_at: row.finished_at,
          status: row.status,
          rule_set_id: row.rule_set_id,
          error: row.error,
          record_count: row.record_count,
          changed_count: row.changed_count,
          unchanged_count: row.unchanged_count,
          halted_count: row.halted_count,
          halts: row.halts,
          queue_items_opened: row.queue_items_opened,
          queue_items_closed: row.queue_items_closed,
          locked_skipped: row.locked_skipped,
          client_final_skipped: row.client_final_skipped,
        })
      })
    },
  }
}
