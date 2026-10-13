import {
  deriveClassificationCoverageStatus,
  type ClassificationCoverage,
  type ClassificationCoverageContract,
  type ClassificationCoverageGap,
  type ClassificationCoverageQuery,
  type ClassificationCoverageResponse,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx } from '../../platform/db/tx.js'

/**
 * The shared SQL-backed coverage reader (0408, phase-4 §2.9; PD-436). Both the
 * summary and payroll consume the same contract/date facts. The reader joins an
 * ambient transaction when present so payroll sees its uncommitted reclassification.
 * PD-542 adds the latest covering request state and the finish time of the latest
 * completed run that selected these records.
 */

type CoverageRow = {
  employment_contract_id: string
  records: number
  classified: number
  missing: number
  stale: number
  halted: number
  client_final_preserved: number
}

type CoverageMetadataRow = {
  employment_contract_id: string
  in_flight: 'pending' | 'running' | 'failed' | null
  in_flight_error: string | null
  failure_requested_at: Date | string | null
  last_run_at: Date | string | null
  has_open_missing: boolean
  refresh_reason: string | null
  refresh_reason_code: 'retry_budget_exhausted' | 'request_failed' | 'halted' | 'no_active_rule_set' | null
  period_frozen: boolean
  period_closed: boolean
}

function queryable() {
  return currentTx() ?? appPool()
}

function periodBounds(period: string): { from: string; to: string } {
  const [year, month] = period.split('-').map(Number)
  const last = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10)
  return { from: `${period}-01`, to: last }
}

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function toCoverage(row: CoverageRow, metadata?: CoverageMetadataRow): ClassificationCoverage {
  const gap = row.missing + row.stale > 0
  const allGapsHalted = gap && row.halted >= row.missing + row.stale
  const refreshState = metadata?.period_frozen
    ? 'frozen'
    : !gap
      ? 'current'
      : allGapsHalted
        ? 'attention'
        : metadata?.in_flight === 'pending' || metadata?.in_flight === 'running'
          ? 'refreshing'
          : metadata?.has_open_missing || metadata?.in_flight === 'failed'
            ? 'attention'
            : 'refreshing'
  return {
    status: deriveClassificationCoverageStatus(row),
    records: row.records,
    classified: row.classified,
    missing: row.missing,
    stale: row.stale,
    halted: row.halted,
    client_final_preserved: row.client_final_preserved,
    in_flight: metadata?.in_flight ?? null,
    in_flight_error: metadata?.in_flight === 'failed' ? metadata.in_flight_error : null,
    last_run_at: iso(metadata?.last_run_at ?? null),
    refresh_state: refreshState,
    refresh_reason: refreshState === 'attention'
      ? allGapsHalted
        ? 'أيام متوقفة بسبب تعارض في قواعد الاحتساب — راجع القواعد.'
        : metadata?.refresh_reason ?? metadata?.in_flight_error ?? 'يرجى التواصل مع محاسب الرواتب.'
      : null,
    refresh_reason_code: refreshState === 'attention'
      ? allGapsHalted ? 'halted' : metadata?.refresh_reason_code ?? null
      : null,
    period_closed: metadata?.period_closed ?? false,
    period_frozen: metadata?.period_frozen ?? false,
  }
}

