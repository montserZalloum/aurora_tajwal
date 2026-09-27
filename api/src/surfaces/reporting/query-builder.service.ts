import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  type ReportDefinition,
  type ReportPreviewRequest,
  type ReportPreviewResponse,
  type ReportRowsPageResponse,
  type ReportRunRow,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import type { PoolClient } from 'pg'
import { MASKED_VALUE, MissingScopeContext, scoped, type ScopeContext, type ScopeKind } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { compileReportFilter } from './filter-compiler.js'
import { validateReportDefinition, type ValidatedDefinition } from './definition-validation.js'
import { ensureRootPermission, rootView } from './root-permissions.js'
import { semanticFieldsForRoot } from './semantic.service.js'

type DbRow = Record<string, unknown>
type TotalsRow = { row_count: number } & Record<string, string | number | null>

function validation(messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'تعريف التقرير أو معاملاته غير صالحة',
    messageEn,
    details,
  })
}

function scopeContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [
      ...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'),
      { kind: 'legal_entity', ref: ctx.principal.legalEntityId },
    ],
  }
}

function scopeColumns(ctx: ScopeContext): Partial<Record<ScopeKind, string>> {
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: 'r.legal_entity_id' }
  for (const kind of ['client', 'site', 'department', 'work_package'] as const) {
    if (ctx.scopes.some((scope) => scope.kind === kind)) columns[kind] = `r.${kind}_id`
  }
  return columns
}

function withReadSnapshot<T>(fn: (connection: PoolClient) => Promise<T>): Promise<T> {
  return (async () => {
    const connection = await appPool().connect()
    try {
      await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const result = await fn(connection)
      await connection.query('COMMIT')
      return result
    } catch (error) {
      await connection.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      connection.release()
    }
  })()
}

function filterTree(
  definition: ReportDefinition,
  params: Record<string, unknown>,
  fields: readonly SemanticFieldRow[],
): ReportDefinition {
  const parameterFilters: NonNullable<ReportDefinition['filters']>[] = []
  for (const parameter of definition.params) {
    if (!Object.hasOwn(params, parameter.name)) {
      if (parameter.required) throw validation(`missing required report parameter ${parameter.name}`, { parameter: parameter.name })
      continue
    }
    const field = fields.find((candidate) => candidate.key === parameter.name)
    if (!field) throw validation(`report parameter ${parameter.name} has no matching semantic field`, { parameter: parameter.name })
    parameterFilters.push({ field: parameter.name, op: 'eq', value: params[parameter.name] as string | boolean })
  }
  if (parameterFilters.length === 0) return definition
  return {
    ...definition,
    filters: definition.filters
      ? { all: [definition.filters, ...parameterFilters] }
      : parameterFilters.length === 1
        ? parameterFilters[0]!
        : { all: parameterFilters },
  }
}

type Prepared = {
  root: string
  definition: ReportDefinition
  validated: ValidatedDefinition
  filterSql: string
  values: unknown[]
  scopedValueCount: number
  scopedCte: string
}

async function prepare(
  root: string,
  definition: ReportDefinition,
  params: Record<string, unknown>,
  ctx: ScopeContext,
  phase: 'preview' | 'run',
): Promise<Prepared> {
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('reporting field visibility')
  ensureRootPermission(root, ctx)
  const fields = await validateReportDefinition(root, definition, ctx, phase)
  const effectiveDefinition = filterTree(definition, params, fields.fields)
  const validated = effectiveDefinition === definition
    ? fields
    : await validateReportDefinition(root, effectiveDefinition, ctx, phase)
  const values: unknown[] = []
  const inner = {
    text: `SELECT r.* FROM ${rootView(root)} r`,
    values,
  }
  const scopeResult = importScoped(inner, ctx)
  // Counted BEFORE the filter compiler appends its binds to the same array: the unfiltered
  // count re-runs the scoped CTE alone and must bind only the scope's values.
  const scopedValueCount = scopeResult.values.length
  const filterSql = effectiveDefinition.filters
    ? compileReportFilter(effectiveDefinition.filters, validated.fields, scopeResult.values)
    : 'TRUE'
  return {
    root,
    definition: effectiveDefinition,
    validated,
    filterSql,
    values: scopeResult.values,
    scopedValueCount,
    scopedCte: scopeResult.text,
  }
}

function importScoped(
  query: { text: string; values: unknown[] },
  ctx: ScopeContext,
  columns: Partial<Record<ScopeKind, string>> = scopeColumns(ctx),
): { text: string; values: unknown[] } {
  // Keep Phase 0's scope appender on the innermost read-model SELECT (R-10).
  return scoped(query, scopeContext(ctx), columns)
}

