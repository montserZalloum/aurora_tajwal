import { DOMAIN_ERROR_CODES, DomainError, type ReportDefinition } from '@tajwal/contracts'
import { MASKED_VALUE, scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { personInScopeClause, personScopeColumns } from '../../../kernel/identity/index.js'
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

/** The chase list counts only unexplained applications whose override remains applied. */
function chaseCurrentFilter(): NonNullable<ReportDefinition['filters']> {
  return { field: 'chase_current', op: 'eq', value: true }
}

async function exceptionReasonCodes(rows: readonly ReportRow[], ctx: ScopeContext): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row['reason_code_id']).filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return new Map()
  const query = entityScoped({
    text: `SELECT rc.id, rc.name_ar FROM reason_code rc
            WHERE rc.legal_entity_id = $1 AND rc.id = ANY($2::text[])`,
    values: [ctx.principal.legalEntityId, ids],
  }, ctx)
  const { rows: codes } = await appPool().query<{ id: string; name_ar: string }>(query.text, query.values)
  return new Map(codes.map((row) => [row.id, row.name_ar]))
}

async function allExceptionReasonCodes(ctx: ScopeContext): Promise<Array<{ id: string; name_ar: string; domain: string; system_key: string | null }>> {
  const query = entityScoped({
    text: `SELECT rc.id, rc.name_ar, rc.domain, rc.system_key FROM reason_code rc
            WHERE rc.legal_entity_id = $1`,
    values: [ctx.principal.legalEntityId],
  }, ctx)
  const { rows } = await appPool().query<{ id: string; name_ar: string; domain: string; system_key: string | null }>(query.text, query.values)
  return rows
}

async function reasonCodeIdFor(ctx: ScopeContext, value: string): Promise<string | undefined> {
  const query = entityScoped({
    text: `SELECT rc.id FROM reason_code rc
            WHERE rc.legal_entity_id = $1 AND rc.id = $2`,
    values: [ctx.principal.legalEntityId, value],
  }, ctx)
  const { rows } = await appPool().query<{ id: string }>(query.text, query.values)
  const id = rows[0]?.id
  if (!id) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'اختر سبباً متاحاً من قائمة الأسباب',
      messageEn: 'choose an available reason from the reason list',
      details: { reason_code_id: value },
    })
  }
  return id
}

function stringIds(rows: readonly ReportRow[], key: string): string[] {
  return [...new Set(rows.map((row) => row[key]).filter((value): value is string => typeof value === 'string' && value !== ''))]
}

const SYSTEM_ACTOR_AR = 'النظام'
const UNKNOWN_ACTOR_AR = 'مستخدم غير معروف'

function maskedRecord(value: unknown): Record<string, true> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, true>
    : {}
}

/** W3-6: a person name the caller's data scope cannot see resolves to the mask, never the id. */
async function exceptionPersonNames(rows: readonly ReportRow[], ctx: ScopeContext): Promise<Map<string, string>> {
  const ids = stringIds(rows, 'person_id')
  if (ids.length === 0) return new Map()
  const query = scoped(
    { text: 'SELECT p.id, p.name_ar FROM person p WHERE p.id = ANY($1::text[])', values: [ids] },
    ctx,
    personScopeColumns(ctx),
  )
  const scope = personInScopeClause(ctx, query.values, undefined, 'historical')
  const text = scope ? `${query.text} AND ${scope}` : query.text
  const { rows: people } = await appPool().query<{ id: string; name_ar: string }>(text, query.values)
  return new Map(people.map((person) => [person.id, person.name_ar]))
}

/** W3-6: the acting user's display name; a system/absent actor reads «النظام». */
async function exceptionActorNames(rows: readonly ReportRow[], ctx: ScopeContext): Promise<Map<string, string>> {
  const ids = stringIds(rows, 'actor_id')
  if (ids.length === 0) return new Map()
  // A user account is a legal-entity record; the name resolves within the caller's
  // entity whatever narrower grant they hold (W1-6's user_account rule).
  const query = fixedScoped(
    {
      text: "SELECT u.id, CASE WHEN u.is_system THEN 'النظام' ELSE u.display_name END AS display_name " +
        'FROM user_account u WHERE u.id = ANY($1::text[])',
      values: [ids],
    },
    entityBoundContext(ctx),
    { legal_entity: 'u.legal_entity_id' },
  )
  const { rows: actors } = await appPool().query<{ id: string; display_name: string }>(query.text, query.values)
  return new Map(actors.map((actor) => [actor.id, actor.display_name]))
}

async function fullSetReasonedCount(
  params: Record<string, unknown>,
  ctx: ScopeContext,
  filters: readonly NonNullable<ReportDefinition['filters']>[],
): Promise<number> {
  const codes = await allExceptionReasonCodes(ctx)
  const reasonedCodes = codes.filter((row) => row.system_key !== 'migration.unexplained')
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
    const selected = reasonCodes.filter((row) => (row.system_key === 'migration.unexplained') === unexplained)
    filters.push(selected.length === 0
      ? equalFilter('reason_code_id', '__unknown_reason_code__')
      : { any: selected.map((row) => equalFilter('reason_code_id', row.id)) })
  }
  // This same server-side predicate reaches rows and KPI counts through `filters`.
  if (unexplained === true) filters.push(chaseCurrentFilter())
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
  const unexplainedIds = new Set((await allExceptionReasonCodes(ctx))
    .filter((reasonCode) => reasonCode.system_key === 'migration.unexplained').map((reasonCode) => reasonCode.id))
  const personNames = await exceptionPersonNames(result.rows, ctx)
  const actorNames = await exceptionActorNames(result.rows, ctx)
  const named = result.rows.map((row) => {
    const personId = row['person_id']
    const actorId = row['actor_id']
    const masked = { ...maskedRecord(row['_masked']) }
    // W3-6: an out-of-scope person's name masks here, with its `_masked` marker kept.
    if (typeof personId === 'string' && personId !== '' && !personNames.has(personId)) masked.person_name_ar = true
    return {
      ...row,
      reason_code: reasonCodes.get(String(row['reason_code_id'] ?? '')) ?? null,
      unexplained: unexplainedIds.has(String(row['reason_code_id'] ?? '')),
      person_name_ar: typeof personId === 'string' && personId !== ''
        ? personNames.get(personId) ?? MASKED_VALUE
        : null,
      actor_name: typeof actorId === 'string' && actorId !== '' && actorId !== 'system'
        ? actorNames.get(actorId) ?? UNKNOWN_ACTOR_AR
        : SYSTEM_ACTOR_AR,
      ...(Object.keys(masked).length > 0 ? { _masked: masked } : {}),
    }
  })
  return {
    ...result,
    rows: named,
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
