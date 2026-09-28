import { NotFoundException } from '@nestjs/common'
import {
  Money,
  type CoverageReadQuery,
  type CoverageCommitmentSnapshotRow,
  type ProfitabilityReadQuery,
} from '@tajwal/contracts'
import { createAuditWriter, type AuditEvent } from '../../../kernel/audit/index.js'
import { projectAuditPayload } from '../../../kernel/audit/explorer.service.js'
import { MissingScopeContext, type ScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { createDeclarationService, type VarianceReadQuery } from '../../../operations/rostering/index.js'
import { createImportService } from '../../../operations/attendance/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { businessDateStart, nextBusinessDate } from '../../../platform/time.js'
import { ROW_LIMIT } from '../run-drain.js'
import {
  createAdvanceReconciliationService,
  createPayrollDiffService,
} from '../../../money/payroll/index.js'
import {
  createCoverageService,
  createProfitabilityService,
} from '../../../money/billing/index.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
} from '../../migration/index.js'
import { hasEntityWideScope, requireEntityWideScope } from '../../migration/support.js'
import { ensureRootPermission } from '../root-permissions.js'
import { fixedResult, fixedScoped, invalidFixedParams, optionalParam, requiredParam } from './common.js'

type Row = Record<string, unknown>

function fixedRead(root: string, ctx: ScopeContext): void {
  ensureRootPermission(`fixed:${root}`, ctx)
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('fixed report field visibility')
}

function entityBoundServiceContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [{ kind: 'legal_entity', ref: ctx.principal.legalEntityId }],
  }
}

function optionalInteger(params: Record<string, unknown>, key: string, fallback: number): number {
  const raw = params[key]
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalidFixedParams(`report parameter ${key} must be a positive integer`, { parameter: key })
  }
  return value
}

function reportPeriod(params: Record<string, unknown>, ctx: ScopeContext): string {
  const period = optionalParam(params, 'period') ?? ctx.asOf.slice(0, 7)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw invalidFixedParams('period must use YYYY-MM', { parameter: 'period' })
  }
  return period
}

export async function runPayrollVersionDiff(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('payroll_version_diff', ctx)
  const contractIds = await scopedReportEmploymentContractIds(ctx)
  if (contractIds.size === 0) return fixedResult('payroll_version_diff', [], ctx)
  const serviceCtx = entityBoundServiceContext(ctx)
  const explicitRunA = optionalParam(params, 'run_a')
  const explicitRunB = optionalParam(params, 'run_b')
  let runA = explicitRunA
  let runB = explicitRunB
  if (!runA || !runB) {
    const period = reportPeriod(params, ctx)
    const query = fixedScoped({
      text: `SELECT candidate.id, candidate.sort_rank
               FROM (
                 SELECT r.id, r.legal_entity_id,
                        row_number() OVER (ORDER BY r.finished_at DESC NULLS LAST, r.id DESC) AS sort_rank
                   FROM payroll_run r
                   JOIN accounting_period ap
                     ON ap.id = r.accounting_period_id AND ap.legal_entity_id = r.legal_entity_id
                  WHERE r.legal_entity_id = $1 AND ap.year_month = $2
                    AND r.status IN ('completed', 'frozen')
               ) candidate
              WHERE TRUE`,
      values: [ctx.principal.legalEntityId, period],
    }, serviceCtx, { legal_entity: 'candidate.legal_entity_id' })
    const { rows: candidates } = await appPool().query<{ id: string; sort_rank: string }>(query.text, query.values)
    if (candidates.length < 2) return fixedResult('payroll_version_diff', [], ctx)
    candidates.sort((left, right) => Number(left.sort_rank) - Number(right.sort_rank))
    runA ??= candidates[1]!.id
    runB ??= candidates[0]!.id
  }
  const result = await createPayrollDiffService().diff(serviceCtx, runA, runB)
  const scopedRows = result.rows.filter((row) => contractIds.has(row.employment_contract_id))
  const rows: Row[] = scopedRows.map((row) => ({
      person_id: row.person_id,
      employment_contract_id: row.employment_contract_id,
      person_name_ar: row.person_name_ar,
      master_job_number: row.master_job_number,
      job_title_ar: row.job_title_ar,
      site_name_ar: row.site_name_ar,
      department_name_ar: row.department_name_ar,
      start_date: row.start_date,
      line_type: row.line_type,
      before: row.before,
      after: row.after,
      delta: row.delta,
      reason: row.reason,
      reason_ref: row.reason_ref,
  }))
  const totalRowCount = rows.length
  const total = (key: 'before' | 'after' | 'delta'): string => Money.sum(scopedRows.map((row) => {
    const value = key === 'before' ? row.before : key === 'after' ? row.after : row.delta
    return value === null ? Money.zero(4) : Money.of(value, 4)
  }), 4).toString()
  return fixedResult('payroll_version_diff', rows, ctx, {
    totals: {
      before: { value: total('before'), row_count: totalRowCount },
      after: { value: total('after'), row_count: totalRowCount },
      delta: { value: total('delta'), row_count: totalRowCount },
    },
    totalRowCount,
  })
}