function selectedRows(prepared: Prepared, alias = 'r'): string {
  const fields = prepared.validated.byKey
  const keys = [...new Set([...prepared.validated.columns, ...prepared.definition.group_by])]
  if (keys.length === 0) return '1 AS "_row"'
  return keys.map((key) => {
    const field = fields.get(key)!
    const aggregate = prepared.definition.group_by.length > 0
      && !prepared.definition.group_by.includes(key)
      && prepared.definition.totals.includes(key)
    if (prepared.definition.group_by.length > 0 && !prepared.definition.group_by.includes(key) && !aggregate) {
      throw validation(`grouped column ${key} must be a group key or a total`, { field: key })
    }
    const expression = aggregate
      ? field.data_type === 'money'
        ? `COALESCE(SUM(${alias}.${field.source_expr}), 0::${totalNumericType(prepared.root, field)})::${totalNumericType(prepared.root, field)}`
        : field.data_type === 'int' || field.data_type === 'hours'
          ? `COALESCE(SUM(${alias}.${field.source_expr}), 0::integer)`
          : `SUM(${alias}.${field.source_expr})`
      : `${alias}.${field.source_expr}`
    return `${expression} AS ${quote(key)}`
  }).join(', ')
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function visibility(field: SemanticFieldRow, ctx: ScopeContext): 'visible' | 'masked' | 'hidden' {
  if (!field.visibility_entity || !field.visibility_field) return 'visible'
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
}

export function reportHoursFromSeconds(key: string, raw: string | number | null): string | null {
  if (raw === null) return null
  const seconds = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(seconds)) {
    throw validation(`hours value for ${key} is outside the supported seconds range`, { field: key })
  }
  try {
    return Hours.fromSeconds(seconds).toDecimalHours().toString()
  } catch {
    throw validation(`hours value for ${key} is outside the supported seconds range`, { field: key })
  }
}

function projectRow(row: DbRow, prepared: Prepared, ctx: ScopeContext): Record<string, unknown> {
  const projected: Record<string, unknown> = {}
  const masked: Record<string, true> = {}
  for (const key of new Set([...prepared.validated.columns, ...prepared.definition.group_by])) {
    const field = prepared.validated.byKey.get(key)!
    const rule = visibility(field, ctx)
    if (rule === 'hidden') continue
    if (rule === 'masked') {
      projected[key] = MASKED_VALUE
      masked[key] = true
    } else {
      const value = row[key]
      const groupedTotal = prepared.definition.group_by.length > 0
        && !prepared.definition.group_by.includes(key)
        && prepared.definition.totals.includes(key)
      if (field.data_type === 'hours') {
        projected[key] = groupedTotal
          ? totalValue(field, value === null || value === undefined ? null : String(value), prepared.root)
          : reportHoursFromSeconds(key, value === null || value === undefined ? null : String(value))
      } else {
        projected[key] = value instanceof Date ? value.toISOString() : value
      }
    }
  }
  if (Object.keys(masked).length > 0) projected._masked = masked
  return projected
}

function orderSql(prepared: Prepared): string {
  if (prepared.definition.sort.length === 0) return ''
  const sorts = prepared.definition.sort.map(({ field, dir }) => {
    const semantic = prepared.validated.byKey.get(field)!
    const aggregate = prepared.definition.group_by.length > 0
      && !prepared.definition.group_by.includes(field)
      && prepared.definition.totals.includes(field)
    if (prepared.definition.group_by.length > 0 && !prepared.definition.group_by.includes(field) && !aggregate) {
      throw validation(`grouped sort field ${field} must be a group key or a total`, { field })
    }
    const expression = aggregate ? `SUM(r.${semantic.source_expr})` : `r.${semantic.source_expr}`
    return `${expression} ${dir.toUpperCase()} NULLS LAST`
  })
  return ` ORDER BY ${sorts.join(', ')}`
}

function groupSql(prepared: Prepared): string {
  if (prepared.definition.group_by.length === 0) return ''
  return ` GROUP BY ${prepared.definition.group_by.map((key) => `r.${prepared.validated.byKey.get(key)!.source_expr}`).join(', ')}`
}

const NUMERIC_40_20_TOTALS = new Set([
  'billing_line.exact_amount',
  'profitability.special_month_gap',
  'profitability.roster_variance',
  'profitability.coverage_gap',
  'coverage_commitment.gap_value',
  'coverage_commitment.ot_cover_margin',
])

