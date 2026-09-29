import {
  Dec,
  DomainError,
  DOMAIN_ERROR_CODES,
  Money,
  billingCorrectionRowSchema,
  creditNoteLineRowSchema,
  creditNoteRowSchema,
  type BillingCorrectionResponse,
  type BillingCorrectionRow,
  type CreditNoteLineRow,
  type CreditNoteResponse,
  type CreditNoteRow,
  type DecimalValue,
} from '@tajwal/contracts'
import { createOverrideService } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { grandTotal, taxAmount } from '../amounts.js'

export type CorrectionWriteContext = WriteContext & {
  legalEntityId?: string
  permissions?: readonly string[]
  scopeContext?: ScopeContext
}

export type CorrectionPolicy = 'credit_note' | 'next_period_adjustment' | 'client_choice'

export type CreditNoteDbRow = {
  id: string
  legal_entity_id: string
  invoice_id: string
  number: string | null
  status: 'draft' | 'pending_second_approval' | 'approved' | 'issued' | 'void'
  purpose: 'correction' | 'supersede'
  reason_code_id: string
  note: string | null
  prepared_by: string
  prepared_at: Date
  approved_by: string | null
  approved_at: Date | null
  issued_at: Date | null
  issued_by: string | null
  total: string
  tax: string
  currency: string
  grand_total: string
}

export type CreditNoteLineDbRow = {
  id: string
  legal_entity_id: string
  credit_note_id: string
  billing_line_id: string
  billing_title_id: string | null
  hour_class: string | null
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string | null
  amount: string | null
  period_of_work: string | null
  voided_at: Date | null
}

export type CorrectionDbRow = {
  id: string
  legal_entity_id: string
  commercial_contract_id: string
  work_package_id: string | null
  period_of_work: string
  original_billing_line_id: string
  adjusting_billing_line_id: string | null
  basis_ref: string
  cause: BillingCorrectionRow['cause']
  source_ref: Record<string, unknown>
  policy_applied: CorrectionPolicy
  target_credit_note_id: string | null
  target_invoice_id: string | null
  status: BillingCorrectionRow['status']
  decided_by: string | null
  decided_at: Date | null
  exception_ledger_entry_id: string
}

export function legalEntityOf(ctx: CorrectionWriteContext): string | undefined {
  return ctx.legalEntityId
}

function hasScope(ctx: ScopeContext, kind: string): boolean {
  return ctx.scopes.some((scope) => scope.kind === kind)
}

export function resourceNotFound(resource: string, id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: `${resource} ${id} غير موجود`,
    messageEn: `${resource} ${id} does not exist`,
    details: { resource, id, reason: 'not_found' },
  })
}

export function conflict(messageEn: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن تنفيذ انتقال التصحيح الحالي',
    messageEn,
    details,
  })
}

export function validation(messageEn: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'بيانات التصحيح غير صالحة',
    messageEn,
    details,
  })
}

export async function resolveCallerLegalEntity(
  tx: Pick<Tx, 'query'>,
  ctx: CorrectionWriteContext,
): Promise<string> {
  if (ctx.legalEntityId !== undefined && ctx.legalEntityId.length > 0) return ctx.legalEntityId
  const { rows } = await tx.query<{ legal_entity_id: string }>(
    `SELECT legal_entity_id
       FROM user_account
      WHERE id = $1 AND status = 'active'
      LIMIT 1`,
    [ctx.actorId],
  )
  const entity = rows[0]?.legal_entity_id
  if (!entity) {
    throw validation('the correction actor must belong to an active legal entity', {
      actor_id: ctx.actorId,
    })
  }
  return entity
}

