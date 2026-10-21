import { isDeepStrictEqual } from 'node:util'
import { NotFoundException } from '@nestjs/common'
import {
  auditEntityLabelAr,
  AUDIT_EXPLORER_KINDS,
  QUEUE_KIND_LABEL_AR,
  queueAuditActionDetailAr,
  DOMAIN_ERROR_CODES,
  DomainError,
  type AuditAction,
  type AuditExplorerActorsResponse,
  type AuditExplorerDiffResponse,
  type AuditExplorerEntitiesResponse,
  type AuditExplorerEntity,
  type AuditExplorerEvent,
  type AuditExplorerKind,
  type AuditExplorerTimelineResponse,
} from '@tajwal/contracts'
import { MASKED_VALUE, project, scoped, type ScopeContext, type Visibility } from '../iam/index.js'
import { contractScopeClause, personInScopeClause, personScopeColumns } from '../identity/index.js'
import { appPool } from '../../platform/db/pool.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import { businessDateStart, nextBusinessDate } from '../../platform/time.js'
import { resolveAuditEntityScope } from './entity-scope.js'

export interface AuditExplorerService {
  actors(ctx: ScopeContext): Promise<AuditExplorerActorsResponse>
  entities(input: {
    type: AuditExplorerKind
    q?: string
    page?: PageWindow
    ctx: ScopeContext
  }): Promise<AuditExplorerEntitiesResponse>
  timeline(input: {
    entityType?: string
    entityId?: string
    actorId?: string
    action?: AuditAction
    from?: string
    to?: string
    includeReads?: boolean
    order?: 'asc' | 'desc'
    page?: PageWindow
    ctx: ScopeContext
  }): Promise<AuditExplorerTimelineResponse>
  diff(eventId: string, ctx: ScopeContext): Promise<AuditExplorerDiffResponse>
}

type EntitySearchRow = AuditExplorerEntity

type TimelineDbRow = {
  id: string | null
  at: Date | string | null
  actor_id: string | null
  actor_display_name: string | null
  actor_role: string | null
  realm: 'staff' | 'external' | null
  ip: string | null
  station: string | null
  request_id: string | null
  entity_type: string | null
  entity_id: string | null
  action: AuditExplorerEvent['action'] | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reason_code_id: string | null
  reason_name_ar: string | null
  total_row_count: number | string
}

