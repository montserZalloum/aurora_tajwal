import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  ExportVisibilityNarrower,
  ReportExportUnavailable,
  reportRunEnqueueResponseSchema,
  reportRunHistoryResponseSchema,
  reportRunRowSchema,
  type ReportDefinition,
  type ReportRunEnqueueRequest,
  type ReportRunHistoryResponse,
  type ReportRunRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuthService, MASKED_VALUE, scoped, type ScopeContext } from '../../kernel/iam/index.js'
import type { ObjectStore } from '../../kernel/identity/onboarding/index.js'
import { appPool } from '../../platform/db/pool.js'
import { onCommit, withTransaction } from '../../platform/db/tx.js'
import { createLocalVolumeObjectStore } from '../../platform/object-store/index.js'
import { businessDateStart } from '../../platform/time.js'
import type { ReportRunDrainer } from './run-drain.js'
import type { ReportQueryBuilder, XlsxExporter, PdfExporter, FixedReportRegistry } from './index.js'
import { createReportTemplateService } from './template.service.js'
import { semanticFieldsForRoot } from './semantic.service.js'
import { ensureRootPermission, ROOT_READ_PERMISSION } from './root-permissions.js'
import { createReportScheduleService } from './schedule.service.js'

type RunDbRow = Omit<ReportRunRow, 'queued_at' | 'started_at' | 'finished_at'> & {
  queued_at: Date | string
  started_at: Date | string | null
  finished_at: Date | string | null
}

type RunTemplate = {
  id: string
  legal_entity_id: string
  key: string
  kind: 'fixed' | 'authored'
  root: string
  definition: ReportDefinition
  version: number
  status: string
}

type HistoryFilters = { template?: string; status?: string; from?: string; page: number; size: number }

function iso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function runFromDb(row: RunDbRow): ReportRunRow {
  return reportRunRowSchema.parse({
    ...row,
    queued_at: iso(row.queued_at),
    started_at: iso(row.started_at),
    finished_at: iso(row.finished_at),
  })
}

function permissionDenied(message: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: message,
  })
}

function validation(message: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'طلب تشغيل التقرير غير صالح',
    messageEn: message,
    details,
  })
}

function requireRunPermission(ctx: ScopeContext): void {
  if (!createAuthService().can(ctx.principal, 'reporting.report.run')) {
    throw permissionDenied('reporting.report.run is required')
  }
}

function reportScope(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [
      ...ctx.scopes.filter((scope) => scope.kind !== 'legal_entity'),
      { kind: 'legal_entity', ref: ctx.principal.legalEntityId },
    ],
  }
}

const RUN_SCOPE_COLUMNS = { legal_entity: 'r.legal_entity_id' } as const
const TEMPLATE_SCOPE_COLUMNS = { legal_entity: 't.legal_entity_id' } as const

function snapshotScopes(snapshot: Record<string, unknown>): Array<{ kind: string; ref: string }> | null {
  const raw = snapshot.scopes
  if (!Array.isArray(raw)) return null
  const scopes: Array<{ kind: string; ref: string }> = []
  for (const scope of raw) {
    if (!scope || typeof scope !== 'object') return null
    const item = scope as { kind?: unknown; ref?: unknown }
    if (typeof item.kind !== 'string' || typeof item.ref !== 'string') return null
    scopes.push({ kind: item.kind, ref: item.ref })
  }
  return scopes
}

function assertRunScope(run: ReportRunRow, ctx: ScopeContext): void {
  if (run.legal_entity_id !== ctx.principal.legalEntityId) throw permissionDenied('report run belongs to another legal entity')
  const creatorScopes = snapshotScopes(run.scope_snapshot)
  if (!creatorScopes) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'لقطة نطاق تشغيل التقرير غير صالحة',
      messageEn: 'report run scope snapshot has no valid scopes',
    })
  }
  const entityGrant = ctx.scopes.some((scope) =>
    scope.kind === 'legal_entity' && scope.ref === run.legal_entity_id)
  const covered = creatorScopes.every((scope) => entityGrant || ctx.scopes.some((current) =>
    current.kind === scope.kind && current.ref === scope.ref))
  if (!covered) throw permissionDenied('current scopes do not cover every scope in the stored run snapshot')
}