/** Aggregate and per-contract coverage over the caller-selected contract set. */
export async function readClassificationCoverage(input: {
  contractIds: readonly string[]
  from: string
  to: string
}): Promise<{ coverage: ClassificationCoverage; contracts: ClassificationCoverageContract[] }> {
  const contractIds = [...new Set(input.contractIds)].toSorted()
  if (contractIds.length === 0) {
    const empty: CoverageRow = {
      employment_contract_id: '',
      records: 0,
      classified: 0,
      missing: 0,
      stale: 0,
      halted: 0,
      client_final_preserved: 0,
    }
    return { coverage: toCoverage(empty), contracts: [] }
  }

  const db = queryable()
  const { rows } = await db.query<CoverageRow>(
    `SELECT employment_contract_id, records, classified, missing, stale, halted, client_final_preserved
       FROM classification_coverage($1::text[], $2::date, $3::date)`,
    [contractIds, input.from, input.to],
  )
  const { rows: metadataRows } = await db.query<CoverageMetadataRow>(
      `WITH requested_contracts AS (
             SELECT ec.id AS employment_contract_id, ec.legal_entity_id, ec.department_id
               FROM employment_contract ec
              WHERE ec.id = ANY($1::text[])
           ), request_scopes AS (
             SELECT employment_contract_id, legal_entity_id, 'contract'::text AS scope_kind,
                    employment_contract_id AS scope_ref
               FROM requested_contracts
             UNION
             SELECT employment_contract_id, legal_entity_id, 'department'::text,
                    department_id
               FROM requested_contracts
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
               JOIN employment_contract ec ON ec.id = ar.employment_contract_id
               JOIN day_classification dc
                 ON dc.attendance_record_id = ar.id
                AND dc.employment_contract_id = ar.employment_contract_id
                AND dc.entry_date = ar.entry_date
               JOIN classification_run cr
                 ON cr.id = dc.computed_by_run_id
                AND cr.legal_entity_id = ec.legal_entity_id
                AND cr.period = to_char(dc.entry_date, 'YYYY-MM')
                AND cr.status = 'complete'
                AND cr.record_count > 0
                AND cr.finished_at IS NOT NULL
              WHERE ar.employment_contract_id = ANY($1::text[])
                AND ar.entry_date BETWEEN $2::date AND $3::date
                AND ec.effective_from <= ar.entry_date
                AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
              GROUP BY ar.employment_contract_id
           ), queue_attention AS (
             SELECT rc.employment_contract_id,
                    (array_agg(qi.evidence ORDER BY qi.detected_at DESC, qi.id DESC))[1] AS evidence
               FROM requested_contracts rc
               JOIN review_queue_item qi
                 ON qi.legal_entity_id = rc.legal_entity_id
                AND qi.kind = 'classification_missing'
                AND qi.period = to_char($2::date, 'YYYY-MM')
                AND qi.status <> 'resolved'
                AND (
                  (rc.department_id IS NOT NULL AND qi.department_id = rc.department_id)
                  OR qi.subject_ref ->> 'contract_id' = rc.employment_contract_id
                )
              GROUP BY rc.employment_contract_id
           ), period_state AS (
             SELECT rc.employment_contract_id,
                    COALESCE(ap.status IN ('proposed', 'closed'), false) AS period_frozen,
                    COALESCE(ap.status = 'closed', false) AS period_closed
               FROM requested_contracts rc
               LEFT JOIN accounting_period ap
                 ON ap.legal_entity_id = rc.legal_entity_id
                AND ap.department_id IS NOT DISTINCT FROM rc.department_id
                AND ap.year_month = to_char($2::date, 'YYYY-MM')
           )
           SELECT rc.employment_contract_id, rs.in_flight,
                  CASE WHEN rs.in_flight = 'failed' AND rf.last_error_code = 'no_active_rule_set'
                       THEN 'لا توجد مجموعة قواعد فعّالة لهذا الشهر'
                       WHEN rs.in_flight = 'failed'
                       THEN 'تعذّر التصنيف. أعد المحاولة أو أبلغ محاسب الرواتب.'
                       ELSE NULL
                  END AS in_flight_error,
                  CASE WHEN rs.in_flight = 'failed' THEN rf.requested_at ELSE NULL END AS failure_requested_at,
                  lr.last_run_at, qa.evidence IS NOT NULL AS has_open_missing,
                  CASE
                    WHEN rf.last_error_code = 'no_active_rule_set'
                      THEN 'لا توجد مجموعة قواعد فعّالة لهذا الشهر'
                    WHEN qa.evidence ->> 'why_auto_recovery_stopped' = 'all_remaining_gaps_are_halts_after_last_record_change'
                      THEN 'توقّف التحديث بسبب تعارض في القواعد. راجع تفاصيل التعارض أو محاسب الرواتب.'
                    WHEN qa.evidence ->> 'why_auto_recovery_stopped' = 'sweep_request_budget_exhausted'
                      THEN 'استنفدت محاولات التحديث التلقائية. أعد المحاولة يدوياً أو تواصل مع محاسب الرواتب.'
                    WHEN rs.in_flight = 'failed'
                      THEN 'تعذّر التصنيف بعد محاولات تلقائية. أعد المحاولة يدوياً أو تواصل مع محاسب الرواتب.'
                    ELSE NULL
                  END AS refresh_reason,
                  CASE
                    WHEN rf.last_error_code = 'no_active_rule_set'
                      OR qa.evidence ->> 'why_auto_recovery_stopped' = 'no_active_rule_set_requires_human_rule_activation'
                      THEN 'no_active_rule_set'
                    WHEN qa.evidence ->> 'why_auto_recovery_stopped' = 'all_remaining_gaps_are_halts_after_last_record_change'
                      THEN 'halted'
                    WHEN qa.evidence ->> 'why_auto_recovery_stopped' = 'sweep_request_budget_exhausted'
                      THEN 'retry_budget_exhausted'
                    WHEN rs.in_flight = 'failed'
                      THEN 'request_failed'
                    ELSE NULL
                  END AS refresh_reason_code,
                  COALESCE(ps.period_frozen, false) AS period_frozen,
                  COALESCE(ps.period_closed, false) AS period_closed
             FROM requested_contracts rc
             LEFT JOIN request_state rs USING (employment_contract_id)
             LEFT JOIN request_failure rf USING (employment_contract_id)
             LEFT JOIN latest_runs lr USING (employment_contract_id)
             LEFT JOIN queue_attention qa USING (employment_contract_id)
             LEFT JOIN period_state ps USING (employment_contract_id)
            ORDER BY rc.employment_contract_id`,
      [contractIds, input.from, input.to],
  )
  const metadataByContract = new Map(metadataRows.map((row) => [row.employment_contract_id, row]))
  const rowByContract = new Map(rows.map((row) => [row.employment_contract_id, row]))
  const contracts: ClassificationCoverageContract[] = contractIds.map((contractId) => {
    const row = rowByContract.get(contractId) ?? {
      employment_contract_id: contractId,
      records: 0,
      classified: 0,
      missing: 0,
      stale: 0,
      halted: 0,
      client_final_preserved: 0,
    }
    return { employment_contract_id: contractId, ...toCoverage(row, metadataByContract.get(contractId)) }
  })
  const aggregate: CoverageRow = contracts.reduce(
    (total, contract) => ({
      employment_contract_id: '',
      records: total.records + contract.records,
      classified: total.classified + contract.classified,
      missing: total.missing + contract.missing,
      stale: total.stale + contract.stale,
      halted: total.halted + contract.halted,
      client_final_preserved: total.client_final_preserved + (contract.client_final_preserved ?? 0),
    }),
    { employment_contract_id: '', records: 0, classified: 0, missing: 0, stale: 0, halted: 0, client_final_preserved: 0 },
  )
  const aggregateLastRun = contracts
    .map((contract) => contract.last_run_at)
    .filter((value): value is string => value !== null)
    .toSorted()
    .at(-1) ?? null
  const allFrozen = contracts.length > 0 && contracts.every((contract) => contract.period_frozen === true)
  const anyAttention = contracts.some((contract) => contract.refresh_state === 'attention')
  const anyRefreshing = contracts.some((contract) => contract.refresh_state === 'refreshing')
  const refreshState = allFrozen
    ? 'frozen'
    : anyAttention
      ? 'attention'
      : anyRefreshing
        ? 'refreshing'
        : 'current'
  const flights = contracts.map((contract) => contract.in_flight)
  const inFlight = flights.includes('running')
    ? 'running'
    : flights.includes('pending')
      ? 'pending'
      : flights.includes('failed')
        ? 'failed'
        : null
  const newestFailure = metadataRows
    .filter((row) => row.in_flight === 'failed')
    .toSorted((a, b) => {
      const aAt = a.failure_requested_at === null ? 0 : new Date(a.failure_requested_at).getTime()
      const bAt = b.failure_requested_at === null ? 0 : new Date(b.failure_requested_at).getTime()
      return bAt - aAt
    })[0]

  return {
    coverage: {
      ...toCoverage(aggregate),
      in_flight: inFlight,
      in_flight_error: inFlight === 'failed' ? newestFailure?.in_flight_error ?? 'تعذّر التصنيف. أعد المحاولة أو أبلغ محاسب الرواتب.' : null,
      last_run_at: aggregateLastRun,
      refresh_state: refreshState,
      refresh_reason: refreshState === 'attention'
        ? contracts.find((contract) => contract.refresh_state === 'attention')?.refresh_reason ?? null
        : null,
      refresh_reason_code: refreshState === 'attention'
        ? contracts.find((contract) => contract.refresh_state === 'attention')?.refresh_reason_code ?? null
        : null,
      period_closed: contracts.length > 0 && contracts.every((contract) => contract.period_closed === true),
      period_frozen: allFrozen,
    },
    contracts,
  }
}

