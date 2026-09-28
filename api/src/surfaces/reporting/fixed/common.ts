import {
  Dec,
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  reportDefinitionSchema,
  type FixedReportResult,
  type ReportDefinition,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import { MASKED_VALUE, MissingScopeContext, scoped, type ScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { createReportQueryBuilder, reportHoursFromSeconds } from '../query-builder.service.js'
import { ensureRootPermission } from '../root-permissions.js'
import { semanticFieldsForRoot } from '../semantic.service.js'
import { businessDateStart, nextBusinessDate } from '../../../platform/time.js'

type Row = Record<string, unknown>
type FixedResultOptions = {
  totals?: Record<string, { value: string; row_count: number }>
  kpis?: Record<string, string>
  kpiFields?: Record<string, string>
  totalRowCount?: number
  unfilteredRowCount?: number
}

export function invalidFixedParams(message: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'معاملات التقرير الثابت غير صالحة',
    messageEn: message,
    details,
  })
}

export function fixedScoped(
  query: { text: string; values: unknown[] },
  ctx: ScopeContext,
  columns: Partial<Record<ScopeKind, string>>,
) {
  const scopes = [
    ...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'),
    { kind: 'legal_entity' as const, ref: ctx.principal.legalEntityId },
  ]
  const applicable = Object.fromEntries(Object.entries(columns).filter(([kind]) =>
    kind === 'legal_entity' || scopes.some((scope) => scope.kind === kind),
  )) as Partial<Record<ScopeKind, string>>
  const scopedQuery = scoped(query, { ...ctx, scopes }, applicable)
  const hasUnmappedGrant = scopes.some((scope) =>
    scope.kind !== 'legal_entity' && columns[scope.kind] === undefined,
  )
  if (!hasUnmappedGrant) return scopedQuery
  const connector = /\bwhere\b/i.test(scopedQuery.text) ? 'AND' : 'WHERE'
  return { ...scopedQuery, text: `${scopedQuery.text} ${connector} FALSE` }
}

export function entityBoundContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [{ kind: 'legal_entity', ref: ctx.principal.legalEntityId }],
  }
}

export function requiredParam(params: Record<string, unknown>, key: string): string {
  const value = params[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalidFixedParams(`report parameter ${key} is required`, { parameter: key })
  }
  return value
}

export function optionalParam(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') {
    throw invalidFixedParams(`report parameter ${key} must be a string`, { parameter: key })
  }
  return value
}

function fieldRule(field: SemanticFieldRow, ctx: ScopeContext): 'visible' | 'masked' | 'hidden' {
  if (!field.visibility_entity || !field.visibility_field) return 'visible'
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
}

export async function projectFixedRows(root: string, rows: readonly Row[], ctx: ScopeContext): Promise<Row[]> {
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('fixed report field visibility')
  const fields = await semanticFieldsForRoot(root)
  const byKey = new Map(fields.map((field) => [field.key, field]))
  return rows.map((row) => {
    const projected: Row = {}
    const masked: Record<string, true> = {}
    for (const [key, raw] of Object.entries(row)) {
      if (key === '_masked') continue
      const field = byKey.get(key)
      if (!field) throw new Error(`fixed report ${root} has no semantic field for ${key}`)
      const rule = fieldRule(field, ctx)
      if (rule === 'hidden') continue
      if (rule === 'masked') {
        projected[key] = MASKED_VALUE
        masked[key] = true
      } else if (field.data_type === 'hours' && raw !== null && raw !== undefined) {
        // A service-backed `hours` field hands over integer seconds; the wire and the stored cells
        // carry exact decimal hours, converted ONCE here (W1-16 as amended). Totals sum the raw
        // seconds in `generatedTotals` and convert once, so no per-day cell is rounded.
        projected[key] = reportHoursFromSeconds(key, raw as string | number)
      } else {
        projected[key] = raw instanceof Date ? raw.toISOString() : raw
      }
    }
    if (Object.keys(masked).length > 0) projected._masked = masked
    return projected
  })
}

function sumField(field: SemanticFieldRow, rows: readonly Row[]): string {
  let scale = 0
  const total = rows.reduce((sum, row) => {
    const value = row[field.key]
    if (value === null || value === undefined) return sum
    const exact = String(value)
    scale = Math.max(scale, exact.split('.')[1]?.length ?? 0)
    return sum.add(new Dec(exact))
  }, new Dec('0'))
  if (field.data_type === 'hours') {
    const seconds = Number(total.toString())
    if (!Number.isSafeInteger(seconds)) {
      throw invalidFixedParams(`hours total for ${field.key} is outside the supported seconds range`, { field: field.key })
    }
    return Hours.fromSeconds(seconds).toDecimalHours().toString()
  }
  const rendered = total.toString()
  if (scale === 0) return rendered
  const negative = rendered.startsWith('-')
  const unsigned = negative ? rendered.slice(1) : rendered
  const [integer, fraction = ''] = unsigned.split('.')
  return `${negative ? '-' : ''}${integer}.${fraction.padEnd(scale, '0')}`
}

function generatedTotals(
  rows: readonly Row[],
  fields: readonly SemanticFieldRow[],
  ctx: ScopeContext,
): Record<string, { value: string; row_count: number }> {
  const totals: Record<string, { value: string; row_count: number }> = {}
  for (const field of fields) {
    if (!field.summable || !rows.some((row) => Object.hasOwn(row, field.key))) continue
    const rule = fieldRule(field, ctx)
    if (rule === 'hidden') continue
    totals[field.key] = {
      value: rule === 'masked' ? MASKED_VALUE : sumField(field, rows),
      row_count: rows.length,
    }
  }
  return totals
}