function assertReadAccess(run: ReportRunRow, root: string, ctx: ScopeContext): void {
  if (run.requested_by !== ctx.principal.userAccountId) requireRunPermission(ctx)
  assertRunScope(run, ctx)
  ensureRootPermission(root, ctx)
}

async function selectRun(id: string, ctx: ScopeContext): Promise<ReportRunRow> {
  const query = scoped({
    text: `SELECT r.id, r.template_id, r.template_version, r.legal_entity_id, r.requested_by,
                  r.trigger, r.schedule_id, r.period_ref, r.params, r.scope_snapshot,
                  r.queued_at, r.started_at, r.finished_at, r.status, r.requested_exports,
                  r.row_count, r.totals, r.kpis, r.error, r.export_keys, r.export_errors, r.trace_id
             FROM report_run r
            WHERE r.id = $1 AND r.legal_entity_id = $2`,
    values: [id, ctx.principal.legalEntityId],
  }, reportScope(ctx), RUN_SCOPE_COLUMNS)
  const { rows } = await appPool().query<RunDbRow>(query.text, query.values)
  if (!rows[0]) throw new NotFoundException('report run not found')
  return runFromDb(rows[0])
}

async function selectTemplateById(id: string, ctx: ScopeContext): Promise<RunTemplate> {
  const row = await createReportTemplateService().get(id, ctx)
  if (row.status !== 'published') throw validation('only a published report template can be run', { template_id: id })
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    key: row.key,
    kind: row.kind,
    root: row.root,
    definition: row.definition,
    version: row.version,
    status: row.status,
  }
}

async function selectTemplateByKey(key: string, ctx: ScopeContext): Promise<RunTemplate> {
  const query = scoped({
    text: `SELECT t.id, t.legal_entity_id, t.key, t.kind, t.root, t.definition, t.version, t.status
             FROM report_template t
            WHERE t.key = $1 AND t.legal_entity_id = $2 AND t.status = 'published'`,
    values: [key, ctx.principal.legalEntityId],
  }, reportScope(ctx), TEMPLATE_SCOPE_COLUMNS)
  const { rows } = await appPool().query<RunTemplate>(`${query.text} ORDER BY t.version DESC LIMIT 1`, query.values)
  const row = rows[0]
  if (!row) throw new NotFoundException('published report template not found')
  return row
}

function historyFrom(value: string | undefined): string | null {
  if (value === undefined) return null
  const date = /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw validation('from must be YYYY-MM or YYYY-MM-DD', { from: value })
  try {
    return businessDateStart(date)
  } catch {
    throw validation('from must be a valid Amman business date', { from: value })
  }
}

async function templateForRun(id: string, legalEntityId: string, ctx: ScopeContext): Promise<RunTemplate> {
  const query = scoped({
    text: `SELECT t.id, t.legal_entity_id, t.key, t.kind, t.root, t.definition, t.version, t.status
             FROM report_template t
            WHERE t.id = $1 AND t.legal_entity_id = $2`,
    values: [id, legalEntityId],
  }, reportScope(ctx), TEMPLATE_SCOPE_COLUMNS)
  const { rows } = await appPool().query<RunTemplate>(query.text, query.values)
  if (!rows[0]) throw new NotFoundException('report template not found')
  return rows[0]
}

function visibilityRank(rule: string | undefined): number {
  return rule === 'hidden' ? 2 : rule === 'masked' ? 1 : 0
}