function totalNumericType(root: string, field: SemanticFieldRow): string {
  return NUMERIC_40_20_TOTALS.has(`${root}.${field.key}`) ? 'numeric(40,20)' : 'numeric(18,4)'
}

function zeroForNumericType(type: string): string {
  const scale = Number(type.slice(type.indexOf(',') + 1, -1))
  return scale === 0 ? '0' : `0.${'0'.repeat(scale)}`
}

function totalsSelect(prepared: Prepared): string {
  const sums = prepared.definition.totals.map((key, index) => {
    const field = prepared.validated.byKey.get(key)!
    const sum = field.data_type === 'hours' || field.data_type === 'int'
      ? `COALESCE(SUM(r.${field.source_expr}), 0)::text`
      : field.data_type === 'money'
        ? `COALESCE(SUM(r.${field.source_expr}), 0::${totalNumericType(prepared.root, field)})::${totalNumericType(prepared.root, field)}::text`
        : `COALESCE(SUM(r.${field.source_expr}), 0)::text`
    return `${sum} AS total_${index}`
  })
  return ['count(*)::int AS row_count', ...sums].join(', ')
}

function totalValue(field: SemanticFieldRow, raw: string | number | null, root: string): string {
  if (field.data_type === 'hours') {
    return reportHoursFromSeconds(field.key, String(raw ?? '0')) ?? '0'
  }
  if (raw === null) return field.data_type === 'money'
    ? zeroForNumericType(totalNumericType(root, field))
    : '0'
  return String(raw)
}

function totalsFromRow(
  row: TotalsRow,
  prepared: Prepared,
  ctx: ScopeContext,
): Record<string, { value: string; row_count: number }> {
  const totals: Record<string, { value: string; row_count: number }> = {}
  prepared.definition.totals.forEach((key, index) => {
    const field = prepared.validated.byKey.get(key)!
    const value = visibility(field, ctx) === 'masked'
      ? MASKED_VALUE
      : totalValue(field, row[`total_${index}`] ?? null, prepared.root)
    totals[key] = { value, row_count: row.row_count }
  })
  return totals
}

function filteredCte(prepared: Prepared): string {
  return `WITH scoped_rows AS MATERIALIZED (${prepared.scopedCte}),
          filtered_rows AS MATERIALIZED (SELECT r.* FROM scoped_rows r WHERE ${prepared.filterSql})`
}

function assertValidPage(page: number, size: number): void {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || size > 500) {
    throw validation('report page and size are outside their allowed range', { page, size })
  }
}

function snapshotScopes(value: Record<string, unknown>): Array<{ kind: ScopeKind; ref: string }> {
  const raw = value.scopes
  if (!Array.isArray(raw)) return []
  return raw.filter((scope): scope is { kind: ScopeKind; ref: string } =>
    typeof scope === 'object' && scope !== null
    && ['legal_entity', 'client', 'site', 'department', 'work_package'].includes(String((scope as { kind?: unknown }).kind))
    && typeof (scope as { ref?: unknown }).ref === 'string')
  .map((scope) => ({ kind: scope.kind, ref: scope.ref }))
}

function assertRunScope(run: {
  legal_entity_id: string
  scope_snapshot: Record<string, unknown>
}, ctx: ScopeContext): void {
  if (run.legal_entity_id !== ctx.principal.legalEntityId) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: 'report run belongs to another legal entity',
    })
  }
  const creatorScopes = snapshotScopes(run.scope_snapshot)
  const broadEntityGrant = ctx.scopes.some((scope) =>
    scope.kind === 'legal_entity' && scope.ref === run.legal_entity_id)
  const covered = creatorScopes.every((scope) => broadEntityGrant || ctx.scopes.some((current) =>
    current.kind === scope.kind && current.ref === scope.ref))
  if (!covered) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'ليست لديك صلاحية لهذا الإجراء',
      messageEn: 'current scope does not cover the stored report scope snapshot',
    })
  }
}