export async function runCleaningReport(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('cleaning_report', ctx)
  const importService = createImportService()
  const batchId = optionalParam(params, 'import_batch_id') ?? optionalParam(params, 'batch_id')
  let batchIds: string[]
  if (batchId) {
    const batchQuery = fixedScoped({
      text: `SELECT b.id FROM import_batch b
               LEFT JOIN site s
                 ON s.id = b.site_id AND s.legal_entity_id = b.legal_entity_id
              WHERE b.id = $1 AND b.legal_entity_id = $2`,
      values: [batchId, ctx.principal.legalEntityId],
    }, ctx, { legal_entity: 'b.legal_entity_id', client: 's.client_id', site: 'b.site_id' })
    const { rows: visibleBatches } = await appPool().query<{ id: string }>(batchQuery.text, batchQuery.values)
    if (visibleBatches.length === 0) {
      if (!hasEntityWideScope(ctx, ctx.principal.legalEntityId)) {
        requireEntityWideScope(ctx, ctx.principal.legalEntityId, 'cleaning report for an out-of-scope batch')
      }
      throw new NotFoundException('import batch not found')
    }
    batchIds = [batchId]
  } else {
    const period = reportPeriod(params, ctx)
    const [yearText, monthText] = period.split('-')
    const year = Number(yearText)
    const month = Number(monthText)
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const from = businessDateStart(`${period}-01`)
    const to = businessDateStart(nextBusinessDate(`${period}-${String(lastDay).padStart(2, '0')}`))
    const batchQuery = fixedScoped({
      text: `SELECT b.id FROM import_batch b
              LEFT JOIN site s
                ON s.id = b.site_id AND s.legal_entity_id = b.legal_entity_id
             WHERE b.legal_entity_id = $1 AND b.imported_at >= $2::timestamptz
               AND b.imported_at < $3::timestamptz`,
      values: [ctx.principal.legalEntityId, from, to],
    }, ctx, { legal_entity: 'b.legal_entity_id', client: 's.client_id', site: 'b.site_id' })
    const { rows: visibleBatches } = await appPool().query<{ id: string }>(batchQuery.text, batchQuery.values)
    batchIds = visibleBatches.map((row) => row.id)
  }
  const visiblePersonIds = await scopedReportPersonIds(ctx)
  const serviceCtx = entityBoundServiceContext(ctx)
  const reports = await Promise.all(batchIds.map((id) => importService.cleaningReport(id, serviceCtx)))
  const rows: Row[] = reports.flatMap((report) => [
    ...report.rows.map((group) => ({
      import_batch_id: report.import_batch_id,
      status: report.status,
      row_kind: 'rule',
      rule: group.rule,
      action: group.action,
      parameter_values: group.parameter_values,
      action_count: group.action_count,
      punch_count: group.punch_count,
    })),
    ...report.quarantined.map((entry) => ({
      import_batch_id: report.import_batch_id,
      status: report.status,
      row_kind: 'quarantined',
      rule: null,
      action: null,
      parameter_values: [],
      action_count: null,
      punch_count: null,
      review_item_id: entry.review_item_id,
      sighting_id: entry.sighting_id,
      punch_id: entry.punch.id,
      candidate_person_ids: entry.candidate_person_ids.filter((personId) => visiblePersonIds.has(personId)),
    })),
  ])
  const totalActions = reports.reduce((sum, report) => sum + report.action_total_row_count, 0)
  const totalGroups = reports.reduce((sum, report) => sum + report.total_row_count, 0)
  const totalQuarantined = reports.reduce((sum, report) => sum + report.quarantined_total_row_count, 0)
  const warnings = reports.reduce((sum, report) => sum + report.warnings.length, 0)
  const kpis = {
    parsed_rows: String(reports.reduce((sum, report) => sum + report.totals.parsed_rows, 0)),
    punch_events_inserted: String(reports.reduce((sum, report) => sum + report.totals.punch_events_inserted, 0)),
    punches_quarantined: String(reports.reduce((sum, report) => sum + report.totals.punches_quarantined, 0)),
  }
  return fixedResult('cleaning_report', rows, ctx, {
    totalRowCount: rows.length,
    kpis: {
      ...kpis,
      action_total_row_count: String(totalActions),
      group_total_row_count: String(totalGroups),
      quarantined_total_row_count: String(totalQuarantined),
      warning_count: String(warnings),
    },
  })
}