type DiffDbRow = {
  id: string
  entity_type: string
  entity_id: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

const EMPTY_PAGE: PageWindow = { page: 1, limit: 50, offset: 0 }

function searchTerm(q: string | undefined): string | null {
  const trimmed = q?.trim()
  return trimmed ? trimmed : null
}

function hasLegalEntityWideGrant(ctx: ScopeContext): boolean {
  return ctx.scopes.some((scope) =>
    scope.kind === 'legal_entity' && scope.ref === ctx.principal.legalEntityId,
  )
}

/** The entity table and searchable instance fields are fixed by A-22. */
const PERSON_LABEL_SQL = `concat_ws(' · ', p.name_ar, p.master_job_number)`

/** A queue item names its kind in Arabic — the code-side constant as a SQL literal (never
 *  data), so the picker label and the search both read «يوم شخص يتجاوز 16 ساعة». */
const QUEUE_KIND_LABEL_SQL = `('${JSON.stringify(QUEUE_KIND_LABEL_AR).replaceAll("'", "''")}'::jsonb ->> q.kind)`
/** The item's business date as T-7 shows it (DD/MM/YYYY), else its period. */
const QUEUE_DATE_SQL = `CASE
      WHEN COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
      THEN to_char(COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date')::date, 'DD/MM/YYYY')
      ELSE trim(q.period::text)
    END`

const ENTITY_SEARCH_SQL: Record<AuditExplorerKind, string> = {
  person: `
    SELECT 'person'::text AS type, p.id,
           ${PERSON_LABEL_SQL} AS label_ar
      FROM person p
     WHERE p.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', p.id, p.name_ar, p.name_en,
                                                        p.master_job_number)), lower($2)) > 0)
  `,
  employment_contract: `
    SELECT 'employment_contract'::text AS type, c.id,
           ${PERSON_LABEL_SQL} AS label_ar
      FROM employment_contract c
      JOIN person p ON p.id = c.person_id AND p.legal_entity_id = c.legal_entity_id
     WHERE c.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', c.id, p.name_ar, p.name_en,
                                                        p.master_job_number)), lower($2)) > 0)
  `,
  attendance_record: `
    SELECT 'attendance_record'::text AS type, a.id,
           concat_ws(' · ', ${PERSON_LABEL_SQL}, a.entry_date::text) AS label_ar
      FROM attendance_record a
      JOIN person p ON p.id = a.person_id AND p.legal_entity_id = a.legal_entity_id
     WHERE a.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', a.id, a.entry_date::text, p.name_ar,
                                                        p.name_en, p.master_job_number)), lower($2)) > 0)
  `,
  payslip: `
    SELECT 'payslip'::text AS type, s.id,
           concat_ws(' · ', ${PERSON_LABEL_SQL}, s.period_ref) AS label_ar
      FROM payslip s
      JOIN person p ON p.id = s.person_id AND p.legal_entity_id = s.legal_entity_id
     WHERE s.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', s.id, s.period_ref, p.name_ar,
                                                        p.name_en, p.master_job_number)), lower($2)) > 0)
  `,
  invoice: `
    SELECT 'invoice'::text AS type, i.id,
           concat_ws(' · ', i.number, c.name_ar, i.period) AS label_ar
      FROM invoice i
      JOIN client c ON c.id = i.client_id AND c.legal_entity_id = i.legal_entity_id
     WHERE i.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', i.id, i.number, i.period,
                                                        c.name_ar)), lower($2)) > 0)
  `,
  user_account: `
    SELECT 'user_account'::text AS type, u.id,
           u.display_name AS label_ar
      FROM user_account u
     WHERE u.legal_entity_id = $1 AND u.is_system = false
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', u.id, u.display_name, u.login)), lower($2)) > 0)
  `,
  rule_set: `
    SELECT 'rule_set'::text AS type, r.id,
           concat_ws(' · ', r.name, r.version::text) AS label_ar
      FROM rule_set r
     WHERE r.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', r.id, r.name, r.version::text,
                                                        r.status)), lower($2)) > 0)
  `,
  review_queue_item: `
    SELECT 'review_queue_item'::text AS type, q.id,
           concat_ws(' · ', ${QUEUE_KIND_LABEL_SQL}, p.name_ar, p.master_job_number, ${QUEUE_DATE_SQL}) AS label_ar
      FROM review_queue_item q
      LEFT JOIN person p ON p.id = q.person_id AND p.legal_entity_id = q.legal_entity_id
     WHERE q.legal_entity_id = $1
       AND ($2::text IS NULL OR strpos(lower(concat_ws(' ', q.id, q.kind, ${QUEUE_KIND_LABEL_SQL},
                                                        p.name_ar, p.name_en, p.master_job_number,
                                                        ${QUEUE_DATE_SQL},
                                                        q.subject_ref->>'entry_date')), lower($2)) > 0)
  `,
}

const ENTITY_ID_COLUMN: Record<AuditExplorerKind, string> = {
  person: 'p.id',
  employment_contract: 'c.id',
  attendance_record: 'a.id',
  payslip: 's.id',
  invoice: 'i.id',
  user_account: 'u.id',
  rule_set: 'r.id',
  review_queue_item: 'q.id',
}

const LEGAL_ENTITY_WIDE_ENTITY_TABLES: Readonly<Record<string, { table: string; alias: string }>> = {
  accounting_period: { table: 'accounting_period', alias: 'ap' },
  user_account: { table: 'user_account', alias: 'u' },
  rule_set: { table: 'rule_set', alias: 'r' },
}

function appendWhere(sql: string, condition: string): string {
  return `${sql}\n AND (${condition})`
}

/**
 * Applies existing repository scope predicates to a picker query. The legal-entity
 * predicate is already in each fixed query; person and contract visibility below it
 * reuses the identity repository's grant-union rules (spec §2.7, W1-6).
 */
function scopedPickerQuery(
  kind: AuditExplorerKind,
  sql: string,
  values: unknown[],
  ctx: ScopeContext,
): string {
  if (kind === 'person') {
    const start = values.length
    const query = scoped({ text: sql, values: [...values] }, ctx, personScopeColumns(ctx))
    values.push(...query.values.slice(start))
    const personScope = personInScopeClause(ctx, values, undefined, 'historical')
    return personScope ? appendWhere(query.text, personScope) : query.text
  }

  if (kind === 'employment_contract') {
    let text = sql
    if (hasLegalEntityWideGrant(ctx)) {
      const start = values.length
      const query = scoped({ text, values: [...values] }, ctx, { legal_entity: 'c.legal_entity_id' })
      values.push(...query.values.slice(start))
      text = query.text
    }
    const contractScope = contractScopeClause(ctx, values, 'c')
    if (contractScope) return appendWhere(text, contractScope)
    return hasLegalEntityWideGrant(ctx) ? text : appendWhere(text, 'FALSE')
  }

  if (kind === 'attendance_record' || kind === 'payslip') {
    const start = values.length
    const query = scoped(
      { text: sql, values: [...values] },
      ctx,
      personScopeColumns(ctx),
    )
    values.push(...query.values.slice(start))
    const personScope = personInScopeClause(ctx, values, undefined, 'historical')
    let text = personScope ? appendWhere(query.text, personScope) : query.text
    const contractScope = contractScopeClause(ctx, values, 'row_contract')
    if (contractScope) {
      const recordAlias = kind === 'attendance_record' ? 'a' : 's'
      text = appendWhere(text, `EXISTS (
        SELECT 1 FROM employment_contract row_contract
         WHERE row_contract.id = ${recordAlias}.employment_contract_id AND ${contractScope}
      )`)
    }
    return text
  }

  if (kind === 'invoice') {
    const columns = resolveAuditEntityScope('invoice', ctx, 'i')
    if (!columns) return appendWhere(sql, 'FALSE')
    const start = values.length
    const query = scoped({ text: sql, values: [...values] }, ctx, columns)
    values.push(...query.values.slice(start))
    return query.text
  }

  // The same scope the queue's own reads apply (`queue-support.ts` LEGAL_ENTITY_SCOPE):
  // whoever can open the item on T-7 can open its history here, and nobody else.
  if (kind === 'review_queue_item') {
    const start = values.length
    const query = scoped({ text: sql, values: [...values] }, ctx, { legal_entity: 'q.legal_entity_id' })
    values.push(...query.values.slice(start))
    return query.text
  }

  // Accounts and rule sets are wholly legal-entity records; a site/client grant
  // alone does not make either entity visible (W1-6).
  if (!hasLegalEntityWideGrant(ctx)) return appendWhere(sql, 'FALSE')
  const start = values.length
  const alias = kind === 'user_account' ? 'u' : 'r'
  const query = scoped({ text: sql, values: [...values] }, ctx, { legal_entity: `${alias}.legal_entity_id` })
  values.push(...query.values.slice(start))
  return query.text
}

function validationError(): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'يجب تحديد نوع العنصر ومعرّفه لهذا النطاق',
    messageEn: 'entity_type and entity_id are required for this data scope',
    details: {
      fields: [
        { path: 'entity_type', code: 'required', message_en: 'required', message_ar: 'مطلوب' },
        { path: 'entity_id', code: 'required', message_en: 'required', message_ar: 'مطلوب' },
      ],
    },
  })
}

