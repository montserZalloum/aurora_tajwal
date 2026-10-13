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

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function emptyCounts(employment_contract_id = ''): CoverageRow {
  return { employment_contract_id, records: 0, classified: 0, missing: 0, stale: 0, halted: 0, client_final_preserved: 0 }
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
        period_frozen: false,
        refresh_state: 'current',
        refresh_reason: null,
        refresh_reason_code: null,
      },
      contracts: new Map(),
    }
  }

  const pool = appPool()
  const [countsResult, metadataResult, periodStateResult] = await Promise.all([
    pool.query<CoverageRow>(
      `SELECT employment_contract_id, records, classified, missing, stale, halted, client_final_preserved
         FROM classification_coverage($1::text[], $2::date, $3::date)`,
      [contractIds, input.from, input.to],
    ),
    readCoverageMetadata(pool, input),
    // E2E-012 — both proposed and closed periods are frozen for coverage refresh.
    pool.query<{ contracts: number; closed_contracts: number; frozen_contracts: number }>(
      `SELECT count(*)::int AS contracts,
              count(*) FILTER (WHERE ap.status = 'closed')::int AS closed_contracts,
              count(*) FILTER (WHERE ap.status IN ('proposed', 'closed'))::int AS frozen_contracts
         FROM employment_contract ec
         LEFT JOIN accounting_period ap
           ON ap.legal_entity_id = ec.legal_entity_id
          AND ap.department_id IS NOT DISTINCT FROM ec.department_id
          AND ap.year_month = to_char($2::date, 'YYYY-MM')
        WHERE ec.id = ANY($1::text[])`,
      [contractIds, input.from],
    ),
  ])
  const periodState = periodStateResult.rows[0]
  const periodClosed = (periodState?.contracts ?? 0) > 0 && periodState?.closed_contracts === periodState?.contracts
  const periodFrozen = (periodState?.contracts ?? 0) > 0 && periodState?.frozen_contracts === periodState?.contracts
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
    const gap = counts.missing + counts.stale > 0
    const allGapsHalted = gap && counts.halted >= counts.missing + counts.stale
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
    contracts.set(contractId, {
      employment_contract_id: contractId,
      status: deriveClassificationCoverageStatus(counts),
      records: counts.records,
      classified: counts.classified,
      missing: counts.missing,
      stale: counts.stale,
      halted: counts.halted,
      client_final_preserved: counts.client_final_preserved,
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
      client_final_preserved: total.client_final_preserved + (row.client_final_preserved ?? 0),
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
  const allFrozen = contracts.size > 0 && [...contracts.values()].every((contract) => contract.period_frozen === true)
  const anyAttention = [...contracts.values()].some((contract) => contract.refresh_state === 'attention')
  const anyRefreshing = [...contracts.values()].some((contract) => contract.refresh_state === 'refreshing')
  const refreshState = allFrozen
    ? 'frozen'
    : anyAttention
      ? 'attention'
      : anyRefreshing
        ? 'refreshing'
        : 'current'

  return {
    coverage: {
      status: deriveClassificationCoverageStatus(aggregateCounts),
      ...aggregateCounts,
      in_flight: inFlight,
      in_flight_error: inFlight === 'failed' ? newestFailure?.in_flight_error ?? failureMessage(null) : null,
      last_run_at: lastRunAt,
      period_closed: periodClosed,
      period_frozen: periodFrozen,
      refresh_state: refreshState,
      refresh_reason: refreshState === 'attention'
        ? [...contracts.values()].find((contract) => contract.refresh_state === 'attention')?.refresh_reason ?? null
        : null,
      refresh_reason_code: refreshState === 'attention'
        ? [...contracts.values()].find((contract) => contract.refresh_state === 'attention')?.refresh_reason_code ?? null
        : null,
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
         ), queue_attention AS (
           SELECT sc.employment_contract_id,
                  (array_agg(qi.evidence ORDER BY qi.detected_at DESC, qi.id DESC))[1] AS evidence
             FROM selected_contracts sc
             JOIN review_queue_item qi
               ON qi.legal_entity_id = sc.legal_entity_id
              AND qi.kind = 'classification_missing'
              AND qi.period = to_char($2::date, 'YYYY-MM')
              AND qi.status <> 'resolved'
              AND (
                (sc.department_id IS NOT NULL AND qi.department_id = sc.department_id)
                OR qi.subject_ref ->> 'contract_id' = sc.employment_contract_id
              )
            GROUP BY sc.employment_contract_id
         ), period_state AS (
           SELECT sc.employment_contract_id,
                  COALESCE(ap.status IN ('proposed', 'closed'), false) AS period_frozen,
                  COALESCE(ap.status = 'closed', false) AS period_closed
             FROM selected_contracts sc
             LEFT JOIN accounting_period ap
               ON ap.legal_entity_id = sc.legal_entity_id
              AND ap.department_id IS NOT DISTINCT FROM sc.department_id
              AND ap.year_month = to_char($2::date, 'YYYY-MM')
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
           FROM selected_contracts sc
           LEFT JOIN request_state rs USING (employment_contract_id)
           LEFT JOIN request_failure rf USING (employment_contract_id)
           LEFT JOIN latest_runs lr USING (employment_contract_id)
           LEFT JOIN queue_attention qa USING (employment_contract_id)
           LEFT JOIN period_state ps USING (employment_contract_id)
          ORDER BY sc.employment_contract_id`,
    selected.values,
  )
  return rows
}