export async function runRosterVariance(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('roster_variance', ctx)
  const period = reportPeriod(params, ctx)
  const departmentScope = fixedScoped({
    text: `SELECT d.id AS department_id
             FROM department d
             JOIN site s ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id
            WHERE d.legal_entity_id = $1`,
    values: [ctx.principal.legalEntityId],
  }, ctx, {
    legal_entity: 'd.legal_entity_id',
    client: 's.client_id',
    site: 'd.site_id',
    department: 'd.id',
  })
  const { rows: departmentRows } = await appPool().query<{ department_id: string }>(departmentScope.text, departmentScope.values)
  const allowedDepartments = departmentRows.map((row) => row.department_id).toSorted()
  if (allowedDepartments.length === 0) return fixedResult('roster_variance', [], ctx)
  // The month read consults no page/limit (W3-5): the whole scoped set is returned.
  const query: VarianceReadQuery = {
    period,
    ...(optionalParam(params, 'client') ? { client: optionalParam(params, 'client') } : {}),
    ...(optionalParam(params, 'site') ? { site: optionalParam(params, 'site') } : {}),
    ...(optionalParam(params, 'contract') ? { contract: optionalParam(params, 'contract') } : {}),
    ...(optionalParam(params, 'department') ? { department: optionalParam(params, 'department') } : {}),
  }
  const service = createDeclarationService()
  const entityContext = entityBoundServiceContext(ctx)
  // W3-5: the caller's department scope is applied in SQL (`= ANY(...)`), never after the fetch.
  const monthRows = await service.varianceMonth(entityContext, query, allowedDepartments)
  const rows: Row[] = monthRows.map((row) => {
    const daily: Record<string, number | null> = {}
    for (let index = 0; index < 31; index += 1) {
      const key = `d${String(index + 1).padStart(2, '0')}_rostered_hours`
      // Days past the month's end are NULL; a roster-less day inside it is an exact zero.
      daily[key] = index < row.rostered_seconds_by_day.length
        ? (row.rostered_seconds_by_day[index] ?? 0)
        : null
    }
    return {
      department_id: row.department_id,
      department_name_ar: row.department_name_ar,
      site_id: row.site_id,
      site_name_ar: row.site_name_ar,
      period: row.period,
      declared_heads: row.declared_heads,
      employed_heads: row.employed_heads,
      head_gap: row.head_gap,
      declared_seconds: row.declared_seconds,
      roster_seconds: row.roster_seconds,
      seconds_gap: row.seconds_gap,
      unmapped_codes: row.unmapped_codes,
      // The month measures again as `hours` so the calendar's totals block prints from the wire
      // without the page converting seconds (W3-5); the int seconds fields remain for the month report.
      declared_hours: row.declared_seconds,
      rostered_hours: row.roster_seconds,
      variance_hours: row.seconds_gap,
      ...daily,
    }
  })
  return fixedResult('roster_variance', rows, ctx, {
    totalRowCount: rows.length,
  })
}

function profitabilityRange(params: Record<string, unknown>, ctx: ScopeContext): { from: string; to: string } {
  const period = optionalParam(params, 'period') ?? ctx.asOf.slice(0, 7)
  const from = optionalParam(params, 'from') ?? period
  const to = optionalParam(params, 'to') ?? period
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(from) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(to) || from > to) {
    throw invalidFixedParams('from and to must be an ordered YYYY-MM range', { parameter: 'from/to' })
  }
  return { from, to }
}

function profitabilityScopeKind(params: Record<string, unknown>, ctx: ScopeContext): ProfitabilityReadQuery['scope_kind'] {
  const explicit = optionalParam(params, 'scope_kind')
  const scopeKind = explicit ?? (ctx.scopes.find((scope) => scope.kind !== 'legal_entity')?.kind ?? 'site')
  if (scopeKind !== 'site' && scopeKind !== 'commercial_contract' && scopeKind !== 'work_package' && scopeKind !== 'client' && scopeKind !== 'department') {
    throw invalidFixedParams('scope_kind must be site or commercial_contract', { parameter: 'scope_kind' })
  }
  return scopeKind
}