/** The actual rows blocking a complete result, including best-effort latest-run halt JSON. */
export async function readClassificationCoverageGaps(input: {
  contractIds: readonly string[]
  from: string
  to: string
  limit?: number
}): Promise<ClassificationCoverageGap[]> {
  const contractIds = [...new Set(input.contractIds)].toSorted()
  if (contractIds.length === 0) return []
  const { rows } = await queryable().query<{
    attendance_record_id: string
    employment_contract_id: string
    entry_date: string
    gap: 'missing' | 'stale'
    halt: Record<string, unknown> | null
  }>(
    `SELECT attendance_record_id, employment_contract_id,
            to_char(entry_date, 'YYYY-MM-DD') AS entry_date, gap, halt
       FROM classification_coverage_gaps($1::text[], $2::date, $3::date)
      ORDER BY employment_contract_id, entry_date, attendance_record_id
      ${input.limit === undefined ? '' : 'LIMIT $4::int'}`,
    input.limit === undefined
      ? [contractIds, input.from, input.to]
      : [contractIds, input.from, input.to, input.limit],
  )
  return rows
}

/** Department or contract scope for P-11, constrained by legal entity and data scopes. */
export async function readClassificationCoverageForScope(
  scope: ScopeContext,
  query: ClassificationCoverageQuery,
): Promise<ClassificationCoverageResponse> {
  const { from, to } = periodBounds(query.period)
  const contractSet = scoped(
    {
      text: `SELECT ec.id
               FROM employment_contract ec
              WHERE ec.effective_from <= $1::date
                AND (ec.effective_to IS NULL OR ec.effective_to > $2::date)
                AND ($3::text IS NULL OR ec.department_id = $3)
                AND ($4::text IS NULL OR ec.id = $4)
              `,
      values: [to, from, query.department ?? null, query.contract ?? null],
    },
    scope,
    { legal_entity: 'ec.legal_entity_id' },
  )
  const { rows } = await queryable().query<{ id: string }>(
    `${contractSet.text} ORDER BY ec.id`,
    contractSet.values,
  )
  const contractIds = rows.map((row) => row.id)
  const coverage = await readClassificationCoverage({ contractIds, from, to })
  const gaps = await readClassificationCoverageGaps({ contractIds, from, to })
  return { coverage: coverage.coverage, contracts: coverage.contracts, gaps }
}