async function assertExportVisibility(run: ReportRunRow, template: RunTemplate, ctx: ScopeContext): Promise<void> {
  const snapshotVisibility = run.scope_snapshot.fieldVisibility
  if (!snapshotVisibility || typeof snapshotVisibility !== 'object' || ctx.fieldVisibility === undefined) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'بيانات إظهار الحقول غير متاحة',
      messageEn: 'field visibility is missing from the report context',
    })
  }
  let usedKeys: string[]
  if (template.kind === 'authored') {
    const definition = template.definition
    usedKeys = [...new Set([
      ...definition.columns,
      ...definition.group_by,
      ...definition.totals,
    ])]
  } else {
    const query = scoped({
      text: `SELECT DISTINCT field_keys.field_key
               FROM report_run_row rrw
               JOIN report_run r ON r.id = rrw.run_id
               CROSS JOIN LATERAL jsonb_object_keys(rrw.data) AS field_keys(field_key)
              WHERE rrw.run_id = $1 AND r.legal_entity_id = $2`,
      values: [run.id, run.legal_entity_id],
    }, reportScope(ctx), { legal_entity: 'r.legal_entity_id' })
    const { rows } = await appPool().query<{ field_key: string }>(
      `${query.text} AND field_keys.field_key <> '_masked' ORDER BY field_keys.field_key`,
      query.values,
    )
    usedKeys = rows.map(({ field_key }) => field_key)
  }
  const fields = await semanticFieldsForRoot(template.kind === 'fixed' ? `fixed:${template.key}` : template.root)
  const storedMap = snapshotVisibility as Record<string, Record<string, string>>
  for (const key of usedKeys) {
    const field = fields.find((candidate) => candidate.key === key)
    if (!field?.visibility_entity || !field.visibility_field) continue
    const stored = storedMap[field.visibility_entity]?.[field.visibility_field]
    const current = ctx.fieldVisibility[field.visibility_entity]?.[field.visibility_field]
    if (visibilityRank(current) > visibilityRank(stored)) throw new ExportVisibilityNarrower(run.id)
  }
}

function pageWindow(page: number, size: number): void {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || size > 500) {
    throw validation('page must be positive and size must be from 1 through 500', { page, size })
  }
}

function parseStatus(status: string | undefined): ReportRunRow['status'] | undefined {
  if (status === undefined) return undefined
  if (['queued', 'running', 'succeeded', 'failed', 'partial'].includes(status)) return status as ReportRunRow['status']
  throw validation('unknown report run status', { status })
}

async function projectRunHeader(
  run: ReportRunRow,
  template: Pick<RunTemplate, 'kind' | 'key' | 'root'>,
  ctx: ScopeContext,
): Promise<ReportRunRow> {
  if (run.requested_by === ctx.principal.userAccountId) return run
  const fieldVisibility = ctx.fieldVisibility
  if (fieldVisibility === undefined) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.MissingScopeContext,
      status: 500,
      messageAr: 'بيانات إظهار الحقول غير متاحة',
      messageEn: 'field visibility is missing from the report context',
    })
  }
  const fields = await semanticFieldsForRoot(template.kind === 'fixed' ? `fixed:${template.key}` : template.root)
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const ruleFor = (key: string): 'visible' | 'masked' | 'hidden' | null => {
    const field = byKey.get(key)
    if (!field) return null
    return field.visibility_entity && field.visibility_field
      ? fieldVisibility[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
      : 'visible'
  }
  const totals: NonNullable<ReportRunRow['totals']> = {}
  for (const [key, total] of Object.entries(run.totals ?? {})) {
    const rule = ruleFor(key)
    if (rule === 'hidden' || rule === null) continue
    totals[key] = {
      ...total,
      value: rule === 'masked' || total.value === MASKED_VALUE ? MASKED_VALUE : total.value,
    }
  }
  const kpis: ReportRunRow['kpis'] = {}
  for (const [key, value] of Object.entries(run.kpis)) {
    const rule = ruleFor(key)
    if (rule === 'hidden' || rule === null) continue
    kpis[key] = rule === 'masked' || value === MASKED_VALUE ? MASKED_VALUE : value
  }
  const params: ReportRunRow['params'] = {}
  for (const [key, value] of Object.entries(run.params)) {
    const rule = ruleFor(key)
    if (rule === 'hidden') continue
    params[key] = rule === 'masked' || value === MASKED_VALUE ? MASKED_VALUE : value
  }
  // Fixed KPI provenance is not separately stored. Keep a KPI only when its key
  // names a semantic field in fixed:<key>; derived KPIs without field provenance
  // are dropped because their visibility cannot be established safely (R-10, R-18).
  return { ...run, params, totals, kpis }
}