async function profitabilityScopeRefs(
  scopeKind: ProfitabilityReadQuery['scope_kind'],
  from: string,
  to: string,
  ctx: ScopeContext,
): Promise<string[]> {
  const joins = `LEFT JOIN department d
                   ON ps.scope_kind = 'department' AND d.id = ps.scope_ref
                  AND d.legal_entity_id = ps.legal_entity_id
                 LEFT JOIN site s
                   ON s.legal_entity_id = ps.legal_entity_id
                  AND (s.id = CASE WHEN ps.scope_kind = 'site' THEN ps.scope_ref END
                    OR s.id = d.site_id)
                 LEFT JOIN work_package wp
                   ON ps.scope_kind = 'work_package' AND wp.id = ps.scope_ref
                  AND wp.legal_entity_id = ps.legal_entity_id
                 LEFT JOIN commercial_contract cc
                   ON ps.scope_kind = 'commercial_contract' AND cc.id = ps.scope_ref
                  AND cc.legal_entity_id = ps.legal_entity_id`
  const scopeColumns: Partial<Record<ScopeKind, string>> = {}
  scopeColumns.legal_entity = 'ps.legal_entity_id'
  if (ctx.scopes.some((scope) => scope.kind === 'client')) {
    scopeColumns.client = scopeKind === 'client' ? 'ps.scope_ref' : 'COALESCE(s.client_id, cc.client_id, wp.client_id)'
  }
  if (ctx.scopes.some((scope) => scope.kind === 'site')) {
    scopeColumns.site = scopeKind === 'site' ? 'ps.scope_ref' : 's.id'
  }
  if (ctx.scopes.some((scope) => scope.kind === 'department')) scopeColumns.department = scopeKind === 'department' ? 'ps.scope_ref' : 'NULL::text'
  if (ctx.scopes.some((scope) => scope.kind === 'work_package')) scopeColumns.work_package = scopeKind === 'work_package' ? 'ps.scope_ref' : 'NULL::text'
  const query = fixedScoped({
    text: `SELECT ps.scope_ref
             FROM profitability_snapshot ps
             ${joins}
            WHERE ps.legal_entity_id = $1 AND ps.scope_kind = $2 AND ps.period >= $3 AND ps.period <= $4`,
    values: [ctx.principal.legalEntityId, scopeKind, from, to],
  }, ctx, scopeColumns)
  const { rows } = await appPool().query<{ scope_ref: string }>(query.text, query.values)
  return [...new Set(rows.map((row) => row.scope_ref))]
}

async function profitabilityQueries(params: Record<string, unknown>, ctx: ScopeContext): Promise<ProfitabilityReadQuery[]> {
  const scopeKind = profitabilityScopeKind(params, ctx)
  const scopeRef = optionalParam(params, 'scope_ref')
  const { from, to } = profitabilityRange(params, ctx)
  if (!scopeRef && optionalParam(params, 'scope_kind')) {
    throw invalidFixedParams('scope_ref is required with scope_kind', { parameter: 'scope_ref' })
  }
  const refs = await profitabilityScopeRefs(scopeKind, from, to, ctx)
  if (scopeRef) {
    return refs.includes(scopeRef) ? [{ scope_kind: scopeKind, scope_ref: scopeRef, from, to }] : []
  }
  return refs.map((ref) => ({ scope_kind: scopeKind, scope_ref: ref, from, to }))
}

export async function runProfitability(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('profitability', ctx)
  const queries = await profitabilityQueries(params, ctx)
  const serviceCtx = entityBoundServiceContext(ctx)
  const results = await Promise.all(queries.map((query) => createProfitabilityService().read(serviceCtx, query)))
  const counts: Record<string, number> = {}
  for (const result of results) {
    for (const [key, value] of Object.entries(result.row_counts)) counts[key] = (counts[key] ?? 0) + value
  }
  const rows: Row[] = results.flatMap((result) => result.rows.map((row) => ({
    id: row.id,
    scope_kind: row.scope_kind,
    scope_ref: row.scope_ref,
    period: row.period,
    revenue: row.revenue,
    labour_cost: row.labour_cost,
    non_labour_cost: row.non_labour_cost,
    special_month_gap: row.special_month_gap,
    roster_variance: row.roster_variance,
    margin: row.margin,
    coverage_gap: row.coverage_gap,
    unbilled_cost: row.unbilled_cost,
    corrections_applied: row.corrections_applied,
    cost_basis: row.cost_basis,
    row_counts: row.row_counts,
    invoice_ids: row.invoice_ids,
    credit_note_ids: row.credit_note_ids,
    payroll_run_ids: row.payroll_run_ids,
    computed_at: row.computed_at,
    trace_id: row.trace_id,
  })))
  const kpis = Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, String(value)]))
  return fixedResult('profitability', rows, ctx, { kpis })
}

export async function runSpecialPeriodGap(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('special_period_gap', ctx)
  const queries = await profitabilityQueries(params, ctx)
  const serviceCtx = entityBoundServiceContext(ctx)
  const results = await Promise.all(queries.map((query) => createProfitabilityService().read(serviceCtx, query)))
  const rows: Row[] = results.flatMap((result) => result.lines.special_month_gap.map((line) => ({
    scope_ref: line.scope_ref,
    period: line.period,
    amount: line.amount,
    row_count: line.row_count,
    trace_id: line.trace_id,
  })))
  return fixedResult('special_period_gap', rows, ctx, {
    kpis: { row_count: String(results.reduce((sum, result) => sum + (result.row_counts['special_month_gap'] ?? 0), 0)) },
  })
}

function coverageQuery(params: Record<string, unknown>, page: number): CoverageReadQuery {
  const period = optionalParam(params, 'period')
  if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw invalidFixedParams('period must use YYYY-MM', { parameter: 'period' })
  }
  const department = optionalParam(params, 'department')
  return {
    contract: optionalParam(params, 'commercial_contract_id') ?? requiredParam(params, 'contract'),
    page,
    limit: 500,
    ...(department ? { department } : {}),
    ...(period ? { period } : {}),
  }
}