export async function assertCorrectionInScope(
  tx: Pick<Tx, 'query'>,
  correctionId: string,
  ctx: CorrectionWriteContext,
): Promise<void> {
  if (ctx.scopeContext === undefined) return
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: 'bc.legal_entity_id' }
  if (hasScope(ctx.scopeContext, 'client')) columns.client = 'cc.client_id'
  if (hasScope(ctx.scopeContext, 'work_package')) columns.work_package = 'bc.work_package_id'
  const query = scoped(
    {
      text:
        'SELECT bc.id FROM billing_correction bc ' +
        'JOIN commercial_contract cc ON cc.id = bc.commercial_contract_id ' +
        'WHERE bc.id = $1',
      values: [correctionId],
    },
    ctx.scopeContext,
    columns,
  )
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw resourceNotFound('billing correction', correctionId)
}

export async function assertInvoiceInScope(
  tx: Pick<Tx, 'query'>,
  invoiceId: string,
  ctx: CorrectionWriteContext,
): Promise<void> {
  if (ctx.scopeContext === undefined) return
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: 'i.legal_entity_id' }
  if (hasScope(ctx.scopeContext, 'client')) columns.client = 'i.client_id'
  if (hasScope(ctx.scopeContext, 'work_package')) columns.work_package = 'i.work_package_id'
  const query = scoped(
    {
      text: 'SELECT i.id FROM invoice i WHERE i.id = $1',
      values: [invoiceId],
    },
    ctx.scopeContext,
    columns,
  )
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw resourceNotFound('invoice', invoiceId)
}

export async function assertCreditNoteInScope(
  tx: Pick<Tx, 'query'>,
  creditNoteId: string,
  ctx: CorrectionWriteContext,
): Promise<void> {
  if (ctx.scopeContext === undefined) return
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: 'cn.legal_entity_id' }
  if (hasScope(ctx.scopeContext, 'client')) columns.client = 'i.client_id'
  if (hasScope(ctx.scopeContext, 'work_package')) columns.work_package = 'i.work_package_id'
  const query = scoped(
    {
      text:
        'SELECT cn.id FROM credit_note cn ' +
        'JOIN invoice i ON i.id = cn.invoice_id ' +
        'WHERE cn.id = $1',
      values: [creditNoteId],
    },
    ctx.scopeContext,
    columns,
  )
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (!rows[0]) throw resourceNotFound('credit note', creditNoteId)
}

export function money4(value: string | DecimalValue): string {
  const raw = typeof value === 'string' ? value : value.toString()
  return Money.of(raw, 4).toString()
}

export function moneySum(values: readonly string[]): string {
  let total = new Dec(0)
  for (const value of values) total = total.add(new Dec(value))
  return money4(total)
}

export function negative(value: string): string {
  return new Dec(value).neg().toString()
}

export function integerSeconds(value: string | number | DecimalValue): number {
  const text = new Dec(String(value)).toString()
  if (!/^-?\d+$/.test(text)) throw new RangeError(`expected integer seconds, received ${text}`)
  return Number(BigInt(text))
}

export function instant(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export function mapCreditNoteRow(row: CreditNoteDbRow): CreditNoteRow {
  return creditNoteRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    invoice_id: row.invoice_id,
    number: row.number,
    status: row.status,
    purpose: row.purpose,
    reason_code_id: row.reason_code_id,
    note: row.note,
    prepared_by: row.prepared_by,
    prepared_at: instant(row.prepared_at),
    approved_by: row.approved_by,
    approved_at: instant(row.approved_at),
    issued_at: instant(row.issued_at),
    issued_by: row.issued_by,
    total: row.total,
    tax: row.tax,
    currency: row.currency,
    grand_total: row.grand_total,
  })
}

export function mapCreditNoteLineRow(row: CreditNoteLineDbRow): CreditNoteLineRow {
  return creditNoteLineRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    credit_note_id: row.credit_note_id,
    billing_line_id: row.billing_line_id,
    billing_title_id: row.billing_title_id,
    hour_class: row.hour_class,
    quantity_seconds: row.quantity_seconds,
    quantity: row.quantity,
    uom: row.uom,
    unit_rate: row.unit_rate,
    amount: row.amount,
    period_of_work: row.period_of_work,
    voided_at: instant(row.voided_at),
  })
}

