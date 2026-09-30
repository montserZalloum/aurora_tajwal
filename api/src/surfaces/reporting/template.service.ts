import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  reportTemplateRowSchema,
  type CreateReportTemplateRequest,
  type ReportTemplateRow,
  type ReportTemplatesResponse,
  type RetireReportTemplateRequest,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { compileReportFilter } from './filter-compiler.js'
import { validateReportDefinition } from './definition-validation.js'
import { ensureRootPermission } from './root-permissions.js'

type TemplateDbRow = {
  id: string
  legal_entity_id: string
  key: string
  name_ar: string
  kind: 'fixed' | 'authored'
  root: string
  definition: ReportTemplateRow['definition']
  layout: Record<string, unknown> | null
  version: number
  status: ReportTemplateRow['status']
  owner_id: string
  created_at: Date | string
  published_at: Date | string | null
  superseded_by: string | null
  review_state: ReportTemplateRow['review_state']
}

const TEMPLATE_COLUMNS = `t.id, t.legal_entity_id, t.key, t.name_ar, t.kind, t.root, t.definition, t.layout,
                          t.version, t.status, t.owner_id, t.created_at, t.published_at, t.superseded_by, t.review_state`
const TEMPLATE_SCOPE = { legal_entity: 't.legal_entity_id' } as const

function templateContext(ctx: ScopeContext): ScopeContext {
  return {
    ...ctx,
    scopes: [...ctx.scopes, { kind: 'legal_entity', ref: ctx.principal.legalEntityId }],
  }
}

function dateIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function fromDb(row: TemplateDbRow): ReportTemplateRow {
  return reportTemplateRowSchema.parse({
    ...row,
    created_at: dateIso(row.created_at),
    published_at: dateIso(row.published_at),
  })
}

function conflict(messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن تنفيذ دورة حياة قالب التقرير في حالته الحالية',
    messageEn,
    details,
  })
}

function assertAuthoredRoot(root: string): void {
  if (!root.startsWith('fixed:')) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.FieldNotFilterable,
    status: 422,
    messageAr: 'الجذور الثابتة متاحة من دليل التقارير فقط',
    messageEn: 'fixed report roots are catalogue-only and cannot back authored templates',
    details: { field: root, use: 'authored_template' },
  })
}

function assertFiltersCompile(
  definition: ReportTemplateRow['definition'],
  fields: readonly SemanticFieldRow[],
): void {
  if (definition.filters) compileReportFilter(definition.filters, fields, [])
}

async function selectTemplate(
  id: string,
  ctx: ScopeContext,
  tx?: Tx,
  lock = false,
): Promise<TemplateDbRow> {
  const base = scoped({
    text: `SELECT ${TEMPLATE_COLUMNS} FROM report_template t
           WHERE t.id = $1 AND t.legal_entity_id = $2`,
    values: [id, ctx.principal.legalEntityId],
  }, templateContext(ctx), TEMPLATE_SCOPE)
  const suffix = lock ? ' FOR UPDATE' : ''
  const { rows } = await (tx ?? appPool()).query<TemplateDbRow>(`${base.text}${suffix}`, base.values)
  const row = rows[0]
  if (!row) throw new NotFoundException('report template not found')
  return row
}

function writeAudit(
  action: 'create' | 'update' | 'activate' | 'fork' | 'archive',
  entityId: string,
  ctx: ScopeContext,
  after: Record<string, unknown>,
  before: Record<string, unknown> | null = null,
  reason: string | null = null,
): Promise<string> {
  return createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    legalEntityId: ctx.principal.legalEntityId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'report_template',
    entityId,
    action,
    before,
    after,
    reason,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}

function scopedTemplateById(id: string, ctx: ScopeContext) {
  return scoped({
    text: 'SELECT t.id FROM report_template t WHERE t.id = $1 AND t.legal_entity_id = $2',
    values: [id, ctx.principal.legalEntityId],
  }, templateContext(ctx), TEMPLATE_SCOPE)
}

function templateKey(): string {
  return `rpt_${ulid().toLowerCase()}`
}