export async function runCoverageCommitment(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('coverage_commitment', ctx)
  const service = createCoverageService()
  const period = reportPeriod(params, ctx)
  const explicitContract = optionalParam(params, 'commercial_contract_id') ?? optionalParam(params, 'contract')
  let contracts = explicitContract ? [explicitContract] : []
  if (contracts.length === 0) {
    const scopeColumns: Partial<Record<ScopeKind, string>> = {}
    scopeColumns.legal_entity = 'cs.legal_entity_id'
    if (ctx.scopes.some((scope) => scope.kind === 'client')) scopeColumns.client = 'cc.client_id'
    if (ctx.scopes.some((scope) => scope.kind === 'site')) scopeColumns.site = 'd.site_id'
    if (ctx.scopes.some((scope) => scope.kind === 'department')) scopeColumns.department = 'cs.department_id'
    if (ctx.scopes.some((scope) => scope.kind === 'work_package')) scopeColumns.work_package = 'wp.id'
    const query = fixedScoped({
      text: `SELECT cs.commercial_contract_id
               FROM coverage_commitment_snapshot cs
               JOIN commercial_contract cc
                 ON cc.id = cs.commercial_contract_id AND cc.legal_entity_id = cs.legal_entity_id
               JOIN department d
                 ON d.id = cs.department_id AND d.legal_entity_id = cs.legal_entity_id
               LEFT JOIN work_package wp
                 ON wp.commercial_contract_id = cc.id AND wp.legal_entity_id = cc.legal_entity_id
              WHERE cs.legal_entity_id = $1 AND cs.period = $2`,
      values: [ctx.principal.legalEntityId, period],
    }, ctx, scopeColumns)
    const { rows: contractRows } = await appPool().query<{ commercial_contract_id: string }>(query.text, query.values)
    contracts = [...new Set(contractRows.map((row) => row.commercial_contract_id))]
  }
  const rows: Array<{ row: Row; department: string }> = []
  const serviceCtx = entityBoundServiceContext(ctx)
  for (const contract of contracts) {
    const departmentsQuery = fixedScoped({
      text: `SELECT DISTINCT cs.department_id
               FROM coverage_commitment_snapshot cs
               JOIN commercial_contract cc
                 ON cc.id = cs.commercial_contract_id AND cc.legal_entity_id = cs.legal_entity_id
               JOIN department d
                 ON d.id = cs.department_id AND d.legal_entity_id = cs.legal_entity_id
               LEFT JOIN site s
                 ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id
               LEFT JOIN work_package wp
                 ON wp.commercial_contract_id = cc.id AND wp.legal_entity_id = cc.legal_entity_id
              WHERE cs.legal_entity_id = $1 AND cs.commercial_contract_id = $2 AND cs.period = $3`,
      values: [ctx.principal.legalEntityId, contract, period],
    }, ctx, {
      legal_entity: 'cs.legal_entity_id',
      client: 'cc.client_id',
      site: 'd.site_id',
      department: 'cs.department_id',
      work_package: 'wp.id',
    })
    const { rows: allowedDepartmentRows } = await appPool().query<{ department_id: string }>(departmentsQuery.text, departmentsQuery.values)
    const allowedDepartments = new Set(allowedDepartmentRows.map((row) => row.department_id))
    if (allowedDepartments.size === 0) continue
    const first = await service.read(serviceCtx, coverageQuery({ ...params, period, contract }, 1))
    rows.push(...first.rows
      .filter((row) => allowedDepartments.has(row.department_id))
      .map((row: CoverageCommitmentSnapshotRow) => ({ row: {
        commercial_contract_id: row.commercial_contract_id,
        department_id: row.department_id,
        period: row.period,
        declared_posts: row.declared_posts,
        declared_seconds: row.declared_seconds,
        employed_heads: row.employed_heads,
        employed_roster_seconds: row.employed_roster_seconds,
        delivered_seconds: row.delivered_seconds,
        ot_covered_seconds: row.ot_covered_seconds,
        coverage_pct: row.coverage_pct,
        gap_seconds: row.gap_seconds,
        gap_value: row.gap_value,
        ot_cover_margin: row.ot_cover_margin,
        declaration_ids: row.declaration_ids,
        trace_id: row.trace_id,
        computed_at: row.computed_at,
      }, department: row.department_id })))
    for (let page = 2; (page - 1) * 500 < first.total_row_count; page += 1) {
      const next = await service.read(serviceCtx, coverageQuery({ ...params, period, contract }, page))
      if (next.rows.length === 0) break
      rows.push(...next.rows
        .filter((row) => allowedDepartments.has(row.department_id))
        .map((row: CoverageCommitmentSnapshotRow) => ({ row: {
          commercial_contract_id: row.commercial_contract_id,
          department_id: row.department_id,
          period: row.period,
          declared_posts: row.declared_posts,
          declared_seconds: row.declared_seconds,
          employed_heads: row.employed_heads,
          employed_roster_seconds: row.employed_roster_seconds,
          delivered_seconds: row.delivered_seconds,
          ot_covered_seconds: row.ot_covered_seconds,
          coverage_pct: row.coverage_pct,
          gap_seconds: row.gap_seconds,
          gap_value: row.gap_value,
          ot_cover_margin: row.ot_cover_margin,
          declaration_ids: row.declaration_ids,
          trace_id: row.trace_id,
          computed_at: row.computed_at,
        }, department: row.department_id })))
    }
  }
  const mapped = rows.map(({ row }) => {
    const { id: _id, legal_entity_id: _legalEntityId, ...fields } = row
    return fields
  })
  const departmentCounts: Record<string, number> = {}
  for (const { department } of rows) departmentCounts[department] = (departmentCounts[department] ?? 0) + 1
  return fixedResult('coverage_commitment', mapped, ctx, {
    totalRowCount: mapped.length,
    kpis: Object.fromEntries(Object.entries(departmentCounts).map(([key, value]) => [`department_${key}_rows`, String(value)])),
  })
}

