import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  ExportRowsChanged,
  Hours,
  reportTemplateRowSchema,
  type ReportDefinition,
  type ReportPreviewRequest,
  type ReportPreviewResponse,
  type ReportRowsPageResponse,
  type ReportRunRow,
  type ReportTemplateRow,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import type { PoolClient } from 'pg'
import { MASKED_VALUE, MissingScopeContext, scoped, type ScopeContext, type ScopeKind } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import { compileReportFilter } from './filter-compiler.js'
import { validateReportDefinition, visibilityOf, type ValidatedDefinition } from './definition-validation.js'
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
  /** Selected columns the viewer sees unmasked — the only ones a tiebreak may order by (R-10). */
  tieBreakColumns: string[]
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
    tieBreakColumns: validated.columns.filter((key) => {
      const field = validated.byKey.get(key)
      return field !== undefined && visibilityOf(field, ctx) === 'visible'
    }),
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
    const expression = selectedExpression(prepared, key, alias)
    const wireExpression = field.data_type === 'instant'
      ? `to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : ['int', 'money', 'hours', 'decimal', 'ratio'].includes(field.data_type)
        ? `(${expression})::text`
        : expression
    // Keep JSONB cells on preview's wire shape; JSON conversion would reformat instants
    // and turn bigint values into JS numbers (CONVENTIONS §3, R-10).
    return `${wireExpression} AS ${quote(key)}`
  }).join(', ')
}

function selectedExpression(prepared: Prepared, key: string, alias = 'r'): string {
  const field = prepared.validated.byKey.get(key)!
  const aggregate = prepared.definition.group_by.length > 0
    && !prepared.definition.group_by.includes(key)
    && prepared.definition.totals.includes(key)
  if (prepared.definition.group_by.length > 0 && !prepared.definition.group_by.includes(key) && !aggregate) {
    throw validation(`grouped column ${key} must be a group key or a total`, { field: key })
  }
  if (!aggregate) return `${alias}.${field.source_expr}`
  if (field.data_type === 'money') {
    return `COALESCE(SUM(${alias}.${field.source_expr}), 0::${totalNumericType(prepared.root, field)})::${totalNumericType(prepared.root, field)}`
  }
  if (field.data_type === 'int' || field.data_type === 'hours') {
    return `COALESCE(SUM(${alias}.${field.source_expr}), 0::integer)`
  }
  return `SUM(${alias}.${field.source_expr})`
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
  // Keep previews and persisted sequence numbers stable when the declared sort ties (spec §2.1).
  // Only visible columns: ordering by a masked value would leak its ranking to the viewer (R-10);
  // group keys are already required visible.
  const tieBreakers = (prepared.definition.group_by.length > 0
    ? prepared.definition.group_by
    : prepared.tieBreakColumns)
    .map((key) => `${selectedExpression(prepared, key)} ASC NULLS LAST`)
  const order = [...sorts, ...tieBreakers]
  return order.length === 0 ? '' : ` ORDER BY ${order.join(', ')}`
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

export const REPORT_EXPORT_PAGE_SIZE = 5_000

export type ReportRunRowsExportReader = {
  template: ReportTemplateRow
  runLegalEntityId: string
  legalEntityNameAr: string
  requestedByDisplayName: string
  params: Record<string, unknown>
  stableTimestamp: string
  sourceRowCount: number
  storedRowCount: number
  storedKeys: string[]
  totals: ReportRowsPageResponse['totals']
  fields: SemanticFieldRow[]
  nextPage(size: number): Promise<Record<string, unknown>[]>
  close(commit?: boolean): Promise<void>
}

function instantIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function projectStoredRunRow(
  data: DbRow,
  fieldMap: ReadonlyMap<string, SemanticFieldRow>,
  ctx: ScopeContext,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {}
  const masked: Record<string, true> = {}
  const storedMasked = data._masked && typeof data._masked === 'object'
    ? data._masked as Record<string, unknown>
    : {}
  for (const [key, value] of Object.entries(data)) {
    if (key === '_masked') continue
    const field = fieldMap.get(key)
    if (!field) continue
    const rule = visibility(field, ctx)
    if (rule === 'hidden') continue
    if (rule === 'masked' || storedMasked[key] === true || value === MASKED_VALUE) {
      projected[key] = MASKED_VALUE
      masked[key] = true
    } else {
      projected[key] = value
    }
  }
  if (Object.keys(masked).length > 0) projected._masked = masked
  return projected
}

/** A read-only snapshot over the same scoped and re-projected rows used by `/rows` (W2-18). */
export async function openReportRunRowsExportReader(
  run: ReportRunRow,
  ctx: ScopeContext,
): Promise<ReportRunRowsExportReader> {
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('reporting field visibility')
  const connection = await appPool().connect()
  try {
    await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const headerQuery = importScoped({
      text: `SELECT r.id AS run_id, r.legal_entity_id AS run_legal_entity_id,
                    r.scope_snapshot, r.row_count AS source_row_count, r.totals, r.params,
                    r.queued_at AS run_queued_at, r.finished_at AS run_finished_at,
                    t.id AS template_id, t.legal_entity_id AS template_legal_entity_id,
                    t.key AS template_key, t.name_ar AS template_name_ar,
                    t.kind AS template_kind, t.root AS template_root,
                    t.definition AS template_definition, t.layout AS template_layout,
                    t.version AS template_version, t.status AS template_status,
                    t.owner_id AS template_owner_id, t.created_at AS template_created_at,
                    t.published_at AS template_published_at, t.superseded_by AS template_superseded_by,
                    t.review_state AS template_review_state,
                    le.name_ar AS legal_entity_name_ar,
                    u.display_name AS requested_by_display_name,
                    row_keys.stored_keys
               FROM report_run r
               JOIN report_template t ON t.id = r.template_id AND t.legal_entity_id = r.legal_entity_id
               JOIN legal_entity le ON le.id = r.legal_entity_id
               LEFT JOIN user_account u ON u.id = r.requested_by AND u.legal_entity_id = r.legal_entity_id
               LEFT JOIN LATERAL (
                 SELECT COALESCE(
                          array_agg(DISTINCT field_keys.field_key ORDER BY field_keys.field_key)
                            FILTER (WHERE field_keys.field_key <> '_masked'),
                          ARRAY[]::text[]
                        ) AS stored_keys
                   FROM report_run_row rrw
                   JOIN report_run row_run ON row_run.id = rrw.run_id
                   CROSS JOIN LATERAL jsonb_object_keys(rrw.data) AS field_keys(field_key)
                  WHERE rrw.run_id = r.id
                    AND row_run.legal_entity_id = r.legal_entity_id
                    AND rrw.run_id = $1
                    AND row_run.legal_entity_id = $2
               ) row_keys ON TRUE
              WHERE r.id = $1 AND r.legal_entity_id = $2`,
      values: [run.id, ctx.principal.legalEntityId],
    }, ctx, { legal_entity: 'r.legal_entity_id' })
    const { rows: headers } = await connection.query<{
      run_id: string
      run_legal_entity_id: string
      scope_snapshot: Record<string, unknown>
      source_row_count: number | null
      totals: ReportRowsPageResponse['totals'] | null
      params: Record<string, unknown>
      run_queued_at: Date | string
      run_finished_at: Date | string | null
      template_id: string
      template_legal_entity_id: string
      template_key: string
      template_name_ar: string
      template_kind: ReportTemplateRow['kind']
      template_root: string
      template_definition: ReportTemplateRow['definition']
      template_layout: ReportTemplateRow['layout']
      template_version: number
      template_status: ReportTemplateRow['status']
      template_owner_id: string
      template_created_at: Date | string
      template_published_at: Date | string | null
      template_superseded_by: string | null
      template_review_state: ReportTemplateRow['review_state']
      legal_entity_name_ar: string
      requested_by_display_name: string | null
      stored_keys: string[]
    }>(headerQuery.text, headerQuery.values)
    const header = headers[0]
    if (!header) throw new NotFoundException('report run not found')
    assertRunScope({ legal_entity_id: header.run_legal_entity_id, scope_snapshot: header.scope_snapshot }, ctx)
    ensureRootPermission(header.template_root, ctx)
    const template = reportTemplateRowSchema.parse({
      id: header.template_id,
      legal_entity_id: header.template_legal_entity_id,
      key: header.template_key,
      name_ar: header.template_name_ar,
      kind: header.template_kind,
      root: header.template_root,
      definition: header.template_definition,
      layout: header.template_layout,
      version: header.template_version,
      status: header.template_status,
      owner_id: header.template_owner_id,
      created_at: instantIso(header.template_created_at),
      published_at: instantIso(header.template_published_at),
      superseded_by: header.template_superseded_by,
      review_state: header.template_review_state,
    })
    const fields = await semanticFieldsForRoot(template.root, connection)
    const fieldMap = new Map(fields.map((field) => [field.key, field]))
    const countQuery = importScoped({
      text: `SELECT count(*)::int AS stored_row_count
               FROM report_run_row rrw
               JOIN report_run r ON r.id = rrw.run_id
              WHERE r.id = $1 AND r.legal_entity_id = $2`,
      values: [header.run_id, header.run_legal_entity_id],
    }, ctx, { legal_entity: 'r.legal_entity_id' })
    const { rows: counts } = await connection.query<{ stored_row_count: number }>(countQuery.text, countQuery.values)
    const storedRowCount = counts[0]?.stored_row_count ?? 0
    const storedTotals = header.totals ?? run.totals ?? {}
    const totals: ReportRowsPageResponse['totals'] = {}
    for (const [key, total] of Object.entries(storedTotals)) {
      const field = fieldMap.get(key)
      if (!field) continue
      const rule = visibility(field, ctx)
      if (rule === 'hidden') continue
      totals[key] = rule === 'masked' ? { ...total, value: MASKED_VALUE } : total
    }
    let lastSeq = 0
    let delivered = 0
    let closed = false

    return {
      template,
      runLegalEntityId: header.run_legal_entity_id,
      legalEntityNameAr: header.legal_entity_name_ar,
      requestedByDisplayName: header.requested_by_display_name ?? 'غير متاح',
      params: header.params,
      stableTimestamp: instantIso(header.run_finished_at ?? header.run_queued_at)!,
      sourceRowCount: header.source_row_count ?? 0,
      storedRowCount,
      storedKeys: header.stored_keys,
      totals,
      fields,
      async nextPage(size: number): Promise<Record<string, unknown>[]> {
        if (!Number.isSafeInteger(size) || size < 1 || size > REPORT_EXPORT_PAGE_SIZE) {
          throw new Error('report export page size violates the internal keyset reader invariant')
        }
        if (delivered >= storedRowCount) return []
        const rowQuery = importScoped({
          text: `SELECT rrw.seq, rrw.data
                   FROM report_run_row rrw
                   JOIN report_run r ON r.id = rrw.run_id
                  WHERE r.id = $1 AND r.legal_entity_id = $2`,
          values: [header.run_id, header.run_legal_entity_id],
        }, ctx, { legal_entity: 'r.legal_entity_id' })
        const afterParameter = rowQuery.values.length + 1
        const limitParameter = rowQuery.values.length + 2
        const { rows: storedRows } = await connection.query<{ seq: number; data: DbRow }>(
          `${rowQuery.text} AND rrw.seq > $${afterParameter} ORDER BY rrw.seq LIMIT $${limitParameter}`,
          [...rowQuery.values, lastSeq, size],
        )
        if (storedRows.length === 0 || delivered + storedRows.length > storedRowCount) {
          throw new ExportRowsChanged(run.id)
        }
        lastSeq = storedRows[storedRows.length - 1]!.seq
        delivered += storedRows.length
        return storedRows.map(({ data }) => projectStoredRunRow(data, fieldMap, ctx))
      },
      async close(commit = false): Promise<void> {
        if (closed) return
        closed = true
        try {
          await connection.query(commit ? 'COMMIT' : 'ROLLBACK')
        } finally {
          connection.release()
        }
      },
    }
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {})
    connection.release()
    throw error
  }
}

export function createReportQueryBuilder() {
  return {
    async validate(
      root: string,
      definition: ReportDefinition,
      params: Record<string, unknown>,
      ctx: ScopeContext,
    ): Promise<void> {
      await prepare(root, definition, params, ctx, 'run')
    },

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

    async run(
      root: string,
      definition: ReportDefinition,
      params: Record<string, unknown>,
      ctx: ScopeContext,
      rowLimit = 50_000,
    ): Promise<{
      rows: Record<string, unknown>[]
      total_row_count: number
      totals: Record<string, { value: string; row_count: number }>
    }> {
      if (!Number.isSafeInteger(rowLimit) || rowLimit < 1 || rowLimit > 50_000) {
        throw validation('report run row limit is outside the supported range', { row_limit: rowLimit })
      }
      const prepared = await prepare(root, definition, params, ctx, 'run')
      const windowOrder = orderSql(prepared).trim()
      const limitParameter = prepared.values.length + 1
      const sql = `${filteredCte(prepared)},
        totals AS MATERIALIZED (
          SELECT ${totalsSelect(prepared)} FROM filtered_rows r
        ),
        numbered_rows AS MATERIALIZED (
          SELECT row_number() OVER (${windowOrder || ''}) AS __seq,
                 ${selectedRows(prepared)}
            FROM filtered_rows r${groupSql(prepared)}
        ),
        page_rows AS MATERIALIZED (
          SELECT * FROM numbered_rows ORDER BY __seq LIMIT $${limitParameter}
        )
        SELECT totals.row_count AS __row_count,
               ${prepared.definition.totals.map((_, index) => `totals.total_${index} AS __total_${index}`).join(',') || 'NULL::text AS __no_totals'},
               page_rows.__seq, to_jsonb(page_rows) - '__seq' AS __data
          FROM totals LEFT JOIN page_rows ON TRUE
         ORDER BY page_rows.__seq`
      return withReadSnapshot(async (connection) => {
        const result = await connection.query<DbRow>(sql, [...prepared.values, rowLimit])
        const first = result.rows[0]
        const totalsRow: TotalsRow = { row_count: Number(first?.__row_count ?? 0) }
        prepared.definition.totals.forEach((_, index) => {
          totalsRow[`total_${index}`] = first?.[`__total_${index}`] as string | number | null | undefined ?? null
        })
        return {
          rows: result.rows
            .filter((row) => row.__data !== null && row.__data !== undefined)
            .map((row) => projectRow(row.__data as DbRow, prepared, ctx)),
          total_row_count: totalsRow.row_count,
          totals: totalsFromRow(totalsRow, prepared, ctx),
        }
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
        const countQuery = importScoped({
          text: `SELECT count(*)::int AS stored_row_count
                   FROM report_run_row rrw
                   JOIN report_run r ON r.id = rrw.run_id
                  WHERE r.id = $1 AND r.legal_entity_id = $2`,
          values: [stored.id, stored.legal_entity_id],
        }, ctx, entityOnly)
        // INV-09 row_count remains the source count; page totals count materialized result rows.
        const { rows: countRows } = await connection.query<{ stored_row_count: number }>(
          countQuery.text,
          countQuery.values,
        )
        const rowsResult = await connection.query<{ seq: number; data: DbRow }>(
          `${rowQuery.text} ORDER BY rrw.seq LIMIT $${rowQuery.values.length + 1} OFFSET $${rowQuery.values.length + 2}`,
          [...rowQuery.values, size, offset],
        )
        const rows = rowsResult.rows.map(({ data }) => projectStoredRunRow(data, fieldMap, ctx))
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
          total_row_count: countRows[0]?.stored_row_count ?? 0,
          totals,
        }
      })
    },
  }
}
