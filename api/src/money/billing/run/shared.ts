import { createHash } from 'node:crypto'
import { billingLineRowSchema, type BillingLineRow, type ResolutionTraceStep } from '@tajwal/contracts'
import { decodeTime, ulid } from 'ulid'
import type { Tx } from '../../../platform/db/tx.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { createTraceStore } from '../../../kernel/rules/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'

export type BillingWriteContext = WriteContext & {
  legalEntityId?: string
  permissions?: readonly string[]
}

export const BILLING_LINE_COLUMNS = `
  bl.id, bl.legal_entity_id, bl.source_kind, bl.attendance_record_id,
  bl.billing_classification_id, bl.person_id, bl.employment_contract_id,
  bl.entry_date::text AS entry_date, trim(bl.period_of_work) AS period_of_work,
  bl.work_package_id, bl.commercial_contract_id, bl.department_id, bl.billing_title_id,
  bl.grade_id, bl.hour_class, bl.classification_source, bl.quantity_seconds,
  bl.quantity::text AS quantity, bl.uom, bl.unit_rate::text AS unit_rate,
  bl.rate_source, bl.price_list_item_id, bl.non_labor_usage_id,
  bl.exact_amount::text AS exact_amount, bl.amount::text AS amount, bl.billable,
  bl.cost_charged_to_department_id, bl.billing_title_override_reason, bl.hold_reason,
  bl.invoice_id, bl.adjusts_billing_line_id, bl.credit_note_id, bl.status,
  bl.trace_id, bl.run_id, bl.created_at`

export function entityFromScope(ctx: ScopeContext): string {
  return ctx.principal.legalEntityId
}

export async function entityFromWrite(tx: Tx, ctx: BillingWriteContext): Promise<string> {
  const { rows } = await tx.query<{ legal_entity_id: string }>(
    'SELECT COALESCE($1::text, default_legal_entity_id()) AS legal_entity_id',
    [ctx.legalEntityId ?? null],
  )
  const entity = rows[0]?.legal_entity_id
  if (!entity) throw new Error('billing run could not resolve legal_entity_id')
  return entity
}

export function instant(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

export function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

export function integer(value: unknown): number {
  return typeof value === 'number' ? value : Number(value)
}

export function nullableInteger(value: unknown): number | null {
  return value === null || value === undefined ? null : integer(value)
}

export function mapBillingLine(row: Record<string, unknown>): BillingLineRow {
  return billingLineRowSchema.parse({
    id: String(row.id),
    legal_entity_id: String(row.legal_entity_id),
    source_kind: String(row.source_kind),
    attendance_record_id: nullableString(row.attendance_record_id),
    billing_classification_id: nullableString(row.billing_classification_id),
    person_id: nullableString(row.person_id),
    employment_contract_id: nullableString(row.employment_contract_id),
    entry_date: nullableString(row.entry_date),
    period_of_work: String(row.period_of_work).trim(),
    work_package_id: nullableString(row.work_package_id),
    commercial_contract_id: String(row.commercial_contract_id),
    department_id: nullableString(row.department_id),
    billing_title_id: nullableString(row.billing_title_id),
    grade_id: nullableString(row.grade_id),
    hour_class: String(row.hour_class),
    classification_source: String(row.classification_source),
    quantity_seconds: nullableInteger(row.quantity_seconds),
    quantity: nullableString(row.quantity),
    uom: String(row.uom),
    unit_rate: nullableString(row.unit_rate),
    rate_source: nullableString(row.rate_source),
    price_list_item_id: nullableString(row.price_list_item_id),
    non_labor_usage_id: nullableString(row.non_labor_usage_id),
    exact_amount: nullableString(row.exact_amount),
    amount: nullableString(row.amount),
    billable: Boolean(row.billable),
    cost_charged_to_department_id: nullableString(row.cost_charged_to_department_id),
    billing_title_override_reason: nullableString(row.billing_title_override_reason),
    hold_reason: nullableString(row.hold_reason),
    invoice_id: nullableString(row.invoice_id),
    adjusts_billing_line_id: nullableString(row.adjusts_billing_line_id),
    credit_note_id: nullableString(row.credit_note_id),
    status: String(row.status),
    trace_id: nullableString(row.trace_id),
    run_id: nullableString(row.run_id),
    created_at: instant(row.created_at),
  })
}

export async function insertTrace(
  tx: Tx,
  traceId: string,
  subject: Record<string, unknown>,
  producedValue: unknown,
  steps: readonly ResolutionTraceStep[],
  ruleSetId: string,
  ruleSetVersion: number,
): Promise<void> {
  // The kernel trace store is the single versioned writer.  It deliberately does
  // not stamp legal_entity_id; billing tenancy is enforced by the billing-line
  // join, while GET /traces/:id remains the shared kernel route (delta B1).
  void tx
  await createTraceStore().insertMany([{
    id: traceId,
    computedAt: new Date(decodeTime(traceId)).toISOString(),
    subject,
    producedValue,
    steps: [...steps],
    ruleSetId,
    ruleSetVersion,
  }])
}

/** Canonical JSON for W2-2: object keys are stable; semantic arrays keep their rule order. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonical(item))
  }
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(object)
        .toSorted()
        .map((key) => [key, canonical(object[key])]),
    )
  }
  return value
}

export function snapshotHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}

export function newId(): string {
  return ulid()
}

/** A real resolution_trace ULID; its time prefix selects the monthly partition. */
export function newTraceId(): string {
  return ulid()
}

export function periodStart(period: string): string {
  return `${period}-01`
}

export function periodEndExpression(parameter: number): string {
  return `$${parameter}::date + INTERVAL '1 month'`
}