export function mapCorrectionRow(row: CorrectionDbRow): BillingCorrectionRow {
  return billingCorrectionRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    commercial_contract_id: row.commercial_contract_id,
    work_package_id: row.work_package_id,
    period_of_work: row.period_of_work,
    original_billing_line_id: row.original_billing_line_id,
    adjusting_billing_line_id: row.adjusting_billing_line_id,
    basis_ref: row.basis_ref,
    cause: row.cause,
    source_ref: row.source_ref,
    policy_applied: row.policy_applied,
    target_credit_note_id: row.target_credit_note_id,
    target_invoice_id: row.target_invoice_id,
    status: row.status,
    decided_by: row.decided_by,
    decided_at: instant(row.decided_at),
    exception_ledger_entry_id: row.exception_ledger_entry_id,
  })
}

export function correctionResponse(row: CorrectionDbRow): BillingCorrectionResponse {
  return { correction: mapCorrectionRow(row) }
}

export function creditNoteResponse(
  note: CreditNoteDbRow,
  lines: readonly CreditNoteLineDbRow[],
): CreditNoteResponse {
  return {
    credit_note: mapCreditNoteRow(note),
    lines: lines.map(mapCreditNoteLineRow),
  }
}

/** Migration rows are truncated by the isolated test harness; keep the vocabulary available. */
export async function ensureCorrectionReason(tx: Tx, legalEntityId: string): Promise<string> {
  const existing = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'billing' AND code = 'CORRECTION_DETECTED'
      LIMIT 1`,
    [legalEntityId],
  )
  if (existing.rows[0]) return existing.rows[0].id

  await tx.query(
    `INSERT INTO reason_code
       (id, legal_entity_id, domain, code, name_ar, name_en, requires_note, requires_approval)
     VALUES (CASE WHEN $1 = default_legal_entity_id()
                  THEN md5('tajwal-seed:reason_code:billing:CORRECTION_DETECTED')
                  ELSE md5('tajwal-seed:reason_code:billing:CORRECTION_DETECTED:' || $1)
             END, $1, 'billing',
             'CORRECTION_DETECTED', 'اكتشاف تصحيح بعد الإصدار',
             'correction detected after issuance', false, false)
     ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
    [legalEntityId],
  )
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE legal_entity_id = $1 AND domain = 'billing' AND code = 'CORRECTION_DETECTED'
      LIMIT 1`,
    [legalEntityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`billing reason CORRECTION_DETECTED is unavailable for ${legalEntityId}`)
  return row.id
}

export async function createAppliedLedgerEntry(args: {
  tx: Tx
  ctx: CorrectionWriteContext
  legalEntityId: string
  correctionId: string
  attendanceRecordId: string
  current: Record<string, unknown>
  billed: Record<string, unknown>
  moneyEffect: string | null
  reasonCodeId: string
}): Promise<string> {
  const actor = await args.tx.query<{ id: string }>(
    `SELECT id FROM user_account WHERE id = $1 AND legal_entity_id = $2 AND status = 'active'`,
    [args.ctx.actorId, args.legalEntityId],
  )
  if (!actor.rows[0]) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'منشئ التصحيح ليس حساب مستخدم نشطاً',
      messageEn: 'the correction actor must be an active user account in the legal entity',
      details: { actor_id: args.ctx.actorId, legal_entity_id: args.legalEntityId },
    })
  }

  const overrideService = createOverrideService()
  const override = await overrideService.propose({
    subjectRef: {
      attendance_record_id: args.attendanceRecordId,
      billing_correction_id: args.correctionId,
    },
    computedValue: args.current,
    appliedValue: args.billed,
    moneyEffect: args.moneyEffect,
    reasonCodeId: args.reasonCodeId,
    note: args.ctx.reason ?? 'billing correction detected',
    proposedBy: args.ctx.actorId,
  })
  const moved = await args.tx.query(
    `UPDATE "override"
        SET legal_entity_id = $2
      WHERE id = $1 AND legal_entity_id = default_legal_entity_id()`,
    [override.id, args.legalEntityId],
  )
  if (moved.rowCount !== 1) {
    throw new Error(`override ${override.id} was not created in the caller legal entity`)
  }
  await overrideService.approve(
    override.id,
    args.ctx.actorId,
    args.ctx.reason ?? 'billing correction detected',
  )
  await overrideService.apply(override.id, args.ctx.actorId)
  const { rows } = await args.tx.query<{ id: string }>(
    `SELECT id FROM exception_ledger_entry
      WHERE override_id = $1 AND kind = 'applied'
        AND legal_entity_id = $2
      ORDER BY at DESC, id DESC LIMIT 1`,
    [override.id, args.legalEntityId],
  )
  const entry = rows[0]
  if (!entry) throw new Error(`override ${override.id} did not create an exception ledger entry`)
  return entry.id
}

export async function loadCreditNoteRow(
  tx: Pick<Tx, 'query'>,
  id: string,
  legalEntityId?: string,
  forUpdate = false,
): Promise<CreditNoteDbRow> {
  const values: unknown[] = [id]
  const entity = legalEntityId === undefined ? '' : ' AND cn.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const lock = forUpdate ? ' FOR UPDATE' : ''
  const { rows } = await tx.query<CreditNoteDbRow>(
    `SELECT cn.* FROM credit_note cn WHERE cn.id = $1${entity}${lock}`,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('credit note', id)
  return row
}

export async function loadCreditNoteLines(
  tx: Pick<Tx, 'query'>,
  id: string,
  legalEntityId?: string,
  forUpdate = false,
): Promise<CreditNoteLineDbRow[]> {
  const values: unknown[] = [id]
  const entity = legalEntityId === undefined ? '' : ' AND cnl.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const lock = forUpdate ? ' FOR UPDATE' : ''
  const { rows } = await tx.query<CreditNoteLineDbRow>(
    `SELECT cnl.* FROM credit_note_line cnl
      WHERE cnl.credit_note_id = $1${entity}
      ORDER BY cnl.id${lock}`,
    values,
  )
  return rows
}

export async function updateCreditNoteTotals(
  tx: Pick<Tx, 'query'>,
  creditNoteId: string,
  legalEntityId: string,
  taxRate: string,
): Promise<void> {
  const { rows } = await tx.query<{ total: string }>(
    `SELECT COALESCE(sum(amount), 0)::text AS total
       FROM credit_note_line
      WHERE credit_note_id = $1 AND legal_entity_id = $2 AND voided_at IS NULL`,
    [creditNoteId, legalEntityId],
  )
  const total = money4(rows[0]?.total ?? '0')
  const tax = taxAmount(total, taxRate)
  const grand = grandTotal(total, tax)
  await tx.query(
    'UPDATE credit_note SET total = $2, tax = $3, grand_total = $4 WHERE id = $1 AND legal_entity_id = $5',
    [creditNoteId, total, tax, grand, legalEntityId],
  )
}

export async function voidCorrectionOverride(
  tx: Tx,
  correctionId: string,
  legalEntityId: string,
  actorId: string,
): Promise<void> {
  const { rows } = await tx.query<{ override_id: string; reason_code_id: string }>(
    `SELECT o.id AS override_id, o.reason_code_id
       FROM billing_correction bc
       JOIN exception_ledger_entry e ON e.id = bc.exception_ledger_entry_id
       JOIN "override" o ON o.id = e.override_id
      WHERE bc.id = $1 AND bc.legal_entity_id = $2
        AND e.legal_entity_id = $2 AND o.legal_entity_id = $2
        AND o.status = 'applied'
      LIMIT 1`,
    [correctionId, legalEntityId],
  )
  const row = rows[0]
  if (!row) return
  await createOverrideService().void(row.override_id, actorId, row.reason_code_id)
}

export async function withAmbientTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return inTransaction(fn)
}