function notFound(resource: string, id: string): NotFoundException {
  return new NotFoundException(`${resource} ${id} does not exist`)
}

function isExplorerKind(value: string): value is AuditExplorerKind {
  return (AUDIT_EXPLORER_KINDS as readonly string[]).includes(value)
}

async function entityIsVisible(type: string, id: string, ctx: ScopeContext): Promise<boolean> {
  const legalEntityWideTable = Object.hasOwn(LEGAL_ENTITY_WIDE_ENTITY_TABLES, type)
    ? LEGAL_ENTITY_WIDE_ENTITY_TABLES[type]
    : undefined
  if (legalEntityWideTable) {
    if (!hasLegalEntityWideGrant(ctx)) return false
    const { table, alias } = legalEntityWideTable
    const query = scoped(
      { text: `SELECT ${alias}.id FROM ${table} ${alias} WHERE ${alias}.id = $1`, values: [id] },
      ctx,
      { legal_entity: `${alias}.legal_entity_id` },
    )
    const { rows } = await appPool().query(query.text, query.values)
    return rows.length > 0
  }
  if (!isExplorerKind(type)) return hasLegalEntityWideGrant(ctx)
  const values: unknown[] = [ctx.principal.legalEntityId, '', id]
  const sql = scopedPickerQuery(
    type,
    appendWhere(ENTITY_SEARCH_SQL[type], `${ENTITY_ID_COLUMN[type]} = $3`),
    values,
    ctx,
  )
  const { rows } = await appPool().query(sql + '\nLIMIT 1', values)
  return rows.length > 0
}

