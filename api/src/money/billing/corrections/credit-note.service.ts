import {
  Dec,
  SecondApproverRequired,
  type CreditNoteCreateRequest,
  type CreditNoteResponse,
  type CreditNoteTransitionRequest,
  type CreditNotesListQuery,
  type CreditNotesListResponse,
} from '@tajwal/contracts'
import { scoped, type ScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { lineAmount } from '../amounts.js'
import type { CreditNoteService } from '../index.js'
import {
  conflict,
  creditNoteResponse,
  assertCreditNoteInScope,
  assertInvoiceInScope,
  integerSeconds,
  loadCreditNoteLines,
  loadCreditNoteRow,
  money4,
  negative,
  resourceNotFound,
  resolveCallerLegalEntity,
  updateCreditNoteTotals,
  validation,
  voidCorrectionOverride,
  type CreditNoteDbRow,
  type CorrectionWriteContext,
} from './support.js'
import { createAppliedLedgerEntry } from './support.js'
import { assertAttendanceApprovalsComplete } from '../invoices/attendance-approval-hooks.js'
import type { AttendanceDayApproval } from '../../../kernel/approval/index.js'
import { nextDocumentNumber } from '../invoices/service.js'
import { ulid } from 'ulid'

type CreditInvoiceRow = {
  id: string
  legal_entity_id: string
  status: 'draft' | 'issued' | 'credited' | 'superseded' | 'cancelled'
  commercial_contract_id: string
  work_package_id: string | null
  tax_rate: string
  currency: string
}

type OriginalBillingLine = {
  id: string
  legal_entity_id: string
  attendance_record_id: string | null
  billing_classification_id: string | null
  person_id: string | null
  employment_contract_id: string | null
  entry_date: string | null
  period_of_work: string
  work_package_id: string | null
  commercial_contract_id: string
  department_id: string | null
  billing_title_id: string | null
  grade_id: string | null
  hour_class: string
  classification_source: string
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string | null
  rate_source: string | null
  price_list_item_id: string | null
  exact_amount: string | null
  amount: string | null
  trace_id: string | null
  run_id: string | null
}

async function assertCreditNoteSourceApprovals(
  tx: Tx,
  creditNoteId: string,
  legalEntityId: string,
): Promise<void> {
  const { rows } = await tx.query<{ attendance_record_id: string }>(
    `SELECT DISTINCT bl.attendance_record_id
       FROM credit_note_line cnl
       JOIN billing_line bl ON bl.id = cnl.billing_line_id
      WHERE cnl.credit_note_id = $1
        AND cnl.legal_entity_id = $2
        AND cnl.voided_at IS NULL
        AND bl.attendance_record_id IS NOT NULL
      ORDER BY bl.attendance_record_id`,
    [creditNoteId, legalEntityId],
  )
  await assertAttendanceApprovalsComplete({
    tx,
    legalEntityId,
    attendanceRecordIds: rows.map((row) => row.attendance_record_id),
  })
}

function hasScope(ctx: ScopeContext, kind: string): boolean {
  return ctx.scopes.some((scope) => scope.kind === kind)
}

function creditNoteScopeColumns(
  ctx: ScopeContext,
  alias = 'cn',
): Partial<Record<ScopeKind, string>> {
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: `${alias}.legal_entity_id` }
  if (hasScope(ctx, 'client')) columns.client = 'i.client_id'
  if (hasScope(ctx, 'work_package')) columns.work_package = 'i.work_package_id'
  return columns
}

function creditNoteFilters(query: CreditNotesListQuery, values: unknown[]): string[] {
  const clauses: string[] = []
  if (query.invoice !== undefined) {
    values.push(query.invoice)
    clauses.push('cn.invoice_id = $' + values.length)
  }
  if (query.status !== undefined) {
    values.push(query.status)
    clauses.push('cn.status = $' + values.length)
  }
  return clauses
}

function statusTotals(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([key, count]) => [key, Number(count)]),
  )
}