export function createReportTemplateService() {
  return {
    async list(ctx: ScopeContext): Promise<ReportTemplatesResponse> {
      const query = scoped({
        text: `SELECT ${TEMPLATE_COLUMNS} FROM report_template t WHERE t.legal_entity_id = $1`,
        values: [ctx.principal.legalEntityId],
      }, templateContext(ctx), TEMPLATE_SCOPE)
      const { rows } = await appPool().query<TemplateDbRow>(
        `SELECT * FROM (${query.text}) templates ORDER BY templates.key, templates.version`, query.values,
      )
      const templates = rows.map(fromDb)
      return { rows: templates, total_row_count: templates.length }
    },

    async get(id: string, ctx: ScopeContext): Promise<ReportTemplateRow> {
      return fromDb(await selectTemplate(id, ctx))
    },

    async create(input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow> {
      assertAuthoredRoot(input.root)
      ensureRootPermission(input.root, ctx)
      const checked = await validateReportDefinition(input.root, input.definition, ctx, 'save')
      assertFiltersCompile(input.definition, checked.fields)
      const id = ulid()
      const key = templateKey()
      return inTransaction(async (tx) => {
        const { rows } = await tx.query<TemplateDbRow>(
          `INSERT INTO report_template
             (id, legal_entity_id, key, name_ar, kind, root, definition, layout, version, status, owner_id, review_state)
           VALUES ($1, $2, $3, $4, 'authored', $5, $6::jsonb, $7::jsonb, 1, 'draft', $8, 'unreviewed')
           RETURNING ${TEMPLATE_COLUMNS.replaceAll('t.', '')}`,
          [id, ctx.principal.legalEntityId, key, input.name_ar, input.root,
            JSON.stringify(input.definition), input.layout === undefined ? null : JSON.stringify(input.layout), ctx.principal.userAccountId],
        )
        const row = rows[0]
        if (!row) throw new Error('report template INSERT returned no row')
        await writeAudit('create', id, ctx, { key, root: input.root, version: 1, status: 'draft' })
        return fromDb(row)
      })
    },

    async update(id: string, input: CreateReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow> {
      assertAuthoredRoot(input.root)
      return inTransaction(async (tx) => {
        const existing = await selectTemplate(id, ctx, tx, true)
        if (existing.status !== 'draft' || existing.kind !== 'authored') {
          throw conflict('only an authored draft report template can be updated', { id, status: existing.status })
        }
        if (input.root !== existing.root) {
          throw conflict('an existing template key cannot change root', { id, root: existing.root })
        }
        ensureRootPermission(existing.root, ctx)
        const checked = await validateReportDefinition(existing.root, input.definition, ctx, 'save')
        assertFiltersCompile(input.definition, checked.fields)
        const layout = input.layout === undefined ? existing.layout : input.layout
        const allowed = scopedTemplateById(id, ctx)
        const firstUpdateValue = allowed.values.length + 1
        const query = {
          text: `WITH writable AS (${allowed.text})
                 UPDATE report_template t
                    SET name_ar = $${firstUpdateValue},
                        definition = $${firstUpdateValue + 1}::jsonb, layout = $${firstUpdateValue + 2}::jsonb
                   FROM writable
                  WHERE t.id = writable.id AND t.legal_entity_id = $2
                  RETURNING ${TEMPLATE_COLUMNS}`,
          values: [...allowed.values, input.name_ar, JSON.stringify(input.definition),
            layout === null ? null : JSON.stringify(layout)],
        }
        const { rows } = await tx.query<TemplateDbRow>(query.text, query.values)
        const row = rows[0]
        if (!row) throw new NotFoundException('report template not found')
        await writeAudit('update', id, ctx, { root: existing.root, status: 'draft' }, { root: existing.root, status: existing.status })
        return fromDb(row)
      })
    },

    async publish(id: string, ctx: ScopeContext): Promise<ReportTemplateRow> {
      return inTransaction(async (tx) => {
        const locked = await selectTemplate(id, ctx, tx, true)
        if (locked.status !== 'draft' || locked.kind !== 'authored') {
          throw conflict('only an authored draft report template can be published', { id, status: locked.status })
        }
        ensureRootPermission(locked.root, ctx)
        const checked = await validateReportDefinition(locked.root, locked.definition, ctx, 'publish')
        assertFiltersCompile(locked.definition, checked.fields)
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${locked.legal_entity_id}:${locked.key}`])
        const currentQuery = scoped({
          text: `SELECT t.id, t.status FROM report_template t
                  WHERE t.legal_entity_id = $1 AND t.key = $2 AND t.status = 'published' AND t.id <> $3`,
          values: [locked.legal_entity_id, locked.key, locked.id],
        }, templateContext(ctx), TEMPLATE_SCOPE)
        const { rows: currentRows } = await tx.query<{ id: string; status: string }>(`${currentQuery.text} FOR UPDATE`, currentQuery.values)
        for (const current of currentRows) {
          const allowed = scopedTemplateById(current.id, ctx)
          const successorParam = allowed.values.length + 1
          const priorUpdate = {
            text: `WITH writable AS (${allowed.text})
                   UPDATE report_template t SET status = 'retired', superseded_by = $${successorParam}
                     FROM writable
                    WHERE t.id = writable.id AND t.legal_entity_id = $2
                    RETURNING t.id`,
            values: [...allowed.values, locked.id],
          }
          await tx.query(priorUpdate.text, priorUpdate.values)
          await writeAudit('update', current.id, ctx,
            { status: 'retired', superseded_by: locked.id }, { status: 'published', superseded_by: null })
        }
        const allowed = scopedTemplateById(locked.id, ctx)
        const update = {
          text: `WITH writable AS (${allowed.text})
                 UPDATE report_template t SET status = 'published', published_at = now()
                   FROM writable
                  WHERE t.id = writable.id AND t.legal_entity_id = $2
                  RETURNING ${TEMPLATE_COLUMNS}`,
          values: allowed.values,
        }
        const { rows } = await tx.query<TemplateDbRow>(update.text, update.values)
        const row = rows[0]
        if (!row) throw new NotFoundException('report template not found')
        await writeAudit('activate', locked.id, ctx,
          { key: locked.key, version: locked.version, status: 'published' }, { status: 'draft' })
        return fromDb(row)
      })
    },

    async fork(id: string, ctx: ScopeContext): Promise<ReportTemplateRow> {
      return inTransaction(async (tx) => {
        const source = await selectTemplate(id, ctx, tx, true)
        if (source.status === 'retired' || source.kind !== 'authored') {
          throw conflict('only an authored non-retired template can be forked', { id, status: source.status })
        }
        ensureRootPermission(source.root, ctx)
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${source.legal_entity_id}:${source.key}`])
        const checked = await validateReportDefinition(source.root, source.definition, ctx, 'save')
        assertFiltersCompile(source.definition, checked.fields)
        const versionQuery = scoped({
          text: `SELECT COALESCE(MAX(t.version), 0)::int AS version FROM report_template t
                  WHERE t.legal_entity_id = $1 AND t.key = $2`,
          values: [source.legal_entity_id, source.key],
        }, templateContext(ctx), TEMPLATE_SCOPE)
        const { rows: versionRows } = await tx.query<{ version: number }>(versionQuery.text, versionQuery.values)
        const version = (versionRows[0]?.version ?? source.version) + 1
        const forkId = ulid()
        const { rows } = await tx.query<TemplateDbRow>(
          `INSERT INTO report_template
             (id, legal_entity_id, key, name_ar, kind, root, definition, layout, version, status, owner_id, review_state)
           VALUES ($1, $2, $3, $4, 'authored', $5, $6::jsonb, $7::jsonb, $8, 'draft', $9, $10)
           RETURNING ${TEMPLATE_COLUMNS.replaceAll('t.', '')}`,
          [forkId, source.legal_entity_id, source.key, source.name_ar, source.root,
            JSON.stringify(source.definition), source.layout === null ? null : JSON.stringify(source.layout), version,
            ctx.principal.userAccountId, source.review_state],
        )
        const row = rows[0]
        if (!row) throw new Error('report template fork INSERT returned no row')
        await writeAudit('fork', forkId, ctx,
          { key: source.key, version, status: 'draft', forked_from_id: source.id }, { source_version: source.version })
        return fromDb(row)
      })
    },

    async retire(id: string, input: RetireReportTemplateRequest, ctx: ScopeContext): Promise<ReportTemplateRow> {
      return inTransaction(async (tx) => {
        const existing = await selectTemplate(id, ctx, tx, true)
        if (existing.status === 'retired') throw conflict('report template is already retired', { id })
        if (existing.kind === 'fixed') throw conflict('fixed report templates cannot be retired', { id, kind: existing.kind })
        const allowed = scopedTemplateById(id, ctx)
        const query = {
          text: `WITH writable AS (${allowed.text})
                 UPDATE report_template t SET status = 'retired'
                   FROM writable
                  WHERE t.id = writable.id AND t.legal_entity_id = $2
                  RETURNING ${TEMPLATE_COLUMNS}`,
          values: allowed.values,
        }
        const { rows } = await tx.query<TemplateDbRow>(query.text, query.values)
        const row = rows[0]
        if (!row) throw new NotFoundException('report template not found')
        await writeAudit('archive', id, ctx, { status: 'retired' }, { status: existing.status }, input.reason)
        return fromDb(row)
      })
    },
  }
}
