import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'

export type MigrationWriteContext = WriteContext & {
  legalEntityId?: string
  permissions?: readonly string[]
  /** Request grants carried through to the service; writes never invent a wider scope. */
  scopeContext?: ScopeContext
}

export type MigrationContext = ScopeContext | MigrationWriteContext

export const BATCH_COLUMNS = `
  b.id, b.legal_entity_id, b.as_of_date::text AS as_of_date, b.label_ar, b.status,
  b.opened_by, b.opened_at, b.closed_by, b.closed_at, b.customer_control_sheet_key,
  b.control_source, b.notes`

/** The batch read with the opener/closer NAMED — a ULID is never printed on screen (W3-11). */
export const BATCH_COLUMNS_WITH_NAMES = `${BATCH_COLUMNS},
  (SELECT ua.display_name FROM user_account ua WHERE ua.id = b.opened_by) AS opened_by_display_name,
  (SELECT ua.display_name FROM user_account ua WHERE ua.id = b.closed_by) AS closed_by_display_name`

/** The plan read with the enterer/verifier named, for the query's own table alias (W3-11). */
export function planNameColumns(alias: string): string {
  return `(SELECT ua.display_name FROM user_account ua WHERE ua.id = ${alias}.entered_by) AS entered_by_display_name,
  (SELECT ua.display_name FROM user_account ua WHERE ua.id = ${alias}.verified_by) AS verified_by_display_name`
}

export const PLAN_COLUMNS = `
  p.id, p.batch_id, p.legal_entity_id, p.person_id, p.employment_contract_id, p.kind, p.status,
  p.amount::text AS amount, p.days::text AS days, p.leave_type_id,
  p.contract_year_anchor::text AS contract_year_anchor, p.expires_on::text AS expires_on,
  p.voucher_no, p.voucher_date::text AS voucher_date, p.disbursed_channel,
  p.installments_total, p.installments_posted, p.hold_reason_code_id,
  p.held_since::text AS held_since, p.ss_enrolled, p.ss_number,
  p.ss_enrolled_from::text AS ss_enrolled_from, p.hire_date::text AS hire_date,
  p.transfer_from_ref, p.transfer_to_ref, p.transfer_kind, p.transfer_seconds,
  p.review_kind, p.review_subject_ref, p.source_ref, p.note, p.entered_by, p.entered_at,
  p.verified_by, p.verified_at, p.posted_at, p.posted_ref, p.void_reason_code_id,
  p.voided_by, p.voided_at, p.superseded_by_plan_id`

export const CONTROL_COLUMNS = `
  c.id, c.batch_id, c.legal_entity_id, c.key, c.label_ar, c.unit,
  c.control_value::text AS control_value, c.supplied_by, c.supplied_at,
  c.source_document_key, c.system_value::text AS system_value, c.live_value::text AS live_value,
  c.difference::text AS difference, c.computed_at, c.status, c.explained_by,
  c.explanation_reason_code_id, c.explanation_note, c.explained_at`

export function migrationScope(
  context: MigrationContext,
): ScopeContext {
  if ('principal' in context) return context
  if (context.scopeContext) return context.scopeContext
  throw forbiddenError('the migration write requires the caller ScopeContext')
}

export function requireEntityWideScope(
  context: MigrationContext,
  legalEntityId: string,
  resource = 'opening-balance action',
): ScopeContext {
  const scope = migrationScope(context)
  if (!hasEntityWideScope(scope, legalEntityId)) {
    throw forbiddenError(`this ${resource} requires a legal-entity-wide data scope`)
  }
  return scope
}

export function hasEntityWideScope(context: MigrationContext, legalEntityId: string): boolean {
  const scope = migrationScope(context)
  return scope.principal.legalEntityId === legalEntityId &&
    scope.scopes.some((entry) => entry.kind === 'legal_entity' && entry.ref === legalEntityId)
}

export async function entityForWrite(ctx: MigrationWriteContext, tx: Pick<Tx, 'query'>): Promise<string> {
  if (ctx.legalEntityId) return ctx.legalEntityId
  const { rows } = await tx.query<{ id: string }>('SELECT default_legal_entity_id() AS id')
  const id = rows[0]?.id
  if (!id) throw new Error('the caller has no legal entity')
  return id
}

export function scopedEntityQuery(
  text: string,
  values: unknown[],
  context: MigrationContext,
  legalEntityId: string,
  column: string,
  _asOf?: string,
) {
  const scope = migrationScope(context)
  if (scope.principal.legalEntityId !== legalEntityId) {
    throw forbiddenError('the migration query entity differs from the caller entity')
  }
  return scoped({ text, values }, scope, { legal_entity: column })
}

export function validationError(message: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات الترحيل غير صالحة',
    messageEn: message,
    details,
  })
}

export function forbiddenError(message: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PermissionDenied,
    status: 403,
    messageAr: 'ليست لديك صلاحية لهذا الإجراء',
    messageEn: message,
    details: {},
  })
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

export function instant(value: Date | string | null | undefined): string | null {
  if (value == null) return null
  return (value instanceof Date ? value : new Date(value)).toISOString()
}