async function loadInvoiceForCredit(
  tx: Pick<Tx, 'query'>,
  invoiceId: string,
  legalEntityId?: string,
  forUpdate = false,
): Promise<CreditInvoiceRow> {
  const values: unknown[] = [invoiceId]
  const entity = legalEntityId === undefined ? '' : ' AND i.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const lock = forUpdate ? ' FOR UPDATE' : ''
  const { rows } = await tx.query<CreditInvoiceRow>(
    `SELECT i.id, i.legal_entity_id, i.status, i.commercial_contract_id,
            i.work_package_id, i.tax_rate, i.currency
       FROM invoice i WHERE i.id = $1${entity}${lock}`,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('invoice', invoiceId)
  return row
}

async function loadOriginalLine(
  tx: Pick<Tx, 'query'>,
  invoiceId: string,
  lineId: string,
  legalEntityId: string,
): Promise<OriginalBillingLine> {
  const { rows } = await tx.query<OriginalBillingLine>(
    `SELECT bl.id, bl.legal_entity_id, bl.attendance_record_id, bl.billing_classification_id,
            bl.person_id, bl.employment_contract_id, bl.entry_date::text AS entry_date,
            bl.period_of_work::text AS period_of_work, bl.work_package_id,
            bl.commercial_contract_id, bl.department_id, bl.billing_title_id, bl.grade_id,
            bl.hour_class, bl.classification_source, bl.quantity_seconds, bl.quantity,
            bl.uom, bl.unit_rate, bl.rate_source, bl.price_list_item_id,
            bl.exact_amount, bl.amount, bl.trace_id, bl.run_id
       FROM billing_line bl
      WHERE bl.id = $1 AND bl.invoice_id = $2 AND bl.legal_entity_id = $3
        AND bl.status = 'invoiced' AND bl.adjusts_billing_line_id IS NULL
      FOR UPDATE`,
    [lineId, invoiceId, legalEntityId],
  )
  const row = rows[0]
  if (!row) throw conflict('the selected billing line is not an invoiced original of this invoice', {
    invoice_id: invoiceId,
    billing_line_id: lineId,
  })
  return row
}

async function assertReasonCode(
  tx: Pick<Tx, 'query'>,
  reasonCodeId: string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    "SELECT id FROM reason_code WHERE id = $1 AND domain = 'billing'",
    [reasonCodeId],
  )
  if (!rows[0]) throw conflict('the credit-note reason code is not a billing reason code', {
    reason_code_id: reasonCodeId,
  })
}

function manualQuantity(
  original: OriginalBillingLine,
  requested: string | undefined,
  requestedUnitRate: string | undefined,
): { quantitySeconds: number | null; quantity: string | null; unitRate: string; exact: string; amount: string } {
  const unitRate = requestedUnitRate ?? original.unit_rate
  if (unitRate === null) throw conflict('a no-rate billing line cannot be used for a credit note', {
    billing_line_id: original.id,
  })
  if (requested === undefined) {
    const quantitySeconds = original.quantity_seconds === null
      ? null
      : integerSeconds(new Dec(String(original.quantity_seconds)).neg())
    const quantity = original.quantity === null ? null : negative(original.quantity)
    const money = original.uom === 'hour'
      ? lineAmount({ quantitySeconds, unitRate })
      : lineAmount({ quantity: quantity ?? '0', unitRate })
    return { quantitySeconds, quantity, unitRate, exact: money.exactAmount, amount: money.amount }
  }
  const signed = new Dec(requested).isNegative() ? new Dec(requested) : new Dec(requested).neg()
  if (original.uom === 'hour') {
    let seconds: number
    try {
      seconds = integerSeconds(signed.mul(3600))
    } catch (error) {
      if (error instanceof RangeError) {
        throw validation('manual hour quantities must resolve to whole seconds', {
          billing_line_id: original.id,
          quantity: requested,
        })
      }
      throw error
    }
    const money = lineAmount({ quantitySeconds: seconds, unitRate })
    return { quantitySeconds: seconds, quantity: null, unitRate, exact: money.exactAmount, amount: money.amount }
  }
  const money = lineAmount({ quantity: signed.toString(), unitRate })
  return { quantitySeconds: null, quantity: signed.toString(), unitRate, exact: money.exactAmount, amount: money.amount }
}