export async function runAdvancesReconciliation(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('advances_reconciliation', ctx)
  const personIds = await scopedReportPersonIds(ctx)
  if (personIds.size === 0) return fixedResult('advances_reconciliation', [], ctx)
  const cycle = optionalParam(params, 'cycle') ?? reportPeriod(params, ctx)
  // P5 advances and reconciliation rows carry no employment_contract_id, so the scoped
  // person cohort is the available attribution rule for this service response.
  const result = await createAdvanceReconciliationService().reconcile(entityBoundServiceContext(ctx), cycle, {
    raiseQueueItems: false,
    personIds: [...personIds],
  })
  const unmatched = result.unmatched_rows.filter((row) => personIds.has(row.person_id))
  const rows = unmatched.map((row) => ({
    pay_cycle_id: result.pay_cycle_id,
    header_vouchered_total: result.vouchered_total,
    header_withheld_total: result.withheld_total,
    header_gap: result.gap,
    person_id: row.person_id,
    voucher_no: row.voucher_no,
    vouchered: row.vouchered,
    withheld: row.withheld,
    gap: row.gap,
    total_row_count: result.total_row_count,
  }))
  return fixedResult('advances_reconciliation', rows, ctx, {
    totalRowCount: rows.length,
    kpis: {
      vouchered_total: result.vouchered_total,
      withheld_total: result.withheld_total,
      gap: result.gap,
    },
    kpiFields: {
      vouchered_total: 'header_vouchered_total',
      withheld_total: 'header_withheld_total',
      gap: 'header_gap',
    },
  })
}

export async function runOpeningBalanceReconciliation(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('opening_balance_reconciliation', ctx)
  requireEntityWideScope(ctx, ctx.principal.legalEntityId, 'opening balance reconciliation')
  const batchId = optionalParam(params, 'batch_id')
  if (!batchId) return fixedResult('opening_balance_reconciliation', [], ctx)
  await createOpeningBalanceBatchService().get(batchId, ctx)
  const controls = await createMigrationControlTotalService().list(batchId, ctx)
  const rows: Row[] = controls.map((row) => ({
    key: row.key,
    label_ar: row.label_ar,
    unit: row.unit,
    control_value: row.control_value,
    system_value: row.system_value,
    live_value: row.live_value,
    difference: row.difference,
    status: row.status,
    explanation_note: row.explanation_note,
    source_document_key: row.source_document_key,
    supplied_by: row.supplied_by,
  }))
  const statuses = { pending: 0, match: 0, mismatch: 0, explained: 0 }
  for (const row of controls) statuses[row.status] += 1
  return fixedResult('opening_balance_reconciliation', rows, ctx, {
    kpis: Object.fromEntries(Object.entries(statuses).map(([key, value]) => [`${key}_count`, String(value)])),
  })
}

type EosPerson = {
  id: string
  legal_entity_id: string
  name_ar: string
  master_job_number: string
  hire_date: string
  pay_rate_kind: 'monthly' | 'daily' | 'hourly' | null
  site_id: string | null
  client_id: string | null
  department_id: string | null
  work_package_id: string | null
  total_row_count: string
}

type FixedEosRow = {
  id: string | null
  person_id: string
  person_name_ar: string
  master_job_number: string
  as_of: string
  hire_date: string
  service_days: number | null
  service_years: string | null
  last_basic_wage: string | null
  reason: 'no_active_contract' | 'eos_wage_base_unsupported' | 'not_computed' | null
  template_code: string | null
  enrolment_date: string | null
  enrolled_service_share: string | null
  accrued: string | null
  trace_id: string | null
  confirmed: boolean
}

function eosPersonScopeColumns(): Partial<Record<ScopeKind, string>> {
  return {
    legal_entity: 'p.legal_entity_id',
    client: 'COALESCE(wp.client_id, s.client_id)',
    site: 'ec.site_id',
    department: 'ec.department_id',
    work_package: 'ec.work_package_id',
  }
}

