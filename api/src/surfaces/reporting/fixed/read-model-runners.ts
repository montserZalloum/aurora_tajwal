import { DOMAIN_ERROR_CODES, DomainError, type ReportDefinition } from '@tajwal/contracts'
import { type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import {
  dateRangeFilter,
  decimalPercent,
  equalFilter,
  entityBoundContext,
  fixedScoped,
  invalidFixedParams,
  monthBounds,
  optionalParam,
  readModelReport,
  readModelCount,
  requiredParam,
} from './common.js'
import { ensureRootPermission } from '../root-permissions.js'

type ReportRow = Record<string, unknown>

function entityScoped(query: { text: string; values: unknown[] }, ctx: ScopeContext) {
  return fixedScoped(query, entityBoundContext(ctx), { legal_entity: 'rc.legal_entity_id' })
}

async function exceptionReasonCodes(rows: readonly ReportRow[], ctx: ScopeContext): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row['reason_code_id']).filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return new Map()
  const query = entityScoped({
    text: `SELECT rc.id, rc.code FROM reason_code rc
            WHERE rc.legal_entity_id = $1 AND rc.id = ANY($2::text[])`,
    values: [ctx.principal.legalEntityId, ids],
  }, ctx)
  const { rows: codes } = await appPool().query<{ id: string; code: string }>(query.text, query.values)
  return new Map(codes.map((row) => [row.id, row.code]))
}

async function allExceptionReasonCodes(ctx: ScopeContext): Promise<Array<{ id: string; code: string; domain: string }>> {
  const query = entityScoped({
    text: `SELECT rc.id, rc.code, rc.domain FROM reason_code rc
            WHERE rc.legal_entity_id = $1`,
    values: [ctx.principal.legalEntityId],
  }, ctx)
  const { rows } = await appPool().query<{ id: string; code: string; domain: string }>(query.text, query.values)
  return rows
}

async function reasonCodeIdFor(ctx: ScopeContext, value: string): Promise<string | undefined> {
  const query = entityScoped({
    text: `SELECT rc.id FROM reason_code rc
            WHERE rc.legal_entity_id = $1 AND (rc.id = $2 OR rc.code = $2)`,
    values: [ctx.principal.legalEntityId, value],
  }, ctx)
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  return rows[0]?.id
}

async function fullSetReasonedCount(
  params: Record<string, unknown>,
  ctx: ScopeContext,
  filters: readonly NonNullable<ReportDefinition['filters']>[],
): Promise<number> {
  const codes = await allExceptionReasonCodes(ctx)
  const reasonedCodes = codes.filter((row) => row.code !== 'MIG-UNEXPLAINED')
  if (reasonedCodes.length === 0) return 0
  const reasonedFilter: NonNullable<ReportDefinition['filters']> = {
    any: reasonedCodes.map((row) => equalFilter('reason_code_id', row.id)),
  }
  return readModelCount('exceptions_ledger', params, ctx, [...filters, reasonedFilter])
}

export async function runExceptionsLedger(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:exceptions_ledger', ctx)
  const filters: NonNullable<ReportDefinition['filters']>[] = []
  const period = optionalParam(params, 'period')
  if (period) {
    const bounds = monthBounds(period)
    filters.push(dateRangeFilter('at', bounds.from, bounds.to))
  }
  const actor = optionalParam(params, 'actor')
  if (actor) filters.push(equalFilter('actor_id', actor))
  const site = optionalParam(params, 'site')
  if (site) filters.push(equalFilter('site_id', site))
  const reasonCodeId = optionalParam(params, 'reason_code_id')
  const reason = optionalParam(params, 'reason')
  if (reasonCodeId || reason) {
    const resolvedId = await reasonCodeIdFor(ctx, reasonCodeId ?? reason!)
    filters.push(equalFilter('reason_code_id', resolvedId ?? '__unknown_reason_code__'))
  }
  const unexplainedValue = params['unexplained']
  const unexplained = unexplainedValue === undefined || unexplainedValue === ''
    ? undefined
    : unexplainedValue === true || unexplainedValue === 'true'
      ? true
      : unexplainedValue === false || unexplainedValue === 'false'
        ? false
        : null
  if (unexplained === null) throw invalidFixedParams('unexplained must be true or false', { parameter: 'unexplained' })
  if (unexplained !== undefined) {
    const reasonCodes = await allExceptionReasonCodes(ctx)
    const selected = reasonCodes.filter((row) => (row.code === 'MIG-UNEXPLAINED') === unexplained)
    filters.push(selected.length === 0
      ? equalFilter('reason_code_id', '__unknown_reason_code__')
      : { any: selected.map((row) => equalFilter('reason_code_id', row.id)) })
  }
  const domain = optionalParam(params, 'domain')
  if (domain) {
    const reasonCodes = await allExceptionReasonCodes(ctx)
    const selected = reasonCodes.filter((row) => row.domain === domain)
    filters.push(selected.length === 0
      ? equalFilter('reason_code_id', '__unknown_reason_code__')
      : { any: selected.map((row) => equalFilter('reason_code_id', row.id)) })
  }

  const result = await readModelReport('exceptions_ledger', params, ctx, filters)
  const reasonedCount = await fullSetReasonedCount(params, ctx, filters)
  const unreasonedCount = result.total_row_count - reasonedCount
  const reasonedPercent = decimalPercent(reasonedCount, result.total_row_count)
  const reasonCodes = await exceptionReasonCodes(result.rows, ctx)
  const rows = result.rows.map((row) => ({
    ...row,
    reason_code: reasonCodes.get(String(row['reason_code_id'] ?? '')) ?? null,
  }))
  return {
    ...result,
    rows,
    kpis: {
      ...result.kpis,
      reasoned_count: String(reasonedCount),
      unreasoned_count: String(unreasonedCount),
      reasoned_percent: reasonedPercent,
    },
  }
}

export async function runSsCoverageExceptions(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:ss_coverage_exceptions', ctx)
  const filters = []
  const period = optionalParam(params, 'period')
  if (period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'الفترة غير صالحة',
        messageEn: 'period must use YYYY-MM',
        details: { parameter: 'period' },
      })
    }
    filters.push(equalFilter('year_month', period))
  }
  return readModelReport('ss_coverage_exceptions', params, ctx, filters)
}

export async function runHireDateCoverage(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:hire_date_coverage', ctx)
  return readModelReport('hire_date_coverage', params, ctx)
}

export async function runCrossStatementDuplicates(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:cross_statement_duplicates', ctx)
  return readModelReport('cross_statement_duplicates', params, ctx)
}

export async function runPayslipStatement(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:payslip_statement', ctx)
  const period = requiredParam(params, 'period')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الفترة غير صالحة',
      messageEn: 'period must use YYYY-MM',
      details: { parameter: 'period' },
    })
  }
  const filters = [equalFilter('period_ref', period)]
  const contractId = optionalParam(params, 'commercial_contract_id')
  if (contractId) filters.push(equalFilter('commercial_contract_id', contractId))
  return readModelReport('payslip_statement', params, ctx, filters)
}

export async function runMonthlyStatement(params: Record<string, unknown>, ctx: ScopeContext) {
  ensureRootPermission('fixed:monthly_statement', ctx)
  const period = requiredParam(params, 'period')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'الفترة غير صالحة',
      messageEn: 'period must use YYYY-MM',
      details: { parameter: 'period' },
    })
  }
  return readModelReport('monthly_statement', params, ctx, [equalFilter('period_ref', period)])
}