async function requireEntityVisible(type: string, id: string, ctx: ScopeContext): Promise<void> {
  if (!(await entityIsVisible(type, id, ctx))) throw notFound(type, id)
}

function requireEntityFilter(input: { entityType?: string; entityId?: string }, ctx: ScopeContext): void {
  const hasType = input.entityType !== undefined
  const hasId = input.entityId !== undefined
  if (hasId && !hasType) throw validationError()
  if ((!hasType || (hasType && !hasId)) && !hasLegalEntityWideGrant(ctx)) throw validationError()
}

function mostRestrictiveVisibility(values: Visibility[]): Visibility | undefined {
  if (values.includes('hidden')) return 'hidden'
  if (values.includes('masked')) return 'masked'
  return values.includes('visible') ? 'visible' : undefined
}

const NESTED_ENTITY_BY_KEY: Readonly<Record<string, string>> = {
  person: 'person',
  ocr_suggestions: 'person',
  contract: 'employment_contract',
  employment_contract: 'employment_contract',
  profile: 'person_disbursement_profile',
  disbursement_profile: 'person_disbursement_profile',
}

function projectFallbackDocument(document: Record<string, unknown>, ctx: ScopeContext): Record<string, unknown> {
  const effective: Record<string, Visibility> = {}
  for (const key of Object.keys(document)) {
    const applicable = Object.values(ctx.fieldVisibility ?? {})
      .map((fields) => fields[key])
      .filter((rule): rule is Visibility => rule !== undefined)
    const rule = mostRestrictiveVisibility(applicable)
    if (rule) effective[key] = rule
  }
  return project('__audit_nested_fallback__', document, {
    ...ctx,
    fieldVisibility: {
      ...ctx.fieldVisibility,
      __audit_nested_fallback__: effective,
    },
  })
}