export function createReportQueryBuilder() {
  return {
    async preview(request: ReportPreviewRequest, ctx: ScopeContext): Promise<ReportPreviewResponse> {
      const prepared = await prepare(request.root, request.definition, request.params, ctx, 'preview')
      return withReadSnapshot(async (connection) => {
        const cte = filteredCte(prepared)
        const totalsQuery = await connection.query<TotalsRow>(
          `${cte} SELECT ${totalsSelect(prepared)} FROM filtered_rows r`, prepared.values,
        )
        const totalRow = totalsQuery.rows[0] ?? { row_count: 0 }
        const rowsQuery = await connection.query<DbRow>(
          `${cte} SELECT ${selectedRows(prepared)} FROM filtered_rows r${groupSql(prepared)}${orderSql(prepared)} LIMIT 200`,
          prepared.values,
        )
        const unfilteredQuery = await connection.query<{ row_count: number }>(
          `WITH scoped_rows AS MATERIALIZED (${prepared.scopedCte}) SELECT count(*)::int AS row_count FROM scoped_rows`,
          prepared.values.slice(0, prepared.scopedValueCount),
        )
        return {
          rows: rowsQuery.rows.map((row) => projectRow(row, prepared, ctx)).slice(0, 200),
          totals: totalsFromRow(totalRow, prepared, ctx),
          total_row_count: totalRow.row_count,
          unfiltered_row_count: unfilteredQuery.rows[0]?.row_count ?? 0,
        }
      })
    },

    async totals(
      root: string,
      definition: ReportDefinition,
      params: Record<string, unknown>,
      ctx: ScopeContext,
    ): Promise<Record<string, { value: string; row_count: number }>> {
      const prepared = await prepare(root, definition, params, ctx, 'run')
      return withReadSnapshot(async (connection) => {
        const result = await connection.query<TotalsRow>(
          `${filteredCte(prepared)} SELECT ${totalsSelect(prepared)} FROM filtered_rows r`, prepared.values,
        )
        return totalsFromRow(result.rows[0] ?? { row_count: 0 }, prepared, ctx)
      })
    },

    async rows(run: ReportRunRow, page: number, size: number, ctx: ScopeContext): Promise<ReportRowsPageResponse> {
      if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('reporting field visibility')
      assertValidPage(page, size)
      return withReadSnapshot(async (connection) => {
        const runQuery = {
          text: `SELECT r.id, r.template_id, r.legal_entity_id, r.scope_snapshot, r.row_count, r.totals,
                        t.root
                   FROM report_run r
                   JOIN report_template t ON t.id = r.template_id AND t.legal_entity_id = r.legal_entity_id
                  WHERE r.id = $1 AND r.legal_entity_id = $2`,
          values: [run.id, ctx.principal.legalEntityId],
        }
        const entityOnly = { legal_entity: 'r.legal_entity_id' } as const
        const scopedRun = importScoped(runQuery, ctx, entityOnly)
        const { rows: storedRows } = await connection.query<{
          id: string; template_id: string; legal_entity_id: string; scope_snapshot: Record<string, unknown>;
          row_count: number | null; totals: Record<string, { value: string; row_count: number }> | null;
          root: string;
        }>(scopedRun.text, scopedRun.values)
        const stored = storedRows[0]
        if (!stored) throw new NotFoundException('report run not found')
        assertRunScope(stored, ctx)
        ensureRootPermission(stored.root, ctx)
        const fields = await semanticFieldsForRoot(stored.root, connection)
        const fieldMap = new Map(fields.map((field) => [field.key, field]))
        const offset = (page - 1) * size
        const rowQuery = importScoped({
          text: `SELECT rrw.seq, rrw.data
                   FROM report_run_row rrw
                   JOIN report_run r ON r.id = rrw.run_id
                  WHERE r.id = $1 AND r.legal_entity_id = $2`,
          values: [stored.id, stored.legal_entity_id],
        }, ctx, entityOnly)
        const rowsResult = await connection.query<{ seq: number; data: DbRow }>(
          `${rowQuery.text} ORDER BY rrw.seq LIMIT $${rowQuery.values.length + 1} OFFSET $${rowQuery.values.length + 2}`,
          [...rowQuery.values, size, offset],
        )
        const rows = rowsResult.rows.map(({ data }) => {
          const projected: Record<string, unknown> = {}
          const masked: Record<string, true> = {}
          for (const [key, value] of Object.entries(data)) {
            if (key === '_masked') continue
            const field = fieldMap.get(key)
            if (!field) continue
            const rule = visibility(field, ctx)
            if (rule === 'hidden') continue
            if (rule === 'masked') {
              projected[key] = MASKED_VALUE
              masked[key] = true
            } else {
              projected[key] = value
            }
          }
          if (Object.keys(masked).length) projected._masked = masked
          return projected
        })
        const totals: ReportRowsPageResponse['totals'] = {}
        for (const [key, total] of Object.entries(stored.totals ?? run.totals ?? {})) {
          const field = fieldMap.get(key)
          if (!field || visibility(field, ctx) === 'hidden') continue
          totals[key] = visibility(field, ctx) === 'masked' ? { value: MASKED_VALUE, row_count: total.row_count } : total
        }
        return {
          rows,
          page,
          size,
          total_row_count: stored.row_count ?? run.row_count ?? 0,
          totals,
        }
      })
    },
  }
}
