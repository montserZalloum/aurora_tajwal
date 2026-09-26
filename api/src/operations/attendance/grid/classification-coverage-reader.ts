import {
  deriveClassificationCoverageStatus,
  type ClassificationCoverage,
  type ClassificationCoverageContract,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { scopedByLegalEntity } from './grid-support.js'

/**
 * T-1 and T-4's attendance-side reader for 0408 coverage (PD-542, PD-436).
 * Attendance deliberately calls the shared SQL function and reads
 * `classification_request` itself; it never imports the classification operation.
 * Request state is selected per scope × month, with active work taking precedence
 * over pending work and only the latest non-merged failure shown to an operator.
 */

type CoverageRow = {
  employment_contract_id: string
  records: number
  classified: number
  missing: number
  stale: number
  halted: number
}

type CoverageMetadataRow = {
  employment_contract_id: string
  in_flight: 'pending' | 'running' | 'failed' | null
  in_flight_error: string | null
  failure_requested_at: Date | string | null
  last_run_at: Date | string | null
}

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function emptyCounts(employment_contract_id = ''): CoverageRow {
  return { employment_contract_id, records: 0, classified: 0, missing: 0, stale: 0, halted: 0 }
}

function failureMessage(code: string | null): string {
  if (code === 'no_active_rule_set') return 'لا توجد مجموعة قواعد فعّالة لهذا الشهر'
  return 'تعذّر التصنيف. أعد المحاولة أو أبلغ محاسب الرواتب.'
}

/** One 0408 function call supplies the same contract rows to T-4 and T-1. */
export async function readAttendanceClassificationCoverage(input: {
  ctx: ScopeContext
  contractIds: readonly string[]
  from: string
  to: string
}): Promise<{
  coverage: ClassificationCoverage
  contracts: ReadonlyMap<string, ClassificationCoverageContract>
}> {
  const contractIds = [...new Set(input.contractIds)].toSorted()
  if (contractIds.length === 0) {
    return {
      coverage: {
        status: 'empty',
        ...emptyCounts(),
        in_flight: null,
        in_flight_error: null,
        last_run_at: null,
        period_closed: false,
      },
      contracts: new Map(),
    }
  }

  const pool = appPool()
  const [countsResult, metadataResult, closedResult] = await Promise.all([
    pool.query<CoverageRow>(
      `SELECT employment_contract_id, records, classified, missing, stale, halted
         FROM classification_coverage($1::text[], $2::date, $3::date)`,
      [contractIds, input.from, input.to],
    ),
    readCoverageMetadata(pool, input),
    // E2E-012 — the accounting-period lock the runner honours (`close/lock.ts`): a contract
    // whose department-month is closed is skipped, so re-classifying it does nothing.
    pool.query<{ open_contracts: number }>(
      `SELECT count(*)::int AS open_contracts
         FROM employment_contract ec
        WHERE ec.id = ANY($1::text[])
          AND NOT EXISTS (
            SELECT 1 FROM accounting_period ap
             WHERE ap.department_id = ec.department_id
               AND ap.year_month = to_char($2::date, 'YYYY-MM')
               AND ap.status = 'closed')`,
      [contractIds, input.from],
    ),
  ])
  const periodClosed = (closedResult.rows[0]?.open_contracts ?? 0) === 0
  const rowByContract = new Map(
    countsResult.rows.map((row) => [row.employment_contract_id, row]),
  )
  const metadataByContract = new Map(
    metadataResult.map((row) => [row.employment_contract_id, row]),
  )
  const contracts = new Map<string, ClassificationCoverageContract>()

  for (const contractId of contractIds) {
    const counts = rowByContract.get(contractId) ?? emptyCounts(contractId)
    const metadata = metadataByContract.get(contractId)
    contracts.set(contractId, {
      employment_contract_id: contractId,
      status: deriveClassificationCoverageStatus(counts),
      records: counts.records,
      classified: counts.classified,
      missing: counts.missing,
      stale: counts.stale,
      halted: counts.halted,
      in_flight: metadata?.in_flight ?? null,
      in_flight_error: metadata?.in_flight === 'failed' ? metadata.in_flight_error : null,
      last_run_at: iso(metadata?.last_run_at ?? null),
    })
  }

  const aggregateCounts = [...contracts.values()].reduce(
    (total, row) => ({
      employment_contract_id: '',
      records: total.records + row.records,
      classified: total.classified + row.classified,
      missing: total.missing + row.missing,
      stale: total.stale + row.stale,
      halted: total.halted + row.halted,
    }),
    emptyCounts(),
  )
  const allMetadata = [...metadataByContract.values()]
  const inFlight = allMetadata.some((row) => row.in_flight === 'running')
    ? 'running'
    : allMetadata.some((row) => row.in_flight === 'pending')
      ? 'pending'
      : allMetadata.some((row) => row.in_flight === 'failed')
        ? 'failed'
        : null
  const newestFailure = allMetadata
    .filter((row) => row.in_flight === 'failed')
    .toSorted((a, b) => {
      const aAt = a.failure_requested_at === null ? 0 : new Date(a.failure_requested_at).getTime()
      const bAt = b.failure_requested_at === null ? 0 : new Date(b.failure_requested_at).getTime()
      return bAt - aAt
    })[0]
  const lastRunAt = allMetadata
    .map((row) => iso(row.last_run_at))
    .filter((value): value is string => value !== null)
    .toSorted()
    .at(-1) ?? null

  return {
    coverage: {
      status: deriveClassificationCoverageStatus(aggregateCounts),
      ...aggregateCounts,
      in_flight: inFlight,
      in_flight_error: inFlight === 'failed' ? newestFailure?.in_flight_error ?? failureMessage(null) : null,
      last_run_at: lastRunAt,
      period_closed: periodClosed,
    },
    contracts,
  }
}

async function readCoverageMetadata(
  pool: ReturnType<typeof appPool>,
  input: { ctx: ScopeContext; contractIds: readonly string[]; from: string; to: string },
): Promise<CoverageMetadataRow[]> {
  // `scopedByLegalEntity` appends its entity predicate inside this CTE, before any
  // grouping/order in the outer query (grid-support.ts's scoped-query rule, PD-223).
  const selected = scopedByLegalEntity(
    {
      text: `SELECT ec.id AS employment_contract_id, ec.legal_entity_id, ec.department_id,
                    ec.effective_from, ec.effective_to
               FROM employment_contract ec
              WHERE ec.id = ANY($1::text[])`,
      values: [input.contractIds, input.from, input.to],
    },
    input.ctx,
    'ec.legal_entity_id',
  )
  const { rows } = await pool.query<CoverageMetadataRow>(
    `WITH selected_contracts AS (
           ${selected.text}
         ), request_scopes AS (
           SELECT employment_contract_id, legal_entity_id, 'contract'::text AS scope_kind,
                  employment_contract_id AS scope_ref
             FROM selected_contracts
           UNION
           SELECT employment_contract_id, legal_entity_id, 'department'::text,
                  department_id
             FROM selected_contracts
            WHERE department_id IS NOT NULL
         ), ranked_requests AS (
           SELECT rs.employment_contract_id, cr.status, cr.last_error_code,
                  cr.requested_at, cr.id,
                  ROW_NUMBER() OVER (
                    PARTITION BY rs.employment_contract_id, cr.scope_kind, cr.scope_ref, cr.period
                    ORDER BY cr.requested_at DESC, cr.id DESC
                  ) AS request_rank
             FROM request_scopes rs
             JOIN classification_request cr
               ON cr.legal_entity_id = rs.legal_entity_id
              AND cr.scope_kind = rs.scope_kind
              AND cr.scope_ref = rs.scope_ref
              AND cr.period = to_char($2::date, 'YYYY-MM')
         ), latest_requests AS (
           SELECT * FROM ranked_requests WHERE request_rank = 1
         ), request_state AS (
           SELECT employment_contract_id,
                  CASE
                    WHEN BOOL_OR(status = 'running') THEN 'running'
                    WHEN BOOL_OR(status = 'pending') THEN 'pending'
                    WHEN BOOL_OR(request_rank = 1 AND status = 'failed'
                                 AND last_error_code IS DISTINCT FROM 'merged_into_pending')
                      THEN 'failed'
                    ELSE NULL
                  END AS in_flight
             FROM ranked_requests
            GROUP BY employment_contract_id
         ), request_failure AS (
           SELECT DISTINCT ON (employment_contract_id)
                  employment_contract_id, last_error_code, requested_at
             FROM latest_requests
            WHERE status = 'failed'
              AND last_error_code IS DISTINCT FROM 'merged_into_pending'
            ORDER BY employment_contract_id, requested_at DESC, id DESC
         ), latest_runs AS (
           SELECT ar.employment_contract_id, MAX(cr.finished_at) AS last_run_at
             FROM attendance_record ar
             JOIN selected_contracts sc
               ON sc.employment_contract_id = ar.employment_contract_id
             JOIN day_classification dc
               ON dc.attendance_record_id = ar.id
              AND dc.employment_contract_id = ar.employment_contract_id
              AND dc.entry_date = ar.entry_date
             JOIN classification_run cr
               ON cr.id = dc.computed_by_run_id
              AND cr.legal_entity_id = sc.legal_entity_id
              AND cr.period = to_char(dc.entry_date, 'YYYY-MM')
              AND cr.status = 'complete'
              AND cr.record_count > 0
              AND cr.finished_at IS NOT NULL
            WHERE ar.entry_date BETWEEN $2::date AND $3::date
              AND sc.employment_contract_id = ANY($1::text[])
              AND sc.effective_from <= ar.entry_date
              AND (sc.effective_to IS NULL OR ar.entry_date < sc.effective_to)
            GROUP BY ar.employment_contract_id
         )
         SELECT sc.employment_contract_id,
                rs.in_flight,
                CASE WHEN rs.in_flight = 'failed' AND rf.last_error_code = 'no_active_rule_set'
                     THEN 'لا توجد مجموعة قواعد فعّالة لهذا الشهر'
                     WHEN rs.in_flight = 'failed'
                     THEN 'تعذّر التصنيف. أعد المحاولة أو أبلغ محاسب الرواتب.'
                     ELSE NULL
                END AS in_flight_error,
                CASE WHEN rs.in_flight = 'failed' THEN rf.requested_at ELSE NULL END AS failure_requested_at,
                lr.last_run_at
           FROM selected_contracts sc
           LEFT JOIN request_state rs USING (employment_contract_id)
           LEFT JOIN request_failure rf USING (employment_contract_id)
           LEFT JOIN latest_runs lr USING (employment_contract_id)
          ORDER BY sc.employment_contract_id`,
    selected.values,
  )
  return rows
}