function projectAuditDocument(
  entityType: string,
  document: Record<string, unknown> | null,
  ctx: ScopeContext | undefined,
  nested = false,
): Record<string, unknown> | null {
  if (document === null || ctx === undefined) return document
  const projectedDocument = nested ? projectFallbackDocument(document, ctx) : project(entityType, document, ctx)
  const projected: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(projectedDocument)) {
    if (field === '_masked') {
      projected[field] = value
      continue
    }
    const original = document[field]
    const childEntity = NESTED_ENTITY_BY_KEY[field]
    if (Array.isArray(value)) {
      const entries: unknown[] = []
      value.forEach((entry, index) => {
        if (!isRecord(entry)) {
          entries.push(entry)
          return
        }
        const originalEntry = Array.isArray(original) ? original[index] : undefined
        const source = isRecord(originalEntry) ? originalEntry : entry
        const ownerEntity = childEntity ?? entityType
        const projectedEntry = projectAuditDocument(ownerEntity, source, ctx, childEntity === undefined) ?? {}
        const fieldVisibility = namedSensitiveField(ownerEntity, source, ctx)
        if (fieldVisibility === 'hidden') return
        if (fieldVisibility === 'masked' && Object.hasOwn(source, 'value')) {
          projectedEntry['value'] = MASKED_VALUE
          const masked = isRecord(projectedEntry['_masked']) ? projectedEntry['_masked'] : {}
          projectedEntry['_masked'] = { ...masked, value: true }
        }
        entries.push(projectedEntry)
      })
      projected[field] = entries
    } else if (isRecord(value)) {
      const source = isRecord(original) ? original : value
      projected[field] = projectAuditDocument(childEntity ?? entityType, source, ctx, childEntity === undefined) ?? {}
    } else {
      projected[field] = value
    }
  }
  return projected
}

/** Fixed audit reports use the explorer's payload projection so nested values obey the same mask rules. */
export function projectAuditPayload(
  entityType: string,
  document: Record<string, unknown> | null,
  ctx: ScopeContext,
): Record<string, unknown> | null {
  return projectAuditDocument(entityType, document, ctx)
}

function namedSensitiveField(
  ownerEntity: string,
  entry: Record<string, unknown>,
  ctx: ScopeContext,
): Visibility | undefined {
  for (const key of ['field', 'name', 'key']) {
    const name = entry[key]
    if (typeof name !== 'string' || !Object.hasOwn(entry, 'value')) continue
    const ownRule = ctx.fieldVisibility?.[ownerEntity]?.[name]
    const rule = ownRule ?? mostRestrictiveVisibility(
      Object.values(ctx.fieldVisibility ?? {})
        .map((fields) => fields[name])
        .filter((visibility): visibility is Visibility => visibility !== undefined),
    )
    if (rule === 'masked' || rule === 'hidden') return rule
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function withoutMaskMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutMaskMetadata)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== '_masked')
    .map(([key, child]) => [key, withoutMaskMetadata(child)]))
}

function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const masked = new Set([
    ...Object.keys(isRecord(before['_masked']) ? before['_masked'] : {}),
    ...Object.keys(isRecord(after['_masked']) ? after['_masked'] : {}),
  ])
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((field) => field !== '_masked' && !masked.has(field))
    .filter((field) => !isDeepStrictEqual(
      withoutMaskMetadata(before[field]),
      withoutMaskMetadata(after[field]),
    ))
    .toSorted()
}

function changedValues(
  fields: readonly string[],
  document: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(fields
    .filter((field) => Object.hasOwn(document, field))
    .map((field) => [field, document[field]]))
}

function eventTime(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString()
}

function mapTimelineRow(row: TimelineDbRow, ctx: ScopeContext): AuditExplorerEvent {
  const entityType = row.entity_type as string
  return {
    id: row.id as string,
    at: eventTime(row.at as Date | string),
    actor_id: row.actor_id,
    actor_display_name: row.actor_display_name,
    actor_role: row.actor_role,
    realm: row.realm,
    ip: row.ip,
    station: row.station,
    request_id: row.request_id,
    entity_type: entityType,
    entity_type_label_ar: auditEntityLabelAr(entityType),
    entity_id: row.entity_id,
    action: row.action as AuditExplorerEvent['action'],
    before: projectAuditDocument(entityType, row.before, ctx),
    after: projectAuditDocument(entityType, row.after, ctx),
    reason: row.reason,
    reason_code_id: row.reason_code_id,
    reason_name_ar: row.reason_name_ar,
    action_detail_ar: entityType === 'review_queue_item' && row.action === 'update'
      ? queueAuditActionDetailAr(row.before, row.after)
      : null,
  }
}