async function insertManualAdjustment(
  tx: Tx,
  original: OriginalBillingLine,
  values: {
    id: string
    creditNoteId: string
    correctionId: string
    quantitySeconds: number | null
    quantity: string | null
    unitRate: string
    exact: string
    amount: string
    approvalBasis?: Pick<AttendanceDayApproval, 'approval_instance_id' | 'approved_fingerprint'>
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO billing_line
       (id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id,
        person_id, employment_contract_id, entry_date, period_of_work, work_package_id,
        commercial_contract_id, department_id, billing_title_id, grade_id, hour_class,
        classification_source, quantity_seconds, quantity, uom, unit_rate, rate_source,
        price_list_item_id, exact_amount, amount, billable, hold_reason, invoice_id,
        adjusts_billing_line_id, credit_note_id, status, trace_id, run_id, billing_correction_id,
        approval_instance_id, approved_fingerprint)
     VALUES ($1, $2, 'adjustment', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, true, NULL, NULL,
             $24, $25, 'draft', $26, $27, $28, $29, $30)`,
    [
      values.id,
      original.legal_entity_id,
      original.attendance_record_id,
      original.billing_classification_id,
      original.person_id,
      original.employment_contract_id,
      original.entry_date,
      original.period_of_work,
      original.work_package_id,
      original.commercial_contract_id,
      original.department_id,
      original.billing_title_id,
      original.grade_id,
      original.hour_class,
      original.classification_source,
      values.quantitySeconds,
      values.quantity,
      original.uom,
      values.unitRate,
      original.rate_source,
      original.price_list_item_id,
      values.exact,
      values.amount,
      original.id,
      values.creditNoteId,
      original.trace_id,
      original.run_id,
      values.correctionId,
      values.approvalBasis?.approval_instance_id ?? null,
      values.approvalBasis?.approved_fingerprint ?? null,
    ],
  )
}

async function insertCreditLine(
  tx: Tx,
  original: OriginalBillingLine,
  creditNoteId: string,
  billingLineId: string,
  values: { quantitySeconds: number | null; quantity: string | null; unitRate: string; amount: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO credit_note_line
       (id, legal_entity_id, credit_note_id, billing_line_id, billing_title_id, hour_class,
        quantity_seconds, quantity, uom, unit_rate, amount, period_of_work)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      ulid(),
      original.legal_entity_id,
      creditNoteId,
      billingLineId,
      original.billing_title_id,
      original.hour_class,
      values.quantitySeconds,
      values.quantity,
      original.uom,
      values.unitRate,
      values.amount,
      original.period_of_work,
    ],
  )
}

function correctionLedgerValues(original: OriginalBillingLine, amount: string) {
  return {
    current: {
      billing_line_id: original.id,
      quantity_seconds: original.quantity_seconds,
      unit_rate: original.unit_rate,
      billable: original.amount !== null,
    },
    billed: {
      billing_line_id: original.id,
      quantity_seconds: original.quantity_seconds,
      unit_rate: original.unit_rate,
      billable: true,
    },
    amount,
  }
}

export class PgCreditNoteService implements CreditNoteService {
  async create(
    invoiceId: string,
    input: CreditNoteCreateRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse> {
    return inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const scopedCtx: CorrectionWriteContext = { ...writeCtx, legalEntityId }
      const invoice = await loadInvoiceForCredit(tx, invoiceId, legalEntityId, true)
      await assertInvoiceInScope(tx, invoiceId, scopedCtx)
      if (invoice.status !== 'issued') {
        throw conflict('manual correction credit notes require an issued invoice', {
          invoice_id: invoiceId,
          status: invoice.status,
        })
      }
      await assertReasonCode(tx, input.reason_code_id)
      const noteId = ulid()
      await tx.query(
        `INSERT INTO credit_note
           (id, legal_entity_id, invoice_id, status, purpose, reason_code_id, note, prepared_by,
            total, tax, currency, grand_total)
         VALUES ($1, $2, $3, 'draft', 'correction', $4, $5, $6, 0, 0, $7, 0)`,
        [noteId, invoice.legal_entity_id, invoiceId, input.reason_code_id, input.note ?? null, ctx.actorId, invoice.currency],
      )

      for (const requestLine of input.lines) {
        const sourceId = requestLine.adjusting_billing_line_id ?? requestLine.billing_line_id
        if (sourceId === undefined) {
          throw conflict('each credit-note line must identify a billing line', { invoice_id: invoiceId })
        }
        const original = await loadOriginalLine(tx, invoiceId, sourceId, invoice.legal_entity_id)
        let approvalBasis: Pick<AttendanceDayApproval, 'approval_instance_id' | 'approved_fingerprint'> | undefined
        if (original.attendance_record_id) {
          const approvalRows = await assertAttendanceApprovalsComplete({
            tx,
            legalEntityId: invoice.legal_entity_id,
            attendanceRecordIds: [original.attendance_record_id],
          })
          const approval = approvalRows[0]
          if (!approval?.approval_instance_id || !approval.approved_fingerprint) {
            throw new Error(`approved attendance record ${original.attendance_record_id} has no approval basis`)
          }
          approvalBasis = {
            approval_instance_id: approval.approval_instance_id,
            approved_fingerprint: approval.approved_fingerprint,
          }
        }
        const values = manualQuantity(original, requestLine.quantity, requestLine.unit_rate)
        const correctionId = ulid()
        const basisRef = `manual:${noteId}:${original.id}:${correctionId}`
        const ledger = correctionLedgerValues(original, values.amount)
        const ledgerId = await createAppliedLedgerEntry({
          tx,
          ctx: scopedCtx,
          legalEntityId: invoice.legal_entity_id,
          correctionId,
          attendanceRecordId: original.attendance_record_id ?? original.id,
          current: ledger.current,
          billed: ledger.billed,
          moneyEffect: ledger.amount,
          reasonCodeId: input.reason_code_id,
        })
        await tx.query(
          `INSERT INTO billing_correction
           (id, legal_entity_id, commercial_contract_id, work_package_id, period_of_work,
              original_billing_line_id, basis_ref, cause, source_ref, policy_applied,
              target_credit_note_id, status, decided_by, decided_at, exception_ledger_entry_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual', $8::jsonb, 'credit_note',
                   $9, 'detected', NULL, NULL, $10)`,
          [
            correctionId,
            invoice.legal_entity_id,
            invoice.commercial_contract_id,
            invoice.work_package_id,
            original.period_of_work,
            original.id,
            basisRef,
            JSON.stringify({ invoice_id: invoiceId, credit_note_id: noteId, billing_line_id: original.id }),
            noteId,
            ledgerId,
          ],
        )
        const lineId = ulid()
        await insertManualAdjustment(tx, original, {
          id: lineId,
          creditNoteId: noteId,
          correctionId,
          ...values,
          ...(approvalBasis === undefined ? {} : { approvalBasis }),
        })
        await insertCreditLine(tx, original, noteId, lineId, values)
        await tx.query(
          `UPDATE billing_correction
              SET adjusting_billing_line_id = $2, status = 'routed',
                  decided_by = $3, decided_at = now()
            WHERE id = $1 AND legal_entity_id = $4`,
          [correctionId, lineId, ctx.actorId, invoice.legal_entity_id],
        )
      }
      await updateCreditNoteTotals(tx, noteId, invoice.legal_entity_id, invoice.tax_rate)
      const note = await loadCreditNoteRow(tx, noteId, invoice.legal_entity_id)
      const lines = await loadCreditNoteLines(tx, noteId, invoice.legal_entity_id)
      return creditNoteResponse(note, lines)
    })
  }

  async approve(
    creditNoteId: string,
    _input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse> {
    return inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const scopedCtx: CorrectionWriteContext = { ...writeCtx, legalEntityId }
      const note = await loadCreditNoteRow(tx, creditNoteId, legalEntityId, true)
      await assertCreditNoteInScope(tx, creditNoteId, scopedCtx)
      if (note.purpose !== 'correction') {
        throw conflict('supersede credit notes are approved through invoice supersede', { credit_note_id: creditNoteId })
      }
      if (!['draft', 'pending_second_approval'].includes(note.status)) {
        throw conflict('only a draft or pending correction credit note can be approved', {
          credit_note_id: creditNoteId,
          status: note.status,
        })
      }
      if (note.prepared_by === ctx.actorId) {
        throw new SecondApproverRequired({
          preparedBy: note.prepared_by,
          approvedBy: ctx.actorId,
          creditNoteId,
        })
      }
      await assertCreditNoteSourceApprovals(tx, creditNoteId, note.legal_entity_id)
      await tx.query(
        `UPDATE credit_note SET status = 'approved', approved_by = $2, approved_at = now()
          WHERE id = $1 AND legal_entity_id = $3`,
        [creditNoteId, ctx.actorId, note.legal_entity_id],
      )
      const approved = await loadCreditNoteRow(tx, creditNoteId, note.legal_entity_id)
      return creditNoteResponse(
        approved,
        await loadCreditNoteLines(tx, creditNoteId, note.legal_entity_id),
      )
    })
  }

  async issue(
    creditNoteId: string,
    _input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse> {
    return inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const scopedCtx: CorrectionWriteContext = { ...writeCtx, legalEntityId }
      const note = await loadCreditNoteRow(tx, creditNoteId, legalEntityId, true)
      await assertCreditNoteInScope(tx, creditNoteId, scopedCtx)
      if (note.purpose !== 'correction') {
        throw conflict('supersede credit notes are issued through invoice supersede', { credit_note_id: creditNoteId })
      }
      if (note.status !== 'approved') {
        throw conflict('a credit note must be approved before issue', {
          credit_note_id: creditNoteId,
          status: note.status,
        })
      }
      const lines = await loadCreditNoteLines(tx, creditNoteId, note.legal_entity_id, true)
      const activeLines = lines.filter((line) => line.voided_at === null)
      if (activeLines.length === 0) {
        throw conflict('a credit note without active lines cannot be issued', { credit_note_id: creditNoteId })
      }
      await assertCreditNoteSourceApprovals(tx, creditNoteId, note.legal_entity_id)
      const lineIds = activeLines.map((line) => line.billing_line_id)
      await tx.query(
        `UPDATE billing_line SET status = 'invoiced'
          WHERE legal_entity_id = $1 AND credit_note_id = $2
            AND id = ANY($3::text[]) AND status = 'draft'`,
        [note.legal_entity_id, creditNoteId, lineIds],
      )
      await tx.query(
        `UPDATE billing_correction
            SET status = 'applied'
          WHERE legal_entity_id = $1
            AND id IN (SELECT billing_correction_id FROM billing_line
                        WHERE credit_note_id = $2 AND billing_correction_id IS NOT NULL)`,
        [note.legal_entity_id, creditNoteId],
      )
      const { rows: clock } = await tx.query<{ issued_at: Date }>('SELECT now() AS issued_at')
      const issuedAt = clock[0]?.issued_at
      if (!issuedAt) throw new Error('credit-note issue clock did not return an instant')
      const number = await nextDocumentNumber(
        tx,
        note.legal_entity_id,
        'credit_note',
        today(issuedAt).slice(0, 4),
        'CN',
      )
      await tx.query(
        `UPDATE credit_note
            SET status = 'issued', number = $2, issued_at = $3, issued_by = $4
          WHERE id = $1 AND legal_entity_id = $5`,
        [creditNoteId, number, issuedAt, ctx.actorId, note.legal_entity_id],
      )
      const issued = await loadCreditNoteRow(tx, creditNoteId, note.legal_entity_id)
      return creditNoteResponse(
        issued,
        await loadCreditNoteLines(tx, creditNoteId, note.legal_entity_id),
      )
    })
  }

  async void(
    creditNoteId: string,
    _input: CreditNoteTransitionRequest,
    ctx: WriteContext,
  ): Promise<CreditNoteResponse> {
    return inTransaction(async (tx) => {
      const writeCtx = ctx as CorrectionWriteContext
      const legalEntityId = await resolveCallerLegalEntity(tx, writeCtx)
      const scopedCtx: CorrectionWriteContext = { ...writeCtx, legalEntityId }
      const note = await loadCreditNoteRow(tx, creditNoteId, legalEntityId, true)
      await assertCreditNoteInScope(tx, creditNoteId, scopedCtx)
      if (note.purpose !== 'correction') {
        throw conflict('supersede credit notes are voided through invoice supersede', { credit_note_id: creditNoteId })
      }
      if (!['draft', 'pending_second_approval', 'approved'].includes(note.status)) {
        throw conflict('an issued or already void credit note cannot be voided', {
          credit_note_id: creditNoteId,
          status: note.status,
        })
      }
      const { rows: correctionRows } = await tx.query<{ id: string }>(
        `SELECT DISTINCT bl.billing_correction_id AS id
           FROM billing_line bl
          WHERE bl.legal_entity_id = $1
            AND bl.credit_note_id = $2
            AND bl.billing_correction_id IS NOT NULL`,
        [note.legal_entity_id, creditNoteId],
      )
      for (const correction of correctionRows) {
        await voidCorrectionOverride(tx, correction.id, note.legal_entity_id, ctx.actorId)
      }
      await tx.query(
        `UPDATE billing_line SET status = 'void'
          WHERE legal_entity_id = $1 AND credit_note_id = $2 AND status <> 'void'`,
        [note.legal_entity_id, creditNoteId],
      )
      await tx.query(
        `UPDATE credit_note_line SET voided_at = now()
          WHERE legal_entity_id = $1 AND credit_note_id = $2 AND voided_at IS NULL`,
        [note.legal_entity_id, creditNoteId],
      )
      await tx.query(
          `UPDATE billing_correction
            SET status = 'void'
          WHERE legal_entity_id = $1 AND target_credit_note_id = $2
            AND status NOT IN ('void', 'applied')`,
        [note.legal_entity_id, creditNoteId],
      )
      await tx.query(
        `UPDATE credit_note SET status = 'void' WHERE id = $1 AND legal_entity_id = $2`,
        [creditNoteId, note.legal_entity_id],
      )
      const voided = await loadCreditNoteRow(tx, creditNoteId, note.legal_entity_id)
      return creditNoteResponse(
        voided,
        await loadCreditNoteLines(tx, creditNoteId, note.legal_entity_id),
      )
    })
  }

  async list(ctx: ScopeContext, query: CreditNotesListQuery): Promise<CreditNotesListResponse> {
    const values: unknown[] = []
    const filters = creditNoteFilters(query, values)
    const scopedQuery = scoped(
      {
        text:
          'SELECT cn.* FROM credit_note cn ' +
          'JOIN invoice i ON i.id = cn.invoice_id' +
          (filters.length > 0 ? ' WHERE ' + filters.join(' AND ') : ''),
        values,
      },
      ctx,
      creditNoteScopeColumns(ctx),
    )
    return pagedList<CreditNotesListResponse['rows'][number], CreditNotesListResponse['totals']>(appPool(), {
      select: 'credit_notes.*',
      from: '(' + scopedQuery.text + ') AS credit_notes',
      values: scopedQuery.values,
      orderBy: ['prepared_at DESC', 'id'],
      aggregates: {
        by_status:
          `COALESCE((SELECT jsonb_object_agg(status, row_count)
                       FROM (SELECT status, count(*)::int AS row_count
                               FROM filtered GROUP BY status) status_counts), '{}'::jsonb)`,
        total: 'COALESCE(sum(total), 0)',
      },
      mapRow: (raw) => {
        const row = raw as unknown as CreditNoteDbRow
        return {
          id: row.id,
          legal_entity_id: row.legal_entity_id,
          invoice_id: row.invoice_id,
          number: row.number,
          status: row.status,
          purpose: row.purpose,
          reason_code_id: row.reason_code_id,
          note: row.note,
          prepared_by: row.prepared_by,
          prepared_at: row.prepared_at.toISOString(),
          approved_by: row.approved_by,
          approved_at: row.approved_at?.toISOString() ?? null,
          issued_at: row.issued_at?.toISOString() ?? null,
          issued_by: row.issued_by,
          total: row.total,
          tax: row.tax,
          currency: row.currency,
          grand_total: row.grand_total,
        }
      },
      mapTotals: (raw) => ({
        by_status: statusTotals(raw.by_status),
        total: money4(String(raw.total ?? '0')),
      }),
      page: pageOf(query),
    })
  }
}

export function createCreditNoteServiceImpl(): CreditNoteService {
  return new PgCreditNoteService()
}