async function scopedEosPersons(
  ctx: ScopeContext,
  asOf: string,
  personId?: string,
  onlyActivePeople = false,
  // Only the EOS report itself is capped (R-19); scope sets for other runners must be complete.
  rowLimit?: number,
): Promise<EosPerson[]> {
  const values: unknown[] = [asOf, ctx.principal.legalEntityId]
  const personFilter = personId ? ` AND p.id = $${values.push(personId)}` : ''
  const activeFilter = onlyActivePeople ? " AND p.status = 'active'" : ''
  const scopedQuery = fixedScoped({
    text: `SELECT p.id, p.legal_entity_id, p.name_ar, p.master_job_number,
                  to_char(p.hire_date, 'YYYY-MM-DD') AS hire_date,
                  ec.pay_rate_kind, ec.site_id, COALESCE(wp.client_id, s.client_id) AS client_id,
                  ec.department_id, ec.work_package_id, count(*) OVER()::text AS total_row_count
             FROM person p
             LEFT JOIN LATERAL (
               SELECT c.site_id, c.department_id, c.work_package_id, c.pay_rate_kind
                 FROM employment_contract c
                WHERE c.person_id = p.id AND c.legal_entity_id = p.legal_entity_id
                  AND c.status = 'active' AND c.effective_from <= $1::date
                  AND (c.effective_to IS NULL OR $1::date < c.effective_to)
                ORDER BY c.is_primary DESC, c.effective_from DESC, c.id LIMIT 1
             ) ec ON TRUE
             LEFT JOIN site s ON s.id = ec.site_id AND s.legal_entity_id = p.legal_entity_id
             LEFT JOIN work_package wp ON wp.id = ec.work_package_id AND wp.legal_entity_id = p.legal_entity_id
            WHERE p.legal_entity_id = $2${activeFilter}${personFilter}`,
    values,
  }, ctx, eosPersonScopeColumns())
  const query = rowLimit === undefined
    ? { text: `SELECT * FROM (${scopedQuery.text}) AS scoped_person ORDER BY id`, values: scopedQuery.values }
    : {
        text: `SELECT * FROM (${scopedQuery.text}) AS scoped_person ORDER BY id LIMIT $${scopedQuery.values.length + 1}`,
        values: [...scopedQuery.values, rowLimit],
      }
  const { rows } = await appPool().query<EosPerson>(query.text, query.values)
  return rows
}

async function scopedReportPersonIds(ctx: ScopeContext): Promise<Set<string>> {
  // Establish the permitted person cohort before an entity-level service query runs.
  const persons = await scopedEosPersons(ctx, ctx.asOf)
  return new Set(persons.map((person) => person.id))
}

async function scopedReportEmploymentContractIds(ctx: ScopeContext): Promise<Set<string>> {
  const query = fixedScoped({
    text: `SELECT c.id
             FROM employment_contract c
             JOIN site s ON s.id = c.site_id AND s.legal_entity_id = c.legal_entity_id
             LEFT JOIN work_package wp
               ON wp.id = c.work_package_id AND wp.legal_entity_id = c.legal_entity_id
            WHERE c.legal_entity_id = $1`,
    values: [ctx.principal.legalEntityId],
  }, ctx, {
    legal_entity: 'c.legal_entity_id',
    client: 'COALESCE(wp.client_id, s.client_id)',
    site: 'c.site_id',
    department: 'c.department_id',
    work_package: 'c.work_package_id',
  })
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  return new Set(rows.map((row) => row.id))
}

export async function assertEosPersonVisible(personId: string, asOf: string, ctx: ScopeContext): Promise<void> {
  fixedRead('eos_accrual', ctx)
  const persons = await scopedEosPersons(ctx, asOf, personId)
  if (persons.length === 0) {
    throw new NotFoundException('person not found in the current report scope')
  }
}