function nestedPersonId(document: Record<string, unknown> | null): string | undefined {
  if (!document) return undefined
  const person = document['person']
  if (isRecord(person) && typeof person['id'] === 'string') return person['id']
  if (typeof document['person_id'] === 'string') return document['person_id']
  return undefined
}

function nestedPayslipId(document: Record<string, unknown> | null): string | undefined {
  if (!document) return undefined
  return typeof document['payslip_id'] === 'string' ? document['payslip_id'] : undefined
}

export function createAuditExplorerService(): AuditExplorerService {
  return {
    async actors(ctx) {
      requireEntityFilter({}, ctx)
      const result = await appPool().query<{ id: string; display_name: string }>(
        // Driven from the (few) accounts, probing audit_event_actor per account: a DISTINCT over
        // audit_event would scan every partition of three years of events (gate §4's timeline budget).
        `SELECT actor.id,
                CASE WHEN actor.is_system THEN 'النظام' ELSE actor.display_name END AS display_name
           FROM user_account actor
          WHERE actor.legal_entity_id = $1
            AND EXISTS (SELECT 1 FROM audit_event event
                         WHERE event.actor_id = actor.id AND event.legal_entity_id = actor.legal_entity_id)
          ORDER BY actor.display_name ASC, actor.id ASC`,
        [ctx.principal.legalEntityId],
      )
      return { rows: result.rows, total_row_count: result.rows.length }
    },

    async entities(input) {
      const values: unknown[] = [input.ctx.principal.legalEntityId, searchTerm(input.q)]
      const from = scopedPickerQuery(input.type, ENTITY_SEARCH_SQL[input.type], values, input.ctx)
      const result = await pagedList<EntitySearchRow>(appPool(), {
        select: 'entity.type, entity.id, entity.label_ar',
        from: `(${from}) AS entity`,
        values,
        orderBy: ['label_ar ASC', 'type ASC', 'id ASC'],
        page: input.page ?? EMPTY_PAGE,
      })
      return { rows: result.rows, total_row_count: result.total_row_count }
    },

    async timeline(input) {
      requireEntityFilter(input, input.ctx)
      if (input.entityType !== undefined && input.entityId !== undefined) {
        await requireEntityVisible(input.entityType, input.entityId, input.ctx)
      }

      const values: unknown[] = [input.ctx.principal.legalEntityId]
      const conditions = ['a.legal_entity_id = $1']
      if (input.entityType === 'payslip' && input.entityId !== undefined) {
        values.push(input.entityType, input.entityId)
        conditions.push(
          `(a.entity_type = $${values.length - 1} AND a.entity_id = $${values.length}` +
          ` OR (a.entity_type = 'payslip_line' AND` +
          ` (a.before ->> 'payslip_id' = $${values.length} OR a.after ->> 'payslip_id' = $${values.length})))`,
        )
      } else {
        if (input.entityType !== undefined) {
          values.push(input.entityType)
          conditions.push(`a.entity_type = $${values.length}`)
        }
        if (input.entityId !== undefined) {
          values.push(input.entityId)
          conditions.push(`a.entity_id = $${values.length}`)
        }
      }
      if (input.actorId !== undefined) {
        values.push(input.actorId)
        conditions.push(`a.actor_id = $${values.length}`)
      }
      if (input.action !== undefined) {
        values.push(input.action)
        conditions.push(`a.action = $${values.length}`)
      }
      if (input.from !== undefined) {
        values.push(businessDateStart(input.from))
        conditions.push(`a.at >= $${values.length}::timestamptz`)
      }
      if (input.to !== undefined) {
        values.push(businessDateStart(nextBusinessDate(input.to)))
        conditions.push(`a.at < $${values.length}::timestamptz`)
      }
      if (input.action !== 'read' && input.includeReads !== true) conditions.push(`a.action <> 'read'`)

      const where = conditions.join(' AND ')
      const page = input.page ?? EMPTY_PAGE
      const limitParam = values.length + 1
      const offsetParam = values.length + 2
      // HTTP always supplies the schema default (`desc`). Direct service callers from
      // the existing audit seam retain their historical oldest-first default.
      const direction = input.order === undefined || input.order === 'asc' ? 'ASC' : 'DESC'
      const result = await appPool().query<TimelineDbRow>(
        `WITH aggregate AS MATERIALIZED (
           SELECT count(*)::int AS total_row_count
             FROM audit_event a
            WHERE ${where}
         ), page AS (
           SELECT a.id, a.at, a.actor_id,
                  CASE WHEN actor.is_system THEN 'النظام' ELSE actor.display_name END AS actor_display_name,
                  a.actor_role, a.realm, host(a.ip) AS ip, a.station, a.request_id,
                  a.entity_type, a.entity_id, a.action, a.before, a.after,
                  a.reason, a.reason_code_id, reason_code.name_ar AS reason_name_ar
             FROM audit_event a
             LEFT JOIN user_account actor
               ON actor.id = a.actor_id AND actor.legal_entity_id = a.legal_entity_id
             LEFT JOIN reason_code
               ON reason_code.id = a.reason_code_id AND reason_code.legal_entity_id = a.legal_entity_id
             WHERE ${where}
             ORDER BY a.at ${direction}, a.id ${direction}
             LIMIT $${limitParam} OFFSET $${offsetParam}
          )
          SELECT page.id, page.at, page.actor_id, page.actor_display_name,
                 page.actor_role, page.realm, page.ip, page.station, page.request_id,
                 page.entity_type, page.entity_id, page.action, page.before, page.after,
                 page.reason, page.reason_code_id, page.reason_name_ar, aggregate.total_row_count
           FROM aggregate
           LEFT JOIN page ON true
          ORDER BY page.at ${direction} NULLS FIRST, page.id ${direction} NULLS FIRST`,
        [...values, page.limit, page.offset],
      )
      const totalRowCount = Number(result.rows[0]?.total_row_count ?? 0)
      const rows = result.rows
        .filter((row) => row.id !== null)
        .map((row) => mapTimelineRow(row, input.ctx))
      return { rows, total_row_count: totalRowCount, totals: {} }
    },

    async diff(eventId, ctx) {
      const { rows } = await appPool().query<DiffDbRow>(
        `SELECT id, entity_type, entity_id, before, after
           FROM audit_event
          WHERE id = $1 AND legal_entity_id = $2
          ORDER BY at DESC
          LIMIT 1`,
        [eventId, ctx.principal.legalEntityId],
      )
      const event = rows[0]
      if (!event) throw notFound('audit_event', eventId)

      if (!hasLegalEntityWideGrant(ctx)) {
        if (event.entity_id && (
          isExplorerKind(event.entity_type) ||
          Object.hasOwn(LEGAL_ENTITY_WIDE_ENTITY_TABLES, event.entity_type)
        )) {
          await requireEntityVisible(event.entity_type, event.entity_id, ctx)
        } else if (event.entity_type === 'payslip_line') {
          const slipId = nestedPayslipId(event.before) ?? nestedPayslipId(event.after)
          if (!slipId) throw notFound('audit_event', eventId)
          await requireEntityVisible('payslip', slipId, ctx)
        } else {
          const personId = nestedPersonId(event.before) ?? nestedPersonId(event.after)
          if (!personId) throw notFound('audit_event', eventId)
          await requireEntityVisible('person', personId, ctx)
        }
      }

      const before = projectAuditDocument(event.entity_type, event.before, ctx) ?? {}
      const after = projectAuditDocument(event.entity_type, event.after, ctx) ?? {}
      const fields = changedFields(before, after)
      return {
        event_id: event.id,
        changed_fields: fields,
        before: changedValues(fields, before),
        after: changedValues(fields, after),
      }
    },
  }
}