function publicRun(run: ReportRunRow): ReportRunRow {
  return { ...run, scope_snapshot: { scopes: run.scope_snapshot.scopes } }
}

export function createReportRunService(deps: {
  drainer: ReportRunDrainer
  queryBuilder: Pick<ReportQueryBuilder, 'rows' | 'validate'>
  fixedRegistry: () => Pick<FixedReportRegistry, 'run'>
  xlsxExporter: () => Pick<XlsxExporter, 'export'>
  pdfExporter: () => Pick<PdfExporter, 'export'>
  objectStore?: ObjectStore
}) {
  const objects = deps.objectStore ?? createLocalVolumeObjectStore()

  return {
    async enqueue(input: ReportRunEnqueueRequest & { trace_id?: string }, ctx: ScopeContext) {
      requireRunPermission(ctx)
      const template = input.template_id
        ? await selectTemplateById(input.template_id, ctx)
        : await selectTemplateByKey(input.key!, ctx)
      ensureRootPermission(template.root, ctx)
      if (template.kind === 'authored') {
        await deps.queryBuilder.validate(template.root, template.definition, input.params, ctx)
      }
      const id = ulid()
      const traceId = input.trace_id ?? ulid()
      await withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO report_run
             (id, template_id, template_version, legal_entity_id, requested_by, trigger,
              params, scope_snapshot, queued_at, status, trace_id, requested_exports, kpis)
           VALUES ($1,$2,$3,$4,$5,'manual',$6::jsonb,$7::jsonb,now(),'queued',$8,$9::text[],'{}'::jsonb)`,
          [
            id,
            template.id,
            template.version,
            ctx.principal.legalEntityId,
            ctx.principal.userAccountId,
            JSON.stringify(input.params),
            JSON.stringify(ctx),
            traceId,
            input.exports,
          ],
        )
        onCommit(tx, () => deps.drainer.scheduleReportRunDrain())
      })
      return reportRunEnqueueResponseSchema.parse({ run_id: id })
    },

    async get(id: string, ctx: ScopeContext): Promise<ReportRunRow> {
      const run = await selectRun(id, ctx)
      const template = await templateForRun(run.template_id, run.legal_entity_id, ctx)
      assertReadAccess(run, template.root, ctx)
      return projectRunHeader(run, template, ctx)
    },

    async rows(id: string, page: number, size: number, ctx: ScopeContext) {
      pageWindow(page, size)
      const run = await selectRun(id, ctx)
      const template = await templateForRun(run.template_id, run.legal_entity_id, ctx)
      assertReadAccess(run, template.root, ctx)
      if (run.status !== 'succeeded') {
        throw new ReportExportUnavailable({
          run_id: run.id,
          code: run.error ?? 'RunNotSucceeded',
        })
      }
      return deps.queryBuilder.rows(run, page, size, ctx)
    },

    async history(query: HistoryFilters, ctx: ScopeContext): Promise<ReportRunHistoryResponse> {
      pageWindow(query.page, query.size)
      requireRunPermission(ctx)
      const status = parseStatus(query.status)
      const readableRoots = Object.entries(ROOT_READ_PERMISSION)
        .filter(([, permission]) => createAuthService().can(ctx.principal, permission))
        .map(([root]) => root)
      const entityWide = ctx.scopes.some((scope) =>
        scope.kind === 'legal_entity' && scope.ref === ctx.principal.legalEntityId)
      const values: unknown[] = [
        ctx.principal.legalEntityId,
        readableRoots,
        JSON.stringify(ctx.scopes),
        entityWide,
      ]
      const clauses = [
        'r.legal_entity_id = $1',
        't.root = ANY($2::text[])',
        `NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(COALESCE(r.scope_snapshot->'scopes', '[]'::jsonb)) stored_scope
            WHERE NOT ($4::boolean OR EXISTS (
              SELECT 1 FROM jsonb_array_elements($3::jsonb) current_scope
               WHERE current_scope->>'kind' = stored_scope->>'kind'
                 AND current_scope->>'ref' = stored_scope->>'ref'
            ))
         )`,
      ]
      if (query.template !== undefined) {
        values.push(query.template)
        clauses.push(`t.key = $${values.length}`)
      }
      if (status !== undefined) {
        values.push(status)
        clauses.push(`r.status = $${values.length}`)
      }
      const from = historyFrom(query.from)
      if (from !== null) {
        values.push(from)
        clauses.push(`r.queued_at >= $${values.length}::timestamptz`)
      }
      const offset = (query.page - 1) * query.size
      const fromSql = `FROM report_run r
                       JOIN report_template t ON t.id = r.template_id AND t.legal_entity_id = r.legal_entity_id
                      WHERE ${clauses.join(' AND ')}`
      const scopedHistory = scoped({ text: `SELECT r.id ${fromSql}`, values }, reportScope(ctx), RUN_SCOPE_COLUMNS)
      const scopedCount = {
        text: `SELECT count(*)::int AS count FROM (${scopedHistory.text}) eligible_runs`,
        values: scopedHistory.values,
      }
      const { rows: countRows } = await appPool().query<{ count: number }>(scopedCount.text, scopedCount.values)
      const pageValues = [...values, query.size, offset]
      const scopedPageBase = scoped({
        text: `SELECT r.id, r.template_id, r.template_version, r.legal_entity_id, r.requested_by,
                      r.trigger, r.schedule_id, r.period_ref, r.params, r.scope_snapshot,
                      r.queued_at, r.started_at, r.finished_at, r.status, r.requested_exports,
                      r.row_count, r.totals, r.kpis, r.error, r.export_keys, r.export_errors, r.trace_id,
                      t.root, t.kind, t.key
                 ${fromSql}`,
        values: pageValues,
      }, reportScope(ctx), RUN_SCOPE_COLUMNS)
      const scopedPage = {
        text: `${scopedPageBase.text} ORDER BY r.queued_at DESC, r.id DESC LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        values: scopedPageBase.values,
      }
      const { rows } = await appPool().query<RunDbRow & { root: string; kind: 'fixed' | 'authored'; key: string }>(
        scopedPage.text, scopedPage.values,
      )
      const visible = await Promise.all(rows.map(async (row) => {
        const { root, kind, key, ...runRow } = row
        const run = runFromDb(runRow)
        const projected = await projectRunHeader(run, {
          key,
          kind,
          root,
        }, ctx)
        return publicRun(projected)
      }))
      return reportRunHistoryResponseSchema.parse({
        rows: visible,
        page: query.page,
        size: query.size,
        total_row_count: countRows[0]?.count ?? 0,
      })
    },

    async export(id: string, format: 'xlsx' | 'pdf', ctx: ScopeContext) {
      const run = await selectRun(id, ctx)
      const template = await templateForRun(run.template_id, run.legal_entity_id, ctx)
      assertReadAccess(run, template.root, ctx)
      // R-18 before availability: a caller whose visibility is narrower learns nothing
      // about the export's state, only that it is not theirs to download.
      await assertExportVisibility(run, template, ctx)
      if (!run.requested_exports.includes(format)) throw new NotFoundException('report export not found')
      if (run.status !== 'succeeded' || run.export_errors[format]) {
        throw new ReportExportUnavailable({
          run_id: run.id,
          format,
          code: run.export_errors[format] ?? run.error ?? 'RunNotSucceeded',
        })
      }
      const key = run.export_keys?.[format]
      if (!key) {
        throw new ReportExportUnavailable({ run_id: run.id, format, code: 'ExportUnavailable' })
      }
      const stored = await objects.get(key)
      return { run, bytes: stored.bytes, contentType: stored.contentType }
    },

    drainReportRuns: deps.drainer.drainReportRuns,
    whenReportDrainIdle: deps.drainer.whenReportDrainIdle,
    async sweepReportSchedules(now: Date): Promise<void> {
      await deps.drainer.recoverStaleReportRuns()
      await createReportScheduleService().sweepReportSchedules(now)
      await deps.drainer.drainReportRuns()
    },
  }
}