export async function runEosAccrual(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('eos_accrual', ctx)
  const asOf = optionalParam(params, 'as_of') ?? ctx.asOf
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    throw invalidFixedParams('as_of must use YYYY-MM-DD', { parameter: 'as_of' })
  }
  // Person rows establish the permitted cohort before the stored EOS view is read (R-11/A-19).
  const persons = await scopedEosPersons(ctx, asOf, undefined, true, ROW_LIMIT)
  if (persons.length === 0) return fixedResult('eos_accrual', [], ctx)
  const personIds = persons.map((person) => person.id)
  const scopedStoredRows = fixedScoped({
    text: `SELECT r.legal_entity_id, r.id, r.person_id, r.person_name_ar, r.master_job_number,
                  r.as_of, r.hire_date, r.service_days, r.service_years, r.last_basic_wage,
                  r.reason, r.template_code, r.enrolment_date, r.enrolled_service_share,
                  r.accrued, r.trace_id, r.confirmed
             FROM rm_fixed_eos_accrual r
            WHERE r.legal_entity_id = $1 AND r.as_of <= $2::date
              AND r.person_id = ANY($3::text[])`,
    values: [ctx.principal.legalEntityId, asOf, personIds],
  }, entityBoundServiceContext(ctx), { legal_entity: 'r.legal_entity_id' })
  const storedLimitParameter = `$${scopedStoredRows.values.length + 1}`
  const rowsQuery = {
    text: `SELECT DISTINCT ON (r.person_id)
                  r.id, r.person_id, r.person_name_ar, r.master_job_number,
                  to_char(r.as_of, 'YYYY-MM-DD') AS as_of,
                  to_char(r.hire_date, 'YYYY-MM-DD') AS hire_date,
                  r.service_days, r.service_years, r.last_basic_wage, r.reason,
                  r.template_code, to_char(r.enrolment_date, 'YYYY-MM-DD') AS enrolment_date,
                  r.enrolled_service_share, r.accrued, r.trace_id, r.confirmed
             FROM (${scopedStoredRows.text}) r
            ORDER BY r.person_id, r.as_of DESC, r.id DESC
            LIMIT ${storedLimitParameter}`,
    values: [...scopedStoredRows.values, ROW_LIMIT],
  }
  const { rows: stored } = await appPool().query<FixedEosRow>(rowsQuery.text, rowsQuery.values)
  const storedByPerson = new Map<string, FixedEosRow>()
  for (const row of stored) {
    storedByPerson.set(row.person_id, row)
  }
  const allRows: FixedEosRow[] = persons.map((person) => {
    const storedRow = storedByPerson.get(person.id)
    if (storedRow) return storedRow
    const reason = person.pay_rate_kind === null
      ? 'no_active_contract'
      : person.pay_rate_kind === 'monthly'
        ? 'not_computed'
        : 'eos_wage_base_unsupported'
    return {
      id: null,
      person_id: person.id,
      person_name_ar: person.name_ar,
      master_job_number: person.master_job_number,
      as_of: asOf,
      hire_date: person.hire_date,
      service_days: null,
      service_years: null,
      last_basic_wage: null,
      reason,
      template_code: null,
      enrolment_date: null,
      enrolled_service_share: null,
      accrued: null,
      trace_id: null,
      confirmed: false,
    }
  })
  return fixedResult('eos_accrual', allRows, ctx, {
    totalRowCount: Number(persons[0]?.total_row_count ?? '0'),
  })
}

export async function runAuditTimeline(params: Record<string, unknown>, ctx: ScopeContext) {
  fixedRead('audit_timeline', ctx)
  requireEntityWideScope(ctx, ctx.principal.legalEntityId, 'audit timeline')
  const from = optionalParam(params, 'from')
  const to = optionalParam(params, 'to')
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw invalidFixedParams('from must use YYYY-MM-DD', { parameter: 'from' })
  if (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw invalidFixedParams('to must use YYYY-MM-DD', { parameter: 'to' })
  const entityType = optionalParam(params, 'entity_type')
  const entityId = optionalParam(params, 'entity_id')
  const actorId = optionalParam(params, 'actor_id')
  const limit = Math.min(optionalInteger(params, 'limit', 500), ROW_LIMIT)
  if (from && to && from > to) throw invalidFixedParams('from must not be after to', { parameter: 'from/to' })
  let fromInstant: string | undefined
  let toExclusive: string | undefined
  try {
    if (from) fromInstant = businessDateStart(from)
    // The audit API accepts an exclusive instant after its inclusive `to` business date.
    if (to) toExclusive = businessDateStart(nextBusinessDate(to))
  } catch {
    throw invalidFixedParams('from and to must be real business dates', { parameter: 'from/to' })
  }
  const rows: AuditEvent[] = []
  let totalRowCount = 0
  for (let offset = 0; offset < ROW_LIMIT; offset += limit) {
    const pageLimit = Math.min(limit, ROW_LIMIT - offset)
    const result = await createAuditWriter().query({
      legalEntityId: ctx.principal.legalEntityId,
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
      ...(actorId ? { actorId } : {}),
      ...(fromInstant ? { from: fromInstant } : {}),
      ...(toExclusive ? { to: toExclusive } : {}),
      limit: pageLimit,
      offset,
    })
    rows.push(...result.rows)
    totalRowCount = result.total_row_count
    if (rows.length >= totalRowCount || result.rows.length < pageLimit) break
  }
  const mapped = rows.map((event) => ({
    id: event.id,
    at: event.at,
    actor_id: event.actorId,
    actor_role: event.actorRole,
    realm: event.realm,
    entity_type: event.entityType,
    entity_id: event.entityId,
    action: event.action,
    before: projectAuditPayload(event.entityType, event.before, ctx),
    after: projectAuditPayload(event.entityType, event.after, ctx),
    reason: event.reason,
    reason_code_id: event.reasonCodeId,
    ip: event.ip,
    station: event.station,
    request_id: event.requestId,
  }))
  return fixedResult('audit_timeline', mapped, ctx, { totalRowCount })
}