export async function fixedResult(
  key: string,
  rows: readonly Row[],
  ctx: ScopeContext,
  options: FixedResultOptions = {},
): Promise<FixedReportResult> {
  const root = `fixed:${key}`
  ensureRootPermission(root, ctx)
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('fixed report field visibility')
  const fields = await semanticFieldsForRoot(root)
  const projected = await projectFixedRows(root, rows, ctx)
  const totals = options.totals ?? generatedTotals(rows, fields, ctx)
  const visibleTotals: FixedReportResult['totals'] = {}
  for (const [fieldKey, total] of Object.entries(totals)) {
    const field = fields.find((candidate) => candidate.key === fieldKey)
    if (!field) throw new Error(`fixed report ${root} has no semantic field for total ${fieldKey}`)
    const rule = fieldRule(field, ctx)
    if (rule === 'hidden') continue
    visibleTotals[fieldKey] = rule === 'masked' ? { value: MASKED_VALUE, row_count: total.row_count } : total
  }
  const rowCount = options.totalRowCount ?? rows.length
  const visibleKpis: Record<string, string> = {}
  for (const [key, value] of Object.entries(options.kpis ?? {})) {
    const field = fields.find((candidate) => candidate.key === (options.kpiFields?.[key] ?? key))
    const rule = field ? fieldRule(field, ctx) : 'visible'
    if (rule === 'hidden') continue
    visibleKpis[key] = rule === 'masked' ? MASKED_VALUE : value
  }
  return {
    rows: projected,
    totals: visibleTotals,
    total_row_count: rowCount,
    unfiltered_row_count: options.unfilteredRowCount ?? rowCount,
    kpis: { total_row_count: String(rowCount), ...visibleKpis },
  }
}

function scopeTemplate(query: { text: string; values: unknown[] }, ctx: ScopeContext) {
  const scope = {
    legal_entity: 't.legal_entity_id',
  } satisfies Partial<Record<ScopeKind, string>>
  return fixedScoped(query, entityBoundContext(ctx), scope)
}

export async function fixedTemplateDefinition(
  key: string,
  ctx: ScopeContext,
): Promise<ReportDefinition> {
  const query = scopeTemplate({
    text: `SELECT t.definition FROM report_template t
            WHERE t.key = $1 AND t.legal_entity_id = $2 AND t.kind = 'fixed' AND t.status = 'published'`,
    values: [key, ctx.principal.legalEntityId],
  }, ctx)
  const { rows } = await appPool().query<{ definition: unknown }>(query.text, query.values)
  const row = rows[0]
  if (!row) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'التقرير الثابت غير موجود',
      messageEn: `fixed report template ${key} is not seeded for this legal entity`,
      details: { key },
    })
  }
  return reportDefinitionSchema.parse(row.definition)
}

export type ReportFilter = NonNullable<ReportDefinition['filters']>

function definitionWithFilters(seeded: ReportDefinition, filters: readonly ReportFilter[]): ReportDefinition {
  const conditions = [...(seeded.filters ? [seeded.filters] : []), ...filters]
  return {
    ...seeded,
    filters: conditions.length === 0
      ? null
      : conditions.length === 1
        ? conditions[0]!
        : { all: conditions },
  }
}

export async function readModelCount(
  key: string,
  params: Record<string, unknown>,
  ctx: ScopeContext,
  filters: readonly ReportFilter[] = [],
): Promise<number> {
  const root = `fixed:${key}`
  ensureRootPermission(root, ctx)
  const seeded = await fixedTemplateDefinition(key, ctx)
  const definition = definitionWithFilters(seeded, filters)
  const preview = await createReportQueryBuilder().preview({ root, definition, params }, ctx)
  return preview.total_row_count
}

export async function readModelReport(
  key: string,
  params: Record<string, unknown>,
  ctx: ScopeContext,
  filters: readonly ReportFilter[] = [],
): Promise<FixedReportResult> {
  const root = `fixed:${key}`
  ensureRootPermission(root, ctx)
  const seeded = await fixedTemplateDefinition(key, ctx)
  const definition = definitionWithFilters(seeded, filters)
  const builder = createReportQueryBuilder()
  const [result, preview] = await Promise.all([
    builder.run(root, definition, params, ctx),
    builder.preview({ root, definition, params }, ctx),
  ])
  return {
    ...result,
    unfiltered_row_count: preview.unfiltered_row_count,
    kpis: { total_row_count: String(result.total_row_count) },
  }
}

export function equalFilter(field: string, value: string): ReportFilter {
  return { field, op: 'eq', value }
}

export function dateRangeFilter(field: string, from: string, to: string): ReportFilter {
  return {
    all: [
      { field, op: 'gte', value: from },
      { field, op: 'lt', value: to },
    ],
  }
}

export function monthBounds(period: string): { from: string; to: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    throw invalidFixedParams('period must use YYYY-MM', { parameter: 'period' })
  }
  const [yearText, monthText] = period.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastBusinessDate = `${period}-${String(lastDay).padStart(2, '0')}`
  return {
    from: businessDateStart(`${period}-01`),
    to: businessDateStart(nextBusinessDate(lastBusinessDate)),
  }
}

export function decimalPercent(numerator: number, denominator: number): string {
  if (denominator === 0) return '0'
  return new Dec(String(numerator))
    .div(new Dec(String(denominator)))
    .mul(100)
    .toDecimalPlaces(2, Dec.ROUND_HALF_UP)
    .toString()
}
