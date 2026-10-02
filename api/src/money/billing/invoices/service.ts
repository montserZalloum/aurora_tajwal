import { ulid } from 'ulid'
import {
  Dec,
  type DecimalValue,
  DOMAIN_ERROR_CODES,
  DomainError,
  InvoiceImmutable,
  ApprovalChainIncomplete,
  BillingApprovalBasisChanged,
  CrossContractOverlapUnresolved,
  HeldLines,
  OpenQueueItems,
  SecondApproverRequired,
  Money,
  invoicePreviewResponseSchema,
  invoicePreviewLineSchema,
  invoiceRowSchema,
  invoiceLineRowSchema,
  creditNoteRowSchema,
  invoiceTemplateLayoutSchema,
  type InvoiceCreateRequest,
  type InvoiceIssueRequest,
  type InvoiceCancelRequest,
  type InvoicePreviewRequest,
  type InvoicePreviewResponse,
  type InvoiceResponse,
  type InvoiceSupersedeResponse,
  type InvoiceSupersedeDecisionRequest,
  type InvoiceSupersedeRequest,
  type CrossContractOverlapDetails,
  type InvoicesListQuery,
  type InvoicesListResponse,
  type AttendanceApprovalReason,
  type AttendanceApprovalReasonCounts,
} from '@tajwal/contracts'
import type pg from 'pg'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext as IamScopeContext, type ScopeKind } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { inTransaction, type Tx, withTransaction } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { grandTotal, taxAmount } from '../amounts.js'
import type { InvoiceService } from '../index.js'
import { lockBillingContractPeriod } from '../run/lock.js'
import { readAttendanceApprovals } from './attendance-approval-hooks.js'
import { readCrossContractOverlapBlocksForRecords } from '../../cross-contract-overlap-gate.js'

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>

type InvoiceWriteContext = WriteContext & {
  legalEntityId?: string
}

type ContractDbRow = {
  id: string
  legal_entity_id: string
  client_id: string
  invoice_template_id: string | null
  tax_rate: string
  currency: string
  billing_invoice_basis: 'computed' | 'signed_sheet'
  valid_from: string
  valid_to: string | null
}

type SourceDbRow = {
  id: string
  legal_entity_id: string
  source_kind: string
  attendance_record_id: string | null
  approval_instance_id: string | null
  approved_fingerprint: string | null
  billing_classification_id: string | null
  person_id: string | null
  employment_contract_id: string | null
  entry_date: string | null
  period_of_work: string
  work_package_id: string | null
  commercial_contract_id: string
  client_id: string
  department_id: string | null
  site_id: string | null
  billing_title_id: string | null
  billing_title_override_reason: string | null
  grade_id: string | null
  hour_class: string
  classification_source: string
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string | null
  rate_source: string | null
  price_list_item_id: string | null
  non_labor_usage_id: string | null
  non_labor_item_id: string | null
  exact_amount: string | null
  amount: string | null
  billable: boolean
  hold_reason: string | null
  invoice_id: string | null
  billing_correction_id: string | null
  carried_correction_id: string | null
  status: 'draft' | 'held' | 'invoiced' | 'void'
  trace_id: string | null
  run_id: string | null
  description_ar: string | null
  adjusted_invoice_status: RawInvoiceStatus | null
  adjusted_billing_correction_id: string | null
  adjusted_carried_correction_id: string | null
}

type RawInvoiceStatus = 'draft' | 'issued' | 'credited' | 'superseded' | 'cancelled'

type AggregateLine = {
  billing_title_id: string | null
  grade_id: string | null
  hour_class: string
  non_labor_item_id: string | null
  description_ar: string
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string
  amount: string
  period_of_work: string
  source_line_count: number
  bucket: 'labor' | 'non_labor' | 'adjustment'
}

type Aggregation = {
  lines: AggregateLine[]
  subtotalLabor: string
  subtotalNonLabor: string
  subtotalAdjustments: string
  total: string
  tax: string
  grand_total: string
  lineRowCount: number
}

type AttendanceApprovalCheck = {
  outstanding: Array<{ attendanceRecordId: string; reason: AttendanceApprovalReason }>
  reasonCounts: AttendanceApprovalReasonCounts
  changedSinceBillingRun: number
}

type CreditNoteDbRow = {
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

type RawInvoiceRow = {
  id: string
  legal_entity_id: string
  client_id: string
  commercial_contract_id: string
  work_package_id: string | null
  period: string
  template_id: string | null
  status: 'draft' | 'issued' | 'credited' | 'superseded' | 'cancelled'
  number: string | null
  issued_at: Date | null
  issued_by: string | null
  subtotal_labor: string
  subtotal_non_labor: string
  subtotal_adjustments: string
  total: string
  tax_rate: string
  tax: string
  currency: string
  grand_total: string
  superseded_by_invoice_id: string | null
  supersedes_invoice_id: string | null
  issued_snapshot: Record<string, unknown> | null
  line_row_count: number
  created_by: string | null
  created_at: Date
  cancelled_by: string | null
  cancelled_at: Date | null
  cancel_reason_code_id: string | null
}

type RawInvoiceLineRow = {
  id: string
  legal_entity_id: string
  invoice_id: string
  sort_order: number
  billing_title_id: string | null
  grade_id: string | null
  hour_class: string | null
  non_labor_item_id: string | null
  service_ref: string | null
  description_ar: string
  quantity_seconds: number | null
  quantity: string | null
  uom: 'hour' | 'month' | 'unit'
  unit_rate: string
  amount: string
  period_of_work: string
  source_line_count: number
  voided_at: Date | null
}

function writeContextOf(ctx: WriteContext): InvoiceWriteContext {
  return ctx as InvoiceWriteContext
}

function legalEntityOf(ctx: WriteContext): string | undefined {
  return writeContextOf(ctx).legalEntityId
}

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function pgConstraint(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('constraint' in error)) return undefined
  const constraint = (error as { constraint: unknown }).constraint
  return typeof constraint === 'string' ? constraint : undefined
}

function mapInvoiceWriteError(error: unknown, invoiceId: string): never {
  if (pgCode(error) === 'P7001') {
    throw new InvoiceImmutable({ invoiceId, reason: 'INV-19' })
  }
  throw error
}

function mapScopeConflict(error: unknown, invoiceId: string): never {
  if (
    pgCode(error) === 'P7001'
    || (pgCode(error) === '23505' && pgConstraint(error) === 'invoice_one_live_per_scope')
  ) {
    throw new InvoiceImmutable({
      invoiceId,
      reason: pgCode(error) === 'P7001' ? 'INV-19' : 'one live invoice per scope',
    })
  }
  throw error
}

function mapSupersedeConflict(error: unknown, invoiceId: string): never {
  if (
    pgCode(error) === 'P7001'
    || pgCode(error) === '23505'
  ) {
    throw new InvoiceImmutable({
      invoiceId,
      reason: pgCode(error) === 'P7001'
        ? 'INV-19'
        : pgConstraint(error) === 'credit_note_one_open_supersede'
          ? 'one open supersede request'
          : pgConstraint(error) ?? 'unique constraint',
    })
  }
  throw error
}

function money4(value: DecimalValue | string): string {
  const raw = typeof value === 'string' ? value : value.toString()
  return Money.of(raw, 4).toString()
}

function moneySum(values: readonly string[]): string {
  let total = new Dec(0)
  for (const value of values) total = total.add(new Dec(value))
  return money4(total)
}

function canonicalRate(value: string): string {
  const canonical = new Dec(value).toString()
  try {
    return Money.of(canonical, 4).toString()
  } catch {
    return canonical
  }
}

function exactRateKey(value: string): string {
  return new Dec(value).toString()
}

function negative(value: string): string {
  return new Dec(value).neg().toString()
}

function integerSeconds(value: DecimalValue | string): number {
  const text = new Dec(value).toString()
  if (!/^-?\d+$/.test(text)) throw new RangeError(`Expected integer seconds, received ${text}`)
  return Number(BigInt(text))
}

function hasScope(ctx: IamScopeContext, kind: string): boolean {
  return ctx.scopes.some((scope) => scope.kind === kind)
}

export function invoiceScopeColumns(
  ctx: IamScopeContext,
  alias = 'i',
): Partial<Record<ScopeKind, string>> {
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: `${alias}.legal_entity_id` }
  if (hasScope(ctx, 'client')) columns.client = `${alias}.client_id`
  if (hasScope(ctx, 'work_package')) columns.work_package = `${alias}.work_package_id`
  return columns
}

export function contractScopeColumns(
  ctx: IamScopeContext,
  alias = 'cc',
  workPackageColumn?: string,
): Partial<Record<ScopeKind, string>> {
  const columns: Partial<Record<ScopeKind, string>> = { legal_entity: `${alias}.legal_entity_id` }
  if (hasScope(ctx, 'client')) columns.client = `${alias}.client_id`
  if (hasScope(ctx, 'work_package') && workPackageColumn !== undefined) {
    columns.work_package = workPackageColumn
  }
  return columns
}

function contractSelect(): string {
  return [
    'SELECT cc.id, cc.legal_entity_id, cc.client_id, cc.invoice_template_id,',
    'cc.tax_rate, cc.currency, cc.billing_invoice_basis,',
    'cc.valid_from::text AS valid_from, cc.valid_to::text AS valid_to',
    'FROM commercial_contract cc',
    'WHERE cc.id = $1',
    'AND cc.valid_from < ($2::date + INTERVAL \'1 month\')',
    'AND (cc.valid_to IS NULL OR cc.valid_to > $2::date)',
  ].join(' ')
}

function resourceNotFound(resource: string, id: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 404,
    messageAr: `${resource} ${id} غير موجود`,
    messageEn: `${resource} ${id} does not exist`,
    details: { resource, id, reason: 'not_found' },
  })
}

function resourceNotInForce(resource: string, id: string, period: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: `${resource} ${id} ليس سارياً في فترة الفاتورة ${period}`,
    messageEn: `${resource} ${id} is not in force for invoice period ${period}`,
    details: { resource, id, period, reason: 'not_in_force' },
  })
}

function nothingToInvoiceError(
  contractId: string,
  period: string,
  invoiceId?: string,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا توجد بنود لفوترتها لهذا النطاق والفترة',
    messageEn: 'nothing to invoice for this scope and period',
    details: {
      commercial_contract_id: contractId,
      period,
      ...(invoiceId ? { invoice_id: invoiceId } : {}),
      reason: 'nothing_to_invoice',
    },
  })
}

async function loadContractForRead(
  runner: Queryable,
  input: InvoicePreviewRequest,
  ctx: IamScopeContext,
): Promise<ContractDbRow> {
  const query = scoped(
    {
      text: contractSelect(),
      values: [input.commercial_contract_id, input.period + '-01'],
    },
    ctx,
    contractScopeColumns(ctx),
  )
  const { rows } = await runner.query<ContractDbRow>(query.text, query.values)
  const row = rows[0]
  if (!row) throw resourceNotFound('commercial contract', input.commercial_contract_id)
  return row
}

async function loadContractForWrite(
  runner: Queryable,
  input: { commercial_contract_id: string; period: string },
  legalEntityId?: string,
): Promise<ContractDbRow> {
  const values: unknown[] = [input.commercial_contract_id, input.period + '-01']
  const entityClause = legalEntityId === undefined ? '' : 'AND cc.legal_entity_id = $3'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const { rows } = await runner.query<ContractDbRow>(
    contractSelect() + ' ' + entityClause,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('commercial contract', input.commercial_contract_id)
  return row
}

async function assertWorkPackage(
  runner: Queryable,
  workPackageId: string | null | undefined,
  contract: ContractDbRow,
  period: string,
  legalEntityId?: string,
): Promise<void> {
  if (workPackageId === undefined || workPackageId === null) return
  const values: unknown[] = [workPackageId, contract.id, period + '-01']
  const entityClause = legalEntityId === undefined ? '' : 'AND wp.legal_entity_id = $4'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const { rows } = await runner.query<{ id: string; in_force: boolean }>(
    'SELECT wp.id, ' +
      '(wp.valid_from < ($3::date + INTERVAL \'1 month\') ' +
      'AND (wp.valid_to IS NULL OR wp.valid_to > $3::date)) AS in_force ' +
      'FROM work_package wp WHERE wp.id = $1 AND wp.commercial_contract_id = $2 ' + entityClause,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('work package', workPackageId)
  if (!row.in_force) throw resourceNotInForce('work package', workPackageId, period)
}

function sourceSelect(): string {
  return [
    'SELECT bl.id, bl.legal_entity_id, bl.source_kind, bl.attendance_record_id,',
    'bl.approval_instance_id, bl.approved_fingerprint,',
    'bl.billing_classification_id, bl.person_id, bl.employment_contract_id,',
    'bl.entry_date::text AS entry_date, bl.period_of_work::text AS period_of_work,',
    'bl.work_package_id, bl.commercial_contract_id, cc.client_id,',
    'bl.department_id, ar.site_id,',
    'bl.billing_title_id, bl.billing_title_override_reason, bl.grade_id, bl.hour_class, bl.classification_source,',
    'bl.quantity_seconds, bl.quantity, bl.uom, bl.unit_rate, bl.rate_source,',
    'bl.price_list_item_id, bl.non_labor_usage_id, nlu.non_labor_item_id,',
    'bl.exact_amount, bl.amount, bl.billable, bl.hold_reason, bl.invoice_id,',
    'bl.billing_correction_id, bl.carried_correction_id, bl.status,',
    'bl.trace_id, bl.run_id, COALESCE(nli.description_ar, jt.name_ar) AS description_ar,',
    'adjusted_i.status AS adjusted_invoice_status,',
    'adjusted_bl.billing_correction_id AS adjusted_billing_correction_id,',
    'adjusted_bl.carried_correction_id AS adjusted_carried_correction_id',
    'FROM billing_line bl',
    'JOIN commercial_contract cc ON cc.id = bl.commercial_contract_id',
    'LEFT JOIN attendance_record ar ON ar.id = bl.attendance_record_id',
    'LEFT JOIN work_package wp ON wp.id = bl.work_package_id',
    'LEFT JOIN billing_line adjusted_bl ON adjusted_bl.id = bl.adjusts_billing_line_id',
    'LEFT JOIN invoice adjusted_i ON adjusted_i.id = adjusted_bl.invoice_id',
    'LEFT JOIN non_labor_usage nlu ON nlu.id = bl.non_labor_usage_id',
    'LEFT JOIN non_labor_item nli ON nli.id = nlu.non_labor_item_id',
    'LEFT JOIN job_title jt ON jt.id = bl.billing_title_id',
  ].join(' ')
}

async function loadSourceRows(
  runner: Queryable,
  args: {
    commercialContractId: string
    period: string
    workPackageId?: string | null
    legalEntityId?: string
    invoiceId?: string | null
    supersedesInvoiceId?: string | null
    forUpdate?: boolean
  },
): Promise<SourceDbRow[]> {
  const values: unknown[] = [
    args.commercialContractId,
    args.period,
    args.workPackageId ?? null,
    args.invoiceId ?? null,
    args.supersedesInvoiceId ?? null,
  ]
  const conditions = [
    'bl.commercial_contract_id = $1',
    '($3::text IS NULL OR bl.work_package_id = $3)',
    "bl.status <> 'void'",
    `bl.credit_note_id IS NULL AND (
       (bl.period_of_work = $2 AND bl.invoice_id IS NULL
        AND bl.billing_correction_id IS NULL AND bl.carried_correction_id IS NULL)
               OR (
                 bl.billing_correction_id IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM billing_correction bc
                   WHERE bc.id = bl.billing_correction_id
                     AND bc.commercial_contract_id = $1
                     AND bc.work_package_id IS NOT DISTINCT FROM $3::text
                      AND (
                        bc.target_invoice_id = $4
                OR (
                  $4::text IS NULL
                  AND bc.target_invoice_id IS NULL
                  AND bc.target_credit_note_id IS NULL
                  AND bc.status = 'routed'
                  AND bc.policy_applied = 'next_period_adjustment'
                  AND bc.period_of_work < $2
                )
              )
         )
       )
       OR (
         $5::text IS NOT NULL
         AND bl.source_kind = 'adjustment'
         AND bl.carried_correction_id IS NOT NULL
         AND bl.credit_note_id IS NULL
         AND bl.invoice_id IS NULL
         AND adjusted_bl.invoice_id = $5
       )
     )`,
  ]
  if (args.legalEntityId !== undefined) {
    values.push(args.legalEntityId)
    conditions.push('bl.legal_entity_id = $' + values.length)
  }
  const query = {
    text: sourceSelect() + ' WHERE ' + conditions.join(' AND '),
    values,
  }
  const text = args.forUpdate ? query.text + ' FOR UPDATE OF bl' : query.text
  const { rows } = await runner.query<SourceDbRow>(text, query.values)
  return rows
}

function eligible(row: SourceDbRow): boolean {
  return row.status === 'draft'
    && row.billable
    && row.hold_reason === null
    && row.unit_rate !== null
    && row.amount !== null
}

function aggregationBucket(row: SourceDbRow): AggregateLine['bucket'] {
  if (row.billing_correction_id !== null || row.carried_correction_id !== null) return 'adjustment'
  if (row.source_kind === 'non_labor') return 'non_labor'
  if (row.source_kind === 'adjustment') {
    // Supersede re-bills remain `adjustment` source rows for auditability, but the
    // replacement document presents them in the original labour/non-labour bucket.
    // Next-period corrections keep their adjustment subtotal because their parent
    // invoice is still issued/credited rather than superseded.
    if (row.adjusted_invoice_status === 'superseded') {
      return row.non_labor_item_id === null ? 'labor' : 'non_labor'
    }
    return 'adjustment'
  }
  return 'labor'
}

function aggregationKey(row: SourceDbRow): string {
  return [
    aggregationBucket(row),
    row.billing_title_id ?? '',
    row.grade_id ?? '',
    row.hour_class,
    row.non_labor_item_id ?? '',
    exactRateKey(row.unit_rate ?? '0'),
    row.period_of_work,
    row.uom,
  ].join('|')
}

function aggregateRows(rows: readonly SourceDbRow[], taxRate: string): Aggregation {
  const groups = new Map<string, { line: AggregateLine; amount: DecimalValue; quantity: DecimalValue | null }>()
  for (const row of rows) {
    if (!eligible(row)) continue
    const key = aggregationKey(row)
    const existing = groups.get(key)
    if (existing) {
      existing.line.source_line_count += 1
      existing.amount = existing.amount.add(new Dec(row.amount ?? '0'))
      if (row.uom === 'hour') {
        existing.line.quantity_seconds = integerSeconds(
          new Dec(String(existing.line.quantity_seconds ?? 0))
            .add(new Dec(String(row.quantity_seconds ?? 0))),
        )
      } else {
        existing.quantity = (existing.quantity ?? new Dec(0)).add(new Dec(row.quantity ?? '0'))
      }
      continue
    }
    const bucket = aggregationBucket(row)
    const line: AggregateLine = {
      billing_title_id: bucket === 'non_labor' ? null : row.billing_title_id,
      grade_id: bucket === 'non_labor' ? null : row.grade_id,
      hour_class: row.hour_class,
      non_labor_item_id: bucket === 'non_labor' ? row.non_labor_item_id : null,
      description_ar: row.description_ar ?? (bucket === 'non_labor' ? 'بند غير عمالي' : 'بند عمالة'),
      quantity_seconds: row.uom === 'hour' ? (row.quantity_seconds ?? 0) : null,
      quantity: row.uom === 'hour' ? null : money4(row.quantity ?? '0'),
      uom: row.uom,
      unit_rate: canonicalRate(row.unit_rate ?? '0'),
      amount: money4(row.amount ?? '0'),
      period_of_work: row.period_of_work,
      source_line_count: 1,
      bucket,
    }
    groups.set(key, {
      line,
      amount: new Dec(row.amount ?? '0'),
      quantity: row.uom === 'hour' ? null : new Dec(row.quantity ?? '0'),
    })
  }
  const lines = [...groups.values()]
    .map((group) => {
      group.line.amount = money4(group.amount)
      group.line.quantity = group.line.uom === 'hour' ? null : money4(group.quantity ?? new Dec(0))
      return group.line
    })
    .toSorted((left, right) => {
      const a = [
        left.bucket, left.billing_title_id ?? '', left.grade_id ?? '', left.hour_class,
        left.non_labor_item_id ?? '', left.unit_rate, left.period_of_work,
      ].join('|')
      const b = [
        right.bucket, right.billing_title_id ?? '', right.grade_id ?? '', right.hour_class,
        right.non_labor_item_id ?? '', right.unit_rate, right.period_of_work,
      ].join('|')
      return a < b ? -1 : a > b ? 1 : 0
    })
  const subtotalLabor = moneySum(lines.filter((line) => line.bucket === 'labor').map((line) => line.amount))
  const subtotalNonLabor = moneySum(lines.filter((line) => line.bucket === 'non_labor').map((line) => line.amount))
  const subtotalAdjustments = moneySum(lines.filter((line) => line.bucket === 'adjustment').map((line) => line.amount))
  const total = money4(new Dec(subtotalLabor).add(subtotalNonLabor).add(subtotalAdjustments))
  const tax = taxAmount(total, taxRate)
  const lineRowCount = lines.reduce((count, line) => count + line.source_line_count, 0)
  return {
    lines,
    subtotalLabor,
    subtotalNonLabor,
    subtotalAdjustments,
    total,
    tax,
    grand_total: grandTotal(total, tax),
    lineRowCount,
  }
}

function previewLine(line: AggregateLine): Record<string, unknown> {
  return {
    billing_title_id: line.billing_title_id,
    grade_id: line.grade_id,
    hour_class: line.hour_class,
    non_labor_item_id: line.non_labor_item_id,
    description_ar: line.description_ar,
    quantity_seconds: line.quantity_seconds,
    quantity: line.quantity,
    uom: line.uom,
    unit_rate: line.unit_rate,
    amount: line.amount,
    period_of_work: line.period_of_work,
    source_line_count: line.source_line_count,
  }
}

function aggregationSnapshot(
  aggregation: Aggregation,
  args: {
    number: string
    issuedAt: Date
    taxRate: string
    currency: string
    templateId: string | null
    templateLayout: InvoiceLayout
  },
): Record<string, unknown> {
  return {
    number: args.number,
    issued_at: args.issuedAt.toISOString(),
    issue_date: today(args.issuedAt),
    lines: aggregation.lines.map(previewLine),
    subtotals: {
      labor: aggregation.subtotalLabor,
      non_labor: aggregation.subtotalNonLabor,
      adjustments: aggregation.subtotalAdjustments,
    },
    total: aggregation.total,
    tax_rate: args.taxRate,
    tax: aggregation.tax,
    currency: args.currency,
    grand_total: aggregation.grand_total,
    line_row_count: aggregation.lineRowCount,
    template_id: args.templateId,
    template_layout: args.templateLayout,
  }
}

async function insertInvoiceLines(
  tx: Tx,
  invoiceId: string,
  legalEntityId: string,
  lines: readonly AggregateLine[],
): Promise<void> {
  for (const [index, line] of lines.entries()) {
    await tx.query(
      `INSERT INTO invoice_line
         (id, legal_entity_id, invoice_id, sort_order, billing_title_id, grade_id, hour_class,
          non_labor_item_id, description_ar, quantity_seconds, quantity, uom, unit_rate, amount,
          period_of_work, source_line_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        ulid(), legalEntityId, invoiceId, index + 1, line.billing_title_id, line.grade_id,
        line.hour_class, line.non_labor_item_id, line.description_ar, line.quantity_seconds,
        line.quantity, line.uom, line.unit_rate, line.amount, line.period_of_work,
        line.source_line_count,
      ],
    )
  }
}

async function replaceDraftInvoiceLines(
  tx: Tx,
  invoiceId: string,
  legalEntityId: string,
  aggregation: Aggregation,
): Promise<void> {
  await tx.query(
    'UPDATE invoice_line SET voided_at = now() WHERE invoice_id = $1 AND voided_at IS NULL',
    [invoiceId],
  )
  await insertInvoiceLines(tx, invoiceId, legalEntityId, aggregation.lines)
}

async function loadInvoiceResponse(
  runner: Queryable,
  invoiceId: string,
  legalEntityId?: string,
): Promise<InvoiceResponse> {
  const values: unknown[] = [invoiceId]
  const entityClause = legalEntityId === undefined ? '' : 'AND i.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const invoiceResult = await runner.query<RawInvoiceRow>(
    'SELECT i.* FROM invoice i WHERE i.id = $1 ' + entityClause,
    values,
  )
  const invoiceRow = invoiceResult.rows[0]
  if (!invoiceRow) throw resourceNotFound('invoice', invoiceId)
  const { rows: lineRows } = await runner.query<RawInvoiceLineRow>(
    'SELECT il.* FROM invoice_line il WHERE il.invoice_id = $1 ' +
      (legalEntityId === undefined ? '' : 'AND il.legal_entity_id = $2 ') +
      'AND il.voided_at IS NULL ORDER BY il.sort_order',
    legalEntityId === undefined ? [invoiceId] : [invoiceId, legalEntityId],
  )
  return {
    invoice: mapInvoiceRow(invoiceRow),
    lines: lineRows.map(mapInvoiceLineRow),
  }
}

function mapInvoiceRow(row: RawInvoiceRow): InvoiceResponse['invoice'] {
  return invoiceRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    client_id: row.client_id,
    commercial_contract_id: row.commercial_contract_id,
    work_package_id: row.work_package_id,
    period: row.period,
    template_id: row.template_id,
    status: row.status,
    number: row.number,
    issued_at: row.issued_at === null ? null : row.issued_at.toISOString(),
    issued_by: row.issued_by,
    subtotal_labor: row.subtotal_labor,
    subtotal_non_labor: row.subtotal_non_labor,
    subtotal_adjustments: row.subtotal_adjustments,
    total: row.total,
    tax_rate: row.tax_rate,
    tax: row.tax,
    currency: row.currency,
    grand_total: row.grand_total,
    superseded_by_invoice_id: row.superseded_by_invoice_id,
    supersedes_invoice_id: row.supersedes_invoice_id,
    issued_snapshot: row.issued_snapshot,
    line_row_count: row.line_row_count,
    created_by: row.created_by,
    created_at: row.created_at.toISOString(),
    cancelled_by: row.cancelled_by,
    cancelled_at: row.cancelled_at === null ? null : row.cancelled_at.toISOString(),
    cancel_reason_code_id: row.cancel_reason_code_id,
  })
}

function mapInvoiceLineRow(row: RawInvoiceLineRow): InvoiceResponse['lines'][number] {
  return invoiceLineRowSchema.parse({
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    invoice_id: row.invoice_id,
    sort_order: row.sort_order,
    billing_title_id: row.billing_title_id,
    grade_id: row.grade_id,
    hour_class: row.hour_class,
    non_labor_item_id: row.non_labor_item_id,
    service_ref: row.service_ref,
    description_ar: row.description_ar,
    quantity_seconds: row.quantity_seconds,
    quantity: row.quantity,
    uom: row.uom,
    unit_rate: row.unit_rate,
    amount: row.amount,
    period_of_work: row.period_of_work,
    source_line_count: row.source_line_count,
    voided_at: row.voided_at === null ? null : row.voided_at.toISOString(),
  })
}

function mapCreditNoteRow(row: CreditNoteDbRow): InvoiceSupersedeResponse['credit_note'] {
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
    prepared_at: row.prepared_at.toISOString(),
    approved_by: row.approved_by,
    approved_at: row.approved_at === null ? null : row.approved_at.toISOString(),
    issued_at: row.issued_at === null ? null : row.issued_at.toISOString(),
    issued_by: row.issued_by,
    total: row.total,
    tax: row.tax,
    currency: row.currency,
    grand_total: row.grand_total,
  })
}

async function loadCreditNote(
  runner: Queryable,
  creditNoteId: string,
  legalEntityId?: string,
): Promise<CreditNoteDbRow> {
  const values: unknown[] = [creditNoteId]
  const entityClause = legalEntityId === undefined ? '' : 'AND cn.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const { rows } = await runner.query<CreditNoteDbRow>(
    'SELECT cn.* FROM credit_note cn WHERE cn.id = $1 ' + entityClause,
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('credit note', creditNoteId)
  return row
}

async function auditInvoice(
  ctx: WriteContext,
  invoiceId: string,
  action: 'create' | 'update' | 'archive' | 'approve' | 'reject',
  after: Record<string, unknown>,
  before: Record<string, unknown> | null = null,
  reasonCodeId: string | null = null,
): Promise<void> {
  const legalEntityId = after['legal_entity_id']
  if (typeof legalEntityId !== 'string' || legalEntityId.length === 0) {
    throw new Error('audited invoice has no legal entity')
  }
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'invoice',
    entityId: invoiceId,
    action,
    before,
    after,
    reason: ctx.reason ?? null,
    reasonCodeId,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

async function auditCreditNote(
  ctx: WriteContext,
  creditNoteId: string,
  action: 'create' | 'update' | 'approve' | 'reject',
  after: Record<string, unknown>,
  reasonCodeId: string | null = null,
): Promise<void> {
  const legalEntityId = after['legal_entity_id']
  if (typeof legalEntityId !== 'string' || legalEntityId.length === 0) {
    throw new Error('audited credit note has no legal entity')
  }
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'credit_note',
    entityId: creditNoteId,
    action,
    before: null,
    after,
    reason: ctx.reason ?? (action === 'approve' ? 'approve invoice supersede request' : null),
    reasonCodeId,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

async function loadOpenQueueItems(
  runner: Queryable,
  rows: readonly SourceDbRow[],
): Promise<Array<{ id: string; kind: string }>> {
  if (rows.length === 0) return []
  const { rows: queueRows } = await runner.query<{ id: string; kind: string }>(
    `SELECT DISTINCT q.id, q.kind
       FROM review_queue_item q
       JOIN billing_line bl
         ON bl.legal_entity_id = q.legal_entity_id
        AND bl.status <> 'void'
        AND (
          (q.kind = 'midnight_ph_choice'
           AND q.subject_ref ->> 'attendance_record_id' = bl.attendance_record_id)
          OR
          (q.kind = 'unauthorised_overtime'
           AND q.subject_ref ->> 'employment_contract_id' = bl.employment_contract_id
           AND q.subject_ref ->> 'entry_date' = bl.entry_date::text)
        )
      WHERE q.status <> 'resolved'
        AND q.kind = ANY($1::text[])
        AND bl.id = ANY($2::text[])
      ORDER BY q.id`,
    [
      ['midnight_ph_choice', 'unauthorised_overtime'],
      rows.map((row) => row.id),
    ],
  )
  return queueRows
}

async function attendanceApprovalCheck(
  runner: Queryable,
  rows: readonly SourceDbRow[],
  scope: {
    commercialContractId: string
    workPackageId: string | null | undefined
    period: string
    legalEntityId: string
  },
): Promise<AttendanceApprovalCheck> {
  const lineIds = [...new Set(rows.flatMap((row) => row.attendance_record_id ? [row.attendance_record_id] : []))]
  const populationIds = await loadInvoiceScopeAttendanceRecordIds(runner, scope)
  const ids = [...new Set([...populationIds, ...lineIds])]
  if (ids.length === 0) return { outstanding: [], reasonCounts: {}, changedSinceBillingRun: 0 }
  if (rows.some((row) => row.legal_entity_id !== scope.legalEntityId)) {
    throw new Error('invoice source rows must belong to one legal entity')
  }
  const approvals = await readAttendanceApprovals({
    tx: runner as Tx,
    legalEntityId: scope.legalEntityId,
    attendanceRecordIds: ids,
  })
  const approvalByRecordId = new Map(approvals.map((row) => [row.attendance_record_id, row]))
  const outstanding = approvals
    .filter((row) => !row.approved)
    .map((row) => ({ attendanceRecordId: row.attendance_record_id, reason: row.reason }))
  const reasonCounts: AttendanceApprovalReasonCounts = {}
  for (const item of outstanding) {
    if (item.reason === 'approved') continue
    reasonCounts[item.reason] = (reasonCounts[item.reason] ?? 0) + 1
  }
  const staleBillingRecords = new Set<string>()
  for (const row of rows) {
    if (!row.attendance_record_id) continue
    const current = approvalByRecordId.get(row.attendance_record_id)
    if (!current?.approved) continue
    if (
      row.approval_instance_id !== current.approval_instance_id
      || row.approved_fingerprint !== current.approved_fingerprint
    ) staleBillingRecords.add(row.attendance_record_id)
  }
  return {
    outstanding,
    reasonCounts,
    changedSinceBillingRun: staleBillingRecords.size,
  }
}

/**
 * Match billing/run.service.ts `loadAttendance`: every attendance record in the commercial
 * contract × month (and optional package) is part of invoice readiness, including records
 * which could not produce a billing line because the run excluded them.
 */
async function loadInvoiceScopeAttendanceRecordIds(
  runner: Queryable,
  scope: {
    commercialContractId: string
    workPackageId: string | null | undefined
    period: string
    legalEntityId: string
  },
): Promise<string[]> {
  const { rows } = await runner.query<{ id: string }>(
    `SELECT ar.id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
       JOIN job_title billing_job_title ON billing_job_title.id = ec.job_title_id
       JOIN work_package wp ON wp.id = COALESCE(ar.work_package_id, ec.work_package_id)
       JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
      WHERE ar.legal_entity_id = $1
        AND ar.entry_date >= $2::date
        AND ar.entry_date < ($2::date + INTERVAL '1 month')
        AND cc.id = $3
        AND ($4::text IS NULL OR COALESCE(ar.work_package_id, ec.work_package_id) = $4)
        AND cc.valid_from <= ar.entry_date
        AND (cc.valid_to IS NULL OR ar.entry_date < cc.valid_to)
      ORDER BY ar.id`,
    [scope.legalEntityId, `${scope.period}-01`, scope.commercialContractId, scope.workPackageId ?? null],
  )
  return rows.map((row) => row.id)
}

function draftStaleError(invoiceId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'تغيّرت البنود المصدرية — أعد توليد مسودة الفاتورة قبل الإصدار',
    messageEn: 'draft is stale — regenerate it',
    details: { invoice_id: invoiceId, reason: 'draft_stale' },
  })
}

function comparableRate(value: string): string {
  return new Dec(value).toString()
}

function aggregateLineCompareKey(line: AggregateLine): string {
  return [
    line.bucket,
    line.billing_title_id ?? '',
    line.grade_id ?? '',
    line.hour_class,
    line.non_labor_item_id ?? '',
    comparableRate(line.unit_rate),
    line.uom,
    line.period_of_work,
  ].join('|')
}

function invoiceLineCompareKey(
  line: RawInvoiceLineRow | InvoiceResponse['lines'][number],
  bucket: AggregateLine['bucket'],
): string {
  return [
    bucket,
    line.billing_title_id ?? '',
    line.grade_id ?? '',
    line.hour_class ?? '',
    line.non_labor_item_id ?? '',
    comparableRate(line.unit_rate),
    line.uom,
    line.period_of_work,
  ].join('|')
}

function sameDecimal(left: string, right: string): boolean {
  return new Dec(left).toString() === new Dec(right).toString()
}

function draftMatchesAggregation(
  draft: InvoiceResponse,
  aggregation: Aggregation,
  contract: ContractDbRow,
): boolean {
  if (draft.invoice.tax_rate === null || !sameDecimal(draft.invoice.tax_rate, contract.tax_rate)) {
    return false
  }
  if (draft.invoice.currency !== contract.currency) return false
  if (draft.invoice.line_row_count !== aggregation.lineRowCount) return false
  if (!sameDecimal(draft.invoice.subtotal_labor, aggregation.subtotalLabor)) return false
  if (!sameDecimal(draft.invoice.subtotal_non_labor, aggregation.subtotalNonLabor)) return false
  if (!sameDecimal(draft.invoice.subtotal_adjustments, aggregation.subtotalAdjustments)) return false
  if (!sameDecimal(draft.invoice.total, aggregation.total)) return false
  if (!sameDecimal(draft.invoice.tax, aggregation.tax)) return false
  if (!sameDecimal(draft.invoice.grand_total, aggregation.grand_total)) return false
  if (draft.lines.length !== aggregation.lines.length) return false

  const remaining = [...aggregation.lines]
  for (const actual of draft.lines) {
    const actualIndex = remaining.findIndex((expected) => {
      if (aggregateLineCompareKey(expected) !== invoiceLineCompareKey(actual, expected.bucket)) {
        return false
      }
      return expected.quantity_seconds === actual.quantity_seconds
        && (expected.quantity === null
          ? actual.quantity === null
          : actual.quantity !== null && sameDecimal(expected.quantity, actual.quantity))
        && sameDecimal(expected.amount, actual.amount)
        && expected.source_line_count === actual.source_line_count
    })
    if (actualIndex < 0) return false
    remaining.splice(actualIndex, 1)
  }
  return remaining.length === 0
}

async function assertNoOpenCorrections(
  tx: Tx,
  invoiceId: string,
  legalEntityId: string,
): Promise<void> {
  const { rows } = await tx.query<{ id: string; source: string; status: string }>(
    `SELECT bc.id, 'billing_correction' AS source, bc.status
       FROM billing_correction bc
       JOIN billing_line bl ON bl.id = bc.original_billing_line_id
      WHERE bl.invoice_id = $1
        AND bc.legal_entity_id = $2
        AND bc.status NOT IN ('applied', 'void')
      UNION ALL
     SELECT cn.id, 'credit_note' AS source, cn.status
       FROM credit_note cn
      WHERE cn.invoice_id = $1
        AND cn.legal_entity_id = $2
        AND cn.purpose = 'correction'
        AND cn.status IN ('draft', 'pending_second_approval', 'approved')
      UNION ALL
     SELECT bc.id, 'billing_correction' AS source, bc.status
       FROM billing_correction bc
      WHERE bc.target_invoice_id = $1
        AND bc.legal_entity_id = $2
        AND bc.status NOT IN ('applied', 'void')
      UNION ALL
     SELECT bc.id, 'billing_correction' AS source, bc.status
       FROM billing_correction bc
       JOIN credit_note cn ON cn.id = bc.target_credit_note_id
      WHERE cn.invoice_id = $1
        AND cn.legal_entity_id = $2
        AND bc.status NOT IN ('applied', 'void')
      LIMIT 1`,
    [invoiceId, legalEntityId],
  )
  const row = rows[0]
  if (!row) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'للفواتير تصحيح مفتوح — أغلق التصحيح قبل الاستبدال',
    messageEn: 'the invoice has an open correction; close it before superseding',
    details: {
      invoice_id: invoiceId,
      correction_id: row.id,
      correction_source: row.source,
      correction_status: row.status,
      reason: 'open_correction',
    },
  })
}

export async function nextDocumentNumber(
  tx: Tx,
  legalEntityId: string,
  docKind: 'invoice' | 'credit_note',
  year: string,
  prefix: 'INV' | 'CN',
): Promise<string> {
  await tx.query(
    `INSERT INTO document_number_sequence (legal_entity_id, doc_kind, year, next)
     VALUES ($1, $2, $3::integer, 1)
     ON CONFLICT (legal_entity_id, doc_kind, year) DO NOTHING`,
    [legalEntityId, docKind, year],
  )
  const { rows } = await tx.query<{ next: number }>(
    `SELECT next FROM document_number_sequence
      WHERE legal_entity_id = $1 AND doc_kind = $2 AND year = $3::integer
      FOR UPDATE`,
    [legalEntityId, docKind, year],
  )
  const sequence = rows[0]
  if (!sequence) throw new Error('document number sequence ' + docKind + '/' + year + ' does not exist')
  await tx.query(
    `UPDATE document_number_sequence
        SET next = next + 1
      WHERE legal_entity_id = $1 AND doc_kind = $2 AND year = $3::integer`,
    [legalEntityId, docKind, year],
  )
  return prefix + '-' + year + '-' + String(sequence.next).padStart(4, '0')
}

async function resolveTemplateId(
  runner: Queryable,
  requestedTemplateId: string | null | undefined,
  contractTemplateId: string | null,
  contractId: string,
  period: string,
  legalEntityId: string,
): Promise<string | null> {
  const explicit = requestedTemplateId !== undefined
  const templateId = explicit ? requestedTemplateId : contractTemplateId
  if (templateId === null || templateId === undefined) return null
  const { rows } = await runner.query<{
    id: string
    in_force: boolean
    applies_to_contract: boolean
  }>(
    `SELECT t.id,
        (t.valid_from < ($4::date + INTERVAL '1 month')
         AND (t.valid_to IS NULL OR t.valid_to > $4::date)) AS in_force,
        (t.commercial_contract_id IS NULL OR t.commercial_contract_id = $3) AS applies_to_contract
       FROM invoice_template t
      WHERE t.id = $1
        AND t.legal_entity_id = $2`,
    [templateId, legalEntityId, contractId, period + '-01'],
  )
  const row = rows[0]
  if (!row) {
    if (explicit) throw resourceNotFound('invoice template', templateId)
    return null
  }
  if (row.in_force && row.applies_to_contract) return row.id
  if (explicit) throw resourceNotInForce('invoice template', templateId, period)
  return null
}

type InvoiceLayout = ReturnType<typeof invoiceTemplateLayoutSchema.parse>

function invoiceBasisUnavailable(contract: ContractDbRow): DomainError {
  return new DomainError({
    // The contracts package has no phase-7-specific basis code yet. Keep this a named,
    // structured 409 in the closed error union until that package owns one.
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: `أساس الفاتورة ${contract.billing_invoice_basis} غير مدعوم — لا توجد مجاميع كشف موقّع مسجّلة`,
    messageEn:
      `billing invoice basis '${contract.billing_invoice_basis}' is unavailable: ` +
      'no signed-sheet totals are recorded',
    details: {
      commercial_contract_id: contract.id,
      billing_invoice_basis: contract.billing_invoice_basis,
      reason: 'signed_sheet_totals_not_recorded',
    },
  })
}

function assertComputedBasis(contract: ContractDbRow): void {
  if (contract.billing_invoice_basis !== 'computed') throw invoiceBasisUnavailable(contract)
}

function invoiceScopeConflict(
  contractId: string,
  period: string,
  requestedWorkPackageId: string | null,
  existingWorkPackageId: string | null,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'لا يمكن إنشاء فاتورة شاملة مع فاتورة لحزمة عمل في الفترة نفسها أو العكس',
    messageEn:
      'a whole-contract invoice and a per-work-package invoice cannot both be live for the same period',
    details: {
      commercial_contract_id: contractId,
      period,
      requested_work_package_id: requestedWorkPackageId,
      existing_work_package_id: existingWorkPackageId,
      reason: 'invoice_scope_overlap',
    },
  })
}

async function assertDraftScopeAvailable(
  tx: Tx,
  args: {
    contractId: string
    period: string
    workPackageId: string | null
    legalEntityId: string
  },
): Promise<void> {
  // Lock the contract so two opposite-scope drafts cannot pass this application-level
  // cross-NULL check concurrently; the DDL's unique index only sees exact scopes.
  await tx.query(
    'SELECT id FROM commercial_contract WHERE id = $1 AND legal_entity_id = $2 FOR UPDATE',
    [args.contractId, args.legalEntityId],
  )
  const { rows } = await tx.query<{ work_package_id: string | null }>(
    `SELECT work_package_id FROM invoice
       WHERE legal_entity_id = $1
         AND commercial_contract_id = $2
         AND period = $3
         AND status IN ('draft', 'issued', 'credited')
       FOR UPDATE`,
    [args.legalEntityId, args.contractId, args.period],
  )
  const conflicting = rows.find((row) => (args.workPackageId === null) !== (row.work_package_id === null))
  if (conflicting) {
    throw invoiceScopeConflict(
      args.contractId,
      args.period,
      args.workPackageId,
      conflicting.work_package_id,
    )
  }
}

async function loadTemplateLayout(
  runner: Queryable,
  templateId: string | null,
  legalEntityId: string,
): Promise<InvoiceLayout> {
  if (templateId === null) return invoiceTemplateLayoutSchema.parse({})
  const { rows } = await runner.query<{ layout: unknown }>(
    'SELECT t.layout FROM invoice_template t WHERE t.id = $1 AND t.legal_entity_id = $2',
    [templateId, legalEntityId],
  )
  return invoiceTemplateLayoutSchema.parse(rows[0]?.layout ?? {})
}

function presentationGroupKey(line: AggregateLine, grouping: InvoiceLayout['grouping']): string {
  const subject = [
    line.bucket,
    line.non_labor_item_id ?? '',
    line.billing_title_id ?? '',
    line.grade_id ?? '',
  ].join('|')
  return grouping === 'by_title' ? subject : subject + '|' + line.hour_class
}

function applyPresentationGrouping(aggregation: Aggregation, layout: InvoiceLayout): Aggregation {
  const lines = [...aggregation.lines].toSorted((left, right) => {
    const leftKey = [
      presentationGroupKey(left, layout.grouping),
      left.unit_rate,
      left.period_of_work,
      left.uom,
    ].join('|')
    const rightKey = [
      presentationGroupKey(right, layout.grouping),
      right.unit_rate,
      right.period_of_work,
      right.uom,
    ].join('|')
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
  })
  return { ...aggregation, lines }
}

async function aggregateDraftScope(
  tx: Tx,
  input: InvoicePreviewRequest,
  contract: ContractDbRow,
  invoiceId: string | null = null,
  supersedesInvoiceId: string | null = null,
): Promise<{ sourceRows: SourceDbRow[]; templateId: string | null; aggregation: Aggregation }> {
  await assertWorkPackage(tx, input.work_package_id, contract, input.period, contract.legal_entity_id)
  const sourceRows = await loadSourceRows(tx, {
    commercialContractId: input.commercial_contract_id,
    period: input.period,
    workPackageId: input.work_package_id,
    legalEntityId: contract.legal_entity_id,
    invoiceId,
    supersedesInvoiceId,
  })
  const templateId = await resolveTemplateId(
    tx,
    input.template_id,
    contract.invoice_template_id,
    contract.id,
    input.period,
    contract.legal_entity_id,
  )
  const layout = await loadTemplateLayout(tx, templateId, contract.legal_entity_id)
  return {
    sourceRows,
    templateId,
    aggregation: applyPresentationGrouping(aggregateRows(sourceRows, contract.tax_rate), layout),
  }
}

/** A next-period draft becomes the document that owns waiting correction lines. */
async function claimWaitingCorrections(
  tx: Tx,
  args: {
    invoiceId: string
    commercialContractId: string
    workPackageId: string | null
    period: string
    legalEntityId: string
  },
): Promise<number> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT bc.id
       FROM billing_correction bc
      WHERE bc.legal_entity_id = $1
        AND bc.commercial_contract_id = $2
        AND bc.work_package_id IS NOT DISTINCT FROM $3::text
        AND bc.period_of_work < $4
        AND bc.policy_applied = 'next_period_adjustment'
        AND bc.status = 'routed'
        AND bc.target_invoice_id IS NULL
        AND bc.target_credit_note_id IS NULL
      ORDER BY bc.period_of_work, bc.id
      FOR UPDATE`,
    [
      args.legalEntityId,
      args.commercialContractId,
      args.workPackageId,
      args.period,
    ],
  )
  let claimed = 0
  for (const correction of rows) {
    const result = await tx.query(
      `UPDATE billing_correction
          SET target_invoice_id = $2
        WHERE id = $1 AND legal_entity_id = $3 AND target_invoice_id IS NULL`,
      [correction.id, args.invoiceId, args.legalEntityId],
    )
    if (result.rowCount !== 1) continue
    await tx.query(
      `UPDATE billing_line
          SET invoice_id = $2
        WHERE billing_correction_id = $1
          AND legal_entity_id = $3
          AND status = 'draft'
          AND invoice_id IS NULL`,
      [correction.id, args.invoiceId, args.legalEntityId],
    )
    claimed += 1
  }
  return claimed
}

async function lockPendingSupersede(
  tx: Tx,
  invoiceId: string,
  legalEntityId: string,
): Promise<CreditNoteDbRow> {
  const { rows } = await tx.query<CreditNoteDbRow>(
    'SELECT cn.* FROM credit_note cn ' +
      'WHERE cn.invoice_id = $1 AND cn.legal_entity_id = $2 ' +
      "AND cn.purpose = 'supersede' AND cn.status <> 'void' " +
      'ORDER BY cn.prepared_at DESC, cn.id DESC LIMIT 1 FOR UPDATE',
    [invoiceId, legalEntityId],
  )
  const row = rows[0]
  if (!row) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 409,
      messageAr: 'لا يوجد طلب استبدال مفتوح',
      messageEn: 'there is no open supersede request for this invoice',
      details: { invoice_id: invoiceId },
    })
  }
  return row
}

async function insertAdjustmentBillingLine(
  tx: Tx,
  original: SourceDbRow,
  args: {
    id: string
    amountSign: -1 | 1
    invoiceId: string | null
    creditNoteId: string | null
    status: 'draft' | 'invoiced'
  },
): Promise<void> {
  const signed = (value: string | null): string | null => {
    if (value === null) return null
    return args.amountSign === 1 ? value : negative(value)
  }
  const signedSeconds = original.quantity_seconds === null
    ? null
    : args.amountSign === 1
      ? original.quantity_seconds
      : integerSeconds(new Dec(String(original.quantity_seconds)).neg())
  await tx.query(
    'INSERT INTO billing_line ' +
      '(id, legal_entity_id, source_kind, attendance_record_id, billing_classification_id, person_id, ' +
      'employment_contract_id, entry_date, period_of_work, work_package_id, commercial_contract_id, ' +
      'department_id, billing_title_id, billing_title_override_reason, grade_id, hour_class, classification_source, quantity_seconds, ' +
      'quantity, uom, unit_rate, rate_source, price_list_item_id, non_labor_usage_id, exact_amount, ' +
      'amount, billable, hold_reason, invoice_id, adjusts_billing_line_id, credit_note_id, status, ' +
      'trace_id, run_id, billing_correction_id, carried_correction_id, approval_instance_id, approved_fingerprint) ' +
      "VALUES ($1, $2, 'adjustment', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, " +
      '$17, $18, $19, $20, $21, $22, $23, $24, $25, true, NULL, $26, $27, $28, $29, $30, $31, NULL, $32, $33, $34)',
    [
      args.id,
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
      original.billing_title_override_reason,
      original.grade_id,
      original.hour_class,
      original.classification_source,
      signedSeconds,
      signed(original.quantity),
      original.uom,
      original.unit_rate,
      original.rate_source,
      original.price_list_item_id,
      original.non_labor_usage_id,
      signed(original.exact_amount ?? original.amount),
      signed(original.amount),
      args.invoiceId,
      original.id,
      args.creditNoteId,
      args.status,
      original.trace_id,
      original.run_id,
      original.billing_correction_id ?? original.carried_correction_id,
      original.approval_instance_id,
      original.approved_fingerprint,
    ],
  )
}

type PreviewBlockerKind = InvoicePreviewResponse['blockers'][number]

function previewBlocker(
  kind: PreviewBlockerKind['kind'],
  messageAr: string,
  count?: number,
  reasonCounts?: AttendanceApprovalReasonCounts,
): PreviewBlockerKind {
  return {
    kind,
    message_ar: messageAr,
    ...(count === undefined ? {} : { count }),
    ...(reasonCounts === undefined ? {} : { reason_counts: reasonCounts }),
  }
}

async function buildPreview(
  tx: Tx,
  input: InvoicePreviewRequest,
  ctx: IamScopeContext,
): Promise<{ contract: ContractDbRow; sourceRows: SourceDbRow[]; aggregation: Aggregation; blockers: PreviewBlockerKind[] }> {
  const contract = await loadContractForRead(tx, input, ctx)
  assertComputedBasis(contract)
  const { sourceRows, aggregation } = await aggregateDraftScope(tx, input, contract)
  const blockers: PreviewBlockerKind[] = []
  const heldRows = sourceRows.filter((row) => row.status === 'held')
  if (heldRows.length > 0) {
    blockers.push(previewBlocker(
      'held_lines',
      'توجد بنود محتجزة لم تُحل بعد',
      heldRows.length,
    ))
  }
  const openQueueItems = await loadOpenQueueItems(tx, sourceRows)
  if (openQueueItems.length > 0) {
    blockers.push(previewBlocker(
      'open_queue_items',
      'توجد عناصر مراجعة مفتوحة على السجلات المصدرية',
      openQueueItems.length,
    ))
  }
  const approvals = await attendanceApprovalCheck(tx, sourceRows, {
    commercialContractId: input.commercial_contract_id,
    workPackageId: input.work_package_id,
    period: input.period,
    legalEntityId: contract.legal_entity_id,
  })
  if (approvals.outstanding.length > 0) {
    blockers.push(previewBlocker(
      'approval_chain_incomplete',
      'اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية',
      approvals.outstanding.length,
      approvals.reasonCounts,
    ))
  }
  if (approvals.changedSinceBillingRun > 0) {
    blockers.push(previewBlocker(
      'changed_since_billing_run',
      'تغيّر الكشف بعد تشغيل الفوترة — أعِد تشغيل الفوترة',
      approvals.changedSinceBillingRun,
    ))
  }
  if (aggregation.lines.length === 0) {
    blockers.push(previewBlocker('no_lines', 'لا توجد بنود قابلة للفوترة'))
  }
  return { contract, sourceRows, aggregation, blockers }
}

function previewResponse(aggregation: Aggregation, blockers: readonly PreviewBlockerKind[]): InvoicePreviewResponse {
  return invoicePreviewResponseSchema.parse({
    lines: aggregation.lines.map(previewLine),
    subtotals: {
      labor: aggregation.subtotalLabor,
      non_labor: aggregation.subtotalNonLabor,
      adjustments: aggregation.subtotalAdjustments,
    },
    tax: aggregation.tax,
    grand_total: aggregation.grand_total,
    line_row_count: aggregation.lineRowCount,
    blockers: [...blockers],
  })
}

function invoiceFilterClauses(query: InvoicesListQuery, values: unknown[]): string[] {
  const clauses: string[] = []
  if (query.client !== undefined) {
    values.push(query.client)
    clauses.push('i.client_id = $' + values.length)
  }
  if (query.contract !== undefined) {
    values.push(query.contract)
    clauses.push('i.commercial_contract_id = $' + values.length)
  }
  if (query.package !== undefined) {
    values.push(query.package)
    clauses.push('i.work_package_id = $' + values.length)
  }
  if (query.period !== undefined) {
    values.push(query.period)
    clauses.push('i.period = $' + values.length)
  }
  if (query.status !== undefined) {
    values.push(query.status)
    clauses.push('i.status = $' + values.length)
  }
  return clauses
}

function htmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;')
}

type InvoiceRenderLine = Pick<InvoicePreviewResponse['lines'][number],
  | 'billing_title_id'
  | 'grade_id'
  | 'hour_class'
  | 'non_labor_item_id'
  | 'description_ar'
  | 'quantity_seconds'
  | 'quantity'
  | 'uom'
  | 'unit_rate'
  | 'amount'
  | 'period_of_work'
  | 'source_line_count'
>

type InvoiceRenderDocument = {
  id: string
  number: string | null
  total: string
  tax: string
  grand_total: string
  lines: readonly InvoiceRenderLine[]
}

function displayHours(line: InvoiceRenderLine): string {
  if (line.uom !== 'hour' || line.quantity_seconds === null) return line.quantity ?? ''
  return new Dec(String(line.quantity_seconds)).div(new Dec('3600')).toString()
}

function renderGroupKey(line: InvoiceRenderLine, grouping: InvoiceLayout['grouping']): string {
  const title = [line.non_labor_item_id ?? '', line.billing_title_id ?? '', line.grade_id ?? ''].join('|')
  return grouping === 'by_title' ? title : title + '|' + (line.hour_class ?? '')
}

function renderInvoiceHtml(
  document: InvoiceRenderDocument,
  layout: InvoiceLayout,
): string {
  const columns = layout.columns.length > 0
    ? layout.columns
    : ['description_ar', 'hour_class', 'quantity', 'unit_rate', 'amount']
  const sectionTitle = layout.sections.map((section) => section.title_ar).join(' · ')
  const header = sectionTitle === '' ? 'فاتورة' : sectionTitle
  const grouped = new Map<string, InvoiceRenderLine[]>()
  for (const line of document.lines) {
    const key = renderGroupKey(line, layout.grouping)
    const group = grouped.get(key)
    if (group) group.push(line)
    else grouped.set(key, [line])
  }
  const rows = [...grouped.entries()].map(([key, lines]) => {
    const rendered = lines.map((line) => {
      const cells = columns.map((column) => {
        const value = column === 'description_ar'
          ? line.description_ar
          : column === 'quantity'
            ? displayHours(line)
            : column === 'unit_rate'
              ? line.unit_rate
              : column === 'amount'
                ? line.amount
                : column === 'hour_class'
                  ? (line.hour_class ?? '')
                  : ''
        return '<td>' + htmlEscape(String(value)) + '</td>'
      }).join('')
      return '<tr>' + cells + '</tr>'
    }).join('')
    return '<tbody data-group-key="' + htmlEscape(key) + '">' + rendered + '</tbody>'
  }).join('')
  const footer = layout.footer_text === null ? '' : '<footer>' + htmlEscape(layout.footer_text) + '</footer>'
  return '<!doctype html><html lang="' + htmlEscape(layout.language) + '"><head>' +
    '<meta charset="utf-8"><title>' + htmlEscape(header) + '</title>' +
    '</head><body><h1>' + htmlEscape(header) + '</h1>' +
    '<p>' + htmlEscape(document.number ?? document.id) + '</p>' +
    '<table data-grouping="' + htmlEscape(layout.grouping) + '"><thead><tr>' +
    columns.map((column) => '<th>' + htmlEscape(column) + '</th>').join('') +
    '</tr></thead>' + rows + '</table>' +
    '<p>الإجمالي: ' + htmlEscape(document.total) +
    ' · الضريبة: ' + htmlEscape(document.tax) +
    ' · الإجمالي النهائي: ' + htmlEscape(document.grand_total) + '</p>' +
    footer + '</body></html>'
}

function liveRenderDocument(response: InvoiceResponse): InvoiceRenderDocument {
  return {
    id: response.invoice.id,
    number: response.invoice.number,
    total: response.invoice.total,
    tax: response.invoice.tax,
    grand_total: response.invoice.grand_total,
    lines: response.lines,
  }
}

function snapshotRenderDocument(
  response: InvoiceResponse,
): { document: InvoiceRenderDocument; layout: InvoiceLayout } | null {
  const snapshot = response.invoice.issued_snapshot
  if (snapshot === null) return null
  const rawLines = snapshot.lines
  if (!Array.isArray(rawLines)) throw new Error('issued invoice snapshot has no lines')
  const number = snapshot.number
  const total = snapshot.total
  const tax = snapshot.tax
  const grandTotalValue = snapshot.grand_total
  if (
    typeof number !== 'string'
    || typeof total !== 'string'
    || typeof tax !== 'string'
    || typeof grandTotalValue !== 'string'
  ) {
    throw new Error('issued invoice snapshot is missing its document figures')
  }
  return {
    document: {
      id: response.invoice.id,
      number,
      total,
      tax,
      grand_total: grandTotalValue,
      lines: rawLines.map((line) => invoicePreviewLineSchema.parse(line)),
    },
    layout: invoiceTemplateLayoutSchema.parse(snapshot.template_layout ?? {}),
  }
}

async function insertDraftInvoice(
  tx: Tx,
  args: {
    id: string
    contract: ContractDbRow
    workPackageId: string | null
    period: string
    templateId: string | null
    aggregation: Aggregation
    createdBy: string
    supersedesInvoiceId?: string | null
  },
): Promise<void> {
  await tx.query(
    'INSERT INTO invoice ' +
      '(id, legal_entity_id, client_id, commercial_contract_id, work_package_id, period, template_id, ' +
      'status, subtotal_labor, subtotal_non_labor, subtotal_adjustments, total, tax_rate, tax, currency, ' +
      'grand_total, supersedes_invoice_id, line_row_count, created_by) ' +
      "VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)",
    [
      args.id,
      args.contract.legal_entity_id,
      args.contract.client_id,
      args.contract.id,
      args.workPackageId,
      args.period,
      args.templateId,
      args.aggregation.subtotalLabor,
      args.aggregation.subtotalNonLabor,
      args.aggregation.subtotalAdjustments,
      args.aggregation.total,
      args.contract.tax_rate,
      args.aggregation.tax,
      args.contract.currency,
      args.aggregation.grand_total,
      args.supersedesInvoiceId ?? null,
      args.aggregation.lineRowCount,
      args.createdBy,
    ],
  )
  await insertInvoiceLines(tx, args.id, args.contract.legal_entity_id, args.aggregation.lines)
}

function invoiceInputFromRow(row: RawInvoiceRow): InvoicePreviewRequest {
  return {
    commercial_contract_id: row.commercial_contract_id,
    work_package_id: row.work_package_id,
    period: row.period,
    template_id: row.template_id,
  }
}

function issueContext(ctx: WriteContext, input: InvoiceIssueRequest): WriteContext {
  return input.reason === undefined ? ctx : { ...ctx, reason: input.reason }
}

async function lockInvoice(
  tx: Tx,
  invoiceId: string,
  legalEntityId?: string,
): Promise<RawInvoiceRow> {
  const values: unknown[] = [invoiceId]
  const entityClause = legalEntityId === undefined ? '' : ' AND i.legal_entity_id = $2'
  if (legalEntityId !== undefined) values.push(legalEntityId)
  const { rows } = await tx.query<RawInvoiceRow>(
    'SELECT i.* FROM invoice i WHERE i.id = $1' + entityClause + ' FOR UPDATE',
    values,
  )
  const row = rows[0]
  if (!row) throw resourceNotFound('invoice', invoiceId)
  return row
}

async function updateInvoiceAmounts(
  tx: Tx,
  invoiceId: string,
  aggregation: Aggregation,
  taxRate: string,
  currency: string,
): Promise<void> {
  await tx.query(
    'UPDATE invoice SET subtotal_labor = $2, subtotal_non_labor = $3, subtotal_adjustments = $4, ' +
      'total = $5, tax_rate = $6, tax = $7, currency = $8, grand_total = $9, line_row_count = $10 ' +
      'WHERE id = $1',
    [
      invoiceId,
      aggregation.subtotalLabor,
      aggregation.subtotalNonLabor,
      aggregation.subtotalAdjustments,
      aggregation.total,
      taxRate,
      aggregation.tax,
      currency,
      aggregation.grand_total,
      aggregation.lineRowCount,
    ],
  )
}

export class PgInvoiceService implements InvoiceService {
  async preview(input: InvoicePreviewRequest, ctx: IamScopeContext): Promise<InvoicePreviewResponse> {
    return inTransaction(async (tx) => {
      const { aggregation, blockers } = await buildPreview(tx, input, ctx)
      return previewResponse(aggregation, blockers)
    })
  }

  async createDraft(input: InvoiceCreateRequest, ctx: WriteContext): Promise<InvoiceResponse> {
    return inTransaction(async (tx) => {
      try {
        const contract = await loadContractForWrite(tx, input, legalEntityOf(ctx))
        assertComputedBasis(contract)
        await assertDraftScopeAvailable(tx, {
          contractId: contract.id,
          period: input.period,
          workPackageId: input.work_package_id ?? null,
          legalEntityId: contract.legal_entity_id,
        })
        const invoiceId = ulid()
        const initial = await aggregateDraftScope(tx, input, contract, invoiceId)
        await insertDraftInvoice(tx, {
          id: invoiceId,
          contract,
          workPackageId: input.work_package_id ?? null,
          period: input.period,
          templateId: initial.templateId,
          aggregation: initial.aggregation,
          createdBy: ctx.actorId,
        })
        const claimedCorrections = await claimWaitingCorrections(tx, {
          invoiceId,
          commercialContractId: contract.id,
          workPackageId: input.work_package_id ?? null,
          period: input.period,
          legalEntityId: contract.legal_entity_id,
        })
        if (claimedCorrections === 0 && initial.aggregation.lines.length === 0) {
          throw nothingToInvoiceError(contract.id, input.period)
        }
        if (claimedCorrections > 0) {
          const { aggregation } = await aggregateDraftScope(tx, input, contract, invoiceId)
          if (aggregation.lines.length === 0) {
            throw nothingToInvoiceError(contract.id, input.period)
          }
          await replaceDraftInvoiceLines(tx, invoiceId, contract.legal_entity_id, aggregation)
          await updateInvoiceAmounts(tx, invoiceId, aggregation, contract.tax_rate, contract.currency)
        }
        const response = await loadInvoiceResponse(tx, invoiceId, contract.legal_entity_id)
        await auditInvoice(ctx, invoiceId, 'create', response.invoice as unknown as Record<string, unknown>)
        return response
      } catch (error) {
        mapScopeConflict(error, input.commercial_contract_id)
      }
    })
  }

  async regenerate(invoiceId: string, ctx: WriteContext): Promise<InvoiceResponse> {
    return inTransaction(async (tx) => {
      try {
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        if (invoice.status !== 'draft') {
          throw new InvoiceImmutable({ invoiceId, status: invoice.status })
        }
        const contract = await loadContractForWrite(tx, invoiceInputFromRow(invoice), legalEntityOf(ctx))
        assertComputedBasis(contract)
        const { aggregation } = await aggregateDraftScope(
          tx,
          invoiceInputFromRow(invoice),
          contract,
          invoiceId,
          invoice.supersedes_invoice_id,
        )
        await replaceDraftInvoiceLines(tx, invoiceId, contract.legal_entity_id, aggregation)
        await updateInvoiceAmounts(tx, invoiceId, aggregation, contract.tax_rate, contract.currency)
        const response = await loadInvoiceResponse(tx, invoiceId, contract.legal_entity_id)
        await auditInvoice(ctx, invoiceId, 'update', response.invoice as unknown as Record<string, unknown>)
        return response
      } catch (error) {
        mapInvoiceWriteError(error, invoiceId)
      }
    })
  }

  async issue(invoiceId: string, input: InvoiceIssueRequest, ctx: WriteContext): Promise<InvoiceResponse> {
    return inTransaction(async (tx) => {
      try {
        // Take the same contract-period lock as billing runs before locking the
        // invoice row.  This is the C3 ordering: learn the key with an unlocked
        // read, then serialize invoice issue against setBillable/title-override
        // and overlapping run writes before any row lock is held.
        const lockTarget = await tx.query<{ legal_entity_id: string; commercial_contract_id: string; period: string }>(
          `SELECT legal_entity_id, commercial_contract_id, trim(period) AS period
             FROM invoice
            WHERE id = $1
              AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
          [invoiceId, legalEntityOf(ctx)],
        )
        if (lockTarget.rows[0]) {
          await lockBillingContractPeriod(
            tx,
            lockTarget.rows[0].legal_entity_id,
            lockTarget.rows[0].commercial_contract_id,
            lockTarget.rows[0].period,
          )
        }
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        // `invoice` is re-read and locked after the advisory lock; a missing or
        // cross-tenant invoice still follows lockInvoice's normal 404 path.
        if (invoice.status !== 'draft') {
          throw new InvoiceImmutable({ invoiceId, status: invoice.status })
        }
        const contract = await loadContractForWrite(tx, invoiceInputFromRow(invoice), legalEntityOf(ctx))
        assertComputedBasis(contract)
        const sourceRows = await loadSourceRows(tx, {
          commercialContractId: invoice.commercial_contract_id,
          period: invoice.period,
          workPackageId: invoice.work_package_id,
          legalEntityId: contract.legal_entity_id,
          invoiceId,
          supersedesInvoiceId: invoice.supersedes_invoice_id,
          forUpdate: true,
        })
        const overlapDays = await readCrossContractOverlapBlocksForRecords(
          tx,
          contract.legal_entity_id,
          sourceRows
            .map((row) => row.attendance_record_id)
            .filter((id): id is string => id !== null),
        )
        const heldRows = sourceRows.filter((row) => row.status === 'held')
        const openQueueItems = await loadOpenQueueItems(tx, sourceRows)
        const approvals = await attendanceApprovalCheck(tx, sourceRows, {
          commercialContractId: invoice.commercial_contract_id,
          workPackageId: invoice.work_package_id,
          period: invoice.period,
          legalEntityId: contract.legal_entity_id,
        })
        if (overlapDays.length > 0) {
          const additionalBlockers: NonNullable<CrossContractOverlapDetails['additional_blockers']> = []
          if (heldRows.length > 0) {
            const error = new HeldLines({
              count: heldRows.length,
              holdReasons: [...new Set(heldRows.map((row) => row.hold_reason).filter((value): value is string => value !== null))],
              invoiceId,
            })
            additionalBlockers.push({ code: error.code, details: error.details })
          }
          if (openQueueItems.length > 0) {
            const error = new OpenQueueItems({
              count: openQueueItems.length,
              kinds: [...new Set(openQueueItems.map((item) => item.kind))],
              invoiceId,
            })
            additionalBlockers.push({ code: error.code, details: error.details })
          }
          if (approvals.outstanding.length > 0) {
            const error = new ApprovalChainIncomplete({
              count: approvals.outstanding.length,
              reasonCounts: approvals.reasonCounts,
              invoiceId,
            })
            additionalBlockers.push({ code: error.code, details: error.details })
          }
          if (approvals.changedSinceBillingRun > 0) {
            const error = new BillingApprovalBasisChanged({
              count: approvals.changedSinceBillingRun,
              invoiceId,
            })
            additionalBlockers.push({ code: error.code, details: error.details })
          }
          const details: CrossContractOverlapDetails = {
            operation: 'invoice_issue',
            person_days: overlapDays,
            ...(additionalBlockers.length > 0 ? { additional_blockers: additionalBlockers } : {}),
          }
          throw new CrossContractOverlapUnresolved(details)
        }
        if (heldRows.length > 0) {
          throw new HeldLines({
            count: heldRows.length,
            holdReasons: [...new Set(heldRows.map((row) => row.hold_reason).filter((value): value is string => value !== null))],
            invoiceId,
          })
        }
        if (openQueueItems.length > 0) {
          throw new OpenQueueItems({
            count: openQueueItems.length,
            kinds: [...new Set(openQueueItems.map((item) => item.kind))],
            invoiceId,
          })
        }
        if (approvals.outstanding.length > 0) {
          throw new ApprovalChainIncomplete({
            count: approvals.outstanding.length,
            reasonCounts: approvals.reasonCounts,
            invoiceId,
          })
        }
        if (approvals.changedSinceBillingRun > 0) {
          throw new BillingApprovalBasisChanged({
            count: approvals.changedSinceBillingRun,
            invoiceId,
          })
        }
        const templateLayout = await loadTemplateLayout(tx, invoice.template_id, contract.legal_entity_id)
        const aggregation = applyPresentationGrouping(
          aggregateRows(sourceRows, contract.tax_rate),
          templateLayout,
        )
        if (aggregation.lines.length === 0) {
          throw nothingToInvoiceError(contract.id, invoice.period, invoiceId)
        }
        const draft = await loadInvoiceResponse(tx, invoiceId, contract.legal_entity_id)
        if (!draftMatchesAggregation(draft, aggregation, contract)) {
          throw draftStaleError(invoiceId)
        }
        const eligibleRows = sourceRows.filter(eligible)
        const issuedClock = await tx.query<{ issued_at: Date }>('SELECT now() AS issued_at')
        const issuedAt = issuedClock.rows[0]?.issued_at
        if (!issuedAt) throw new Error('issue clock did not return an issued_at instant')
        const issueYear = today(issuedAt).slice(0, 4)
        const number = await nextDocumentNumber(tx, contract.legal_entity_id, 'invoice', issueYear, 'INV')
        await tx.query(
          "UPDATE billing_line SET invoice_id = $2, status = 'invoiced' " +
            'WHERE legal_entity_id = $1 AND id = ANY($3::text[])',
          [contract.legal_entity_id, invoiceId, eligibleRows.map((row) => row.id)],
        )
        const correctionIds = [...new Set(
          eligibleRows
            .map((row) => row.billing_correction_id)
            .filter((value): value is string => value !== null),
        )]
        if (correctionIds.length > 0) {
          await tx.query(
            `UPDATE billing_correction
                SET status = 'applied'
              WHERE legal_entity_id = $1 AND id = ANY($2::text[])`,
            [contract.legal_entity_id, correctionIds],
          )
        }
        const effectiveCtx = issueContext(ctx, input)
        const issuedSnapshot = aggregationSnapshot(aggregation, {
          number,
          issuedAt,
          taxRate: contract.tax_rate,
          currency: contract.currency,
          templateId: invoice.template_id,
          templateLayout,
        })
        await tx.query(
          "UPDATE invoice SET status = 'issued', number = $2, issued_at = $5, issued_by = $3, " +
            'subtotal_labor = $6, subtotal_non_labor = $7, subtotal_adjustments = $8, ' +
            'total = $9, tax_rate = $10, tax = $11, currency = $12, grand_total = $13, ' +
            'line_row_count = $14, issued_snapshot = $4::jsonb ' +
            'WHERE id = $1',
          [
            invoiceId,
            number,
            ctx.actorId,
            JSON.stringify(issuedSnapshot),
            issuedAt,
            aggregation.subtotalLabor,
            aggregation.subtotalNonLabor,
            aggregation.subtotalAdjustments,
            aggregation.total,
            contract.tax_rate,
            aggregation.tax,
            contract.currency,
            aggregation.grand_total,
            aggregation.lineRowCount,
          ],
        )
        const response = await loadInvoiceResponse(tx, invoiceId, contract.legal_entity_id)
        await auditInvoice(
          effectiveCtx,
          invoiceId,
          'approve',
          response.invoice as unknown as Record<string, unknown>,
        )
        return response
      } catch (error) {
        mapInvoiceWriteError(error, invoiceId)
      }
    })
  }

  async cancel(invoiceId: string, input: InvoiceCancelRequest, ctx: WriteContext): Promise<InvoiceResponse> {
    return inTransaction(async (tx) => {
      try {
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        if (invoice.status !== 'draft') {
          throw new InvoiceImmutable({ invoiceId, status: invoice.status })
        }
        if (invoice.supersedes_invoice_id !== null) {
          throw new InvoiceImmutable({
            invoiceId,
            status: invoice.status,
            reason: 'replacement_draft_cannot_be_cancelled',
          })
        }
        const { rows: claimedCorrections } = await tx.query<{ id: string }>(
          `SELECT id FROM billing_correction
            WHERE legal_entity_id = $1 AND target_invoice_id = $2
              AND status = 'routed'
            FOR UPDATE`,
          [invoice.legal_entity_id, invoiceId],
        )
        for (const correction of claimedCorrections) {
          await tx.query(
            `UPDATE billing_correction
                SET target_invoice_id = NULL, policy_applied = 'next_period_adjustment'
              WHERE id = $1 AND legal_entity_id = $2`,
            [correction.id, invoice.legal_entity_id],
          )
          await tx.query(
            `UPDATE billing_line
                SET invoice_id = NULL
              WHERE billing_correction_id = $1
                AND legal_entity_id = $2
                AND status = 'draft'`,
            [correction.id, invoice.legal_entity_id],
          )
        }
        await tx.query(
          "UPDATE invoice SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), " +
            'cancel_reason_code_id = $3 WHERE id = $1',
          [invoiceId, ctx.actorId, input.reason_code_id],
        )
        const response = await loadInvoiceResponse(tx, invoiceId, legalEntityOf(ctx))
        await auditInvoice(
          ctx,
          invoiceId,
          'archive',
          response.invoice as unknown as Record<string, unknown>,
          null,
          input.reason_code_id,
        )
        return response
      } catch (error) {
        mapInvoiceWriteError(error, invoiceId)
      }
    })
  }

  async supersede(
    invoiceId: string,
    input: InvoiceSupersedeRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse> {
    return inTransaction(async (tx) => {
      try {
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        if (invoice.status !== 'issued') {
          throw new InvoiceImmutable({ invoiceId, status: invoice.status, reason: 'supersede requires an issued invoice' })
        }
        await assertNoOpenCorrections(tx, invoiceId, invoice.legal_entity_id)
        const creditNoteId = ulid()
        await tx.query(
          'INSERT INTO credit_note ' +
            '(id, legal_entity_id, invoice_id, status, purpose, reason_code_id, note, prepared_by, ' +
            'total, tax, currency, grand_total) ' +
            "VALUES ($1, $2, $3, 'pending_second_approval', 'supersede', $4, $5, $6, 0, 0, $7, 0)",
          [
            creditNoteId,
            invoice.legal_entity_id,
            invoiceId,
            input.reason_code_id,
            input.note ?? null,
            ctx.actorId,
            invoice.currency,
          ],
        )
        const creditNote = await loadCreditNote(tx, creditNoteId, invoice.legal_entity_id)
        await auditCreditNote(
          ctx,
          creditNoteId,
          'create',
          creditNote as unknown as Record<string, unknown>,
          creditNote.reason_code_id,
        )
        return {
          credit_note: mapCreditNoteRow(creditNote),
          replacement_invoice: null,
        }
      } catch (error) {
        mapSupersedeConflict(error, invoiceId)
      }
    })
  }

  async approveSupersede(
    invoiceId: string,
    input: InvoiceSupersedeDecisionRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse> {
    return inTransaction(async (tx) => {
      try {
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        if (invoice.status !== 'issued') {
          throw new InvoiceImmutable({ invoiceId, status: invoice.status, reason: 'supersede requires an issued invoice' })
        }
        await assertNoOpenCorrections(tx, invoiceId, invoice.legal_entity_id)
        const pending = await lockPendingSupersede(tx, invoiceId, invoice.legal_entity_id)
        if (pending.prepared_by === ctx.actorId) {
          throw new SecondApproverRequired({
            preparedBy: pending.prepared_by,
            approvedBy: ctx.actorId,
            creditNoteId: pending.id,
          })
        }
        const { rows: originalRows } = await tx.query<SourceDbRow>(
          sourceSelect() +
            " WHERE bl.invoice_id = $1 AND bl.legal_entity_id = $2 AND bl.status = 'invoiced'" +
            ' ORDER BY bl.id FOR UPDATE OF bl',
          [invoiceId, invoice.legal_entity_id],
        )
        const creditTotal = moneySum(originalRows.map((row) => negative(row.amount ?? '0')))
        const creditTax = taxAmount(creditTotal, invoice.tax_rate)
        const creditGrandTotal = grandTotal(creditTotal, creditTax)
        for (const original of originalRows) {
          const negativeLineId = ulid()
          await insertAdjustmentBillingLine(tx, original, {
            id: negativeLineId,
            amountSign: -1,
            invoiceId: null,
            creditNoteId: pending.id,
            status: 'invoiced',
          })
          await tx.query(
            'INSERT INTO credit_note_line ' +
              '(id, legal_entity_id, credit_note_id, billing_line_id, billing_title_id, hour_class, ' +
              'quantity_seconds, quantity, uom, unit_rate, amount, period_of_work) ' +
              'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
            [
              ulid(),
              invoice.legal_entity_id,
              pending.id,
              negativeLineId,
              original.billing_title_id,
              original.hour_class,
              original.quantity_seconds === null
                ? null
                : integerSeconds(new Dec(String(original.quantity_seconds)).neg()),
              original.quantity === null ? null : negative(original.quantity),
              original.uom,
              original.unit_rate,
              negative(original.amount ?? '0'),
              original.period_of_work,
            ],
          )
          const positiveLineId = ulid()
          await insertAdjustmentBillingLine(tx, original, {
            id: positiveLineId,
            amountSign: 1,
            invoiceId: null,
            creditNoteId: null,
            status: 'draft',
          })
        }
        const approvalClock = await tx.query<{ approved_at: Date }>('SELECT now() AS approved_at')
        const approvedAt = approvalClock.rows[0]?.approved_at
        if (!approvedAt) throw new Error('approval clock did not return an approved_at instant')
        const creditNumber = await nextDocumentNumber(
          tx,
          invoice.legal_entity_id,
          'credit_note',
          today(approvedAt).slice(0, 4),
          'CN',
        )
        await tx.query(
          "UPDATE credit_note SET status = 'issued', number = $2, approved_by = $3, approved_at = $7, " +
            'issued_at = $7, issued_by = $3, total = $4, tax = $5, grand_total = $6 ' +
            'WHERE id = $1',
          [pending.id, creditNumber, ctx.actorId, creditTotal, creditTax, creditGrandTotal, approvedAt],
        )
        const replacementId = ulid()
        await tx.query(
          "UPDATE invoice SET status = 'superseded', superseded_by_invoice_id = $2 WHERE id = $1",
          [invoiceId, replacementId],
        )
        const replacementContract = await loadContractForWrite(
          tx,
          invoiceInputFromRow(invoice),
          invoice.legal_entity_id,
        )
        assertComputedBasis(replacementContract)
        const { aggregation: replacementAggregation, templateId: replacementTemplateId } =
          await aggregateDraftScope(tx, invoiceInputFromRow(invoice), replacementContract, replacementId, invoiceId)
        await insertDraftInvoice(tx, {
          id: replacementId,
          contract: replacementContract,
          workPackageId: invoice.work_package_id,
          period: invoice.period,
          templateId: replacementTemplateId,
          aggregation: replacementAggregation,
          createdBy: ctx.actorId,
          supersedesInvoiceId: invoiceId,
        })
        const claimedCorrections = await claimWaitingCorrections(tx, {
          invoiceId: replacementId,
          commercialContractId: replacementContract.id,
          workPackageId: invoice.work_package_id,
          period: invoice.period,
          legalEntityId: invoice.legal_entity_id,
        })
        if (claimedCorrections > 0) {
          const { aggregation } = await aggregateDraftScope(
            tx,
            invoiceInputFromRow(invoice),
            replacementContract,
            replacementId,
            invoiceId,
          )
          await replaceDraftInvoiceLines(tx, replacementId, invoice.legal_entity_id, aggregation)
          await updateInvoiceAmounts(
            tx,
            replacementId,
            aggregation,
            replacementContract.tax_rate,
            replacementContract.currency,
          )
        }
        const replacement = await loadInvoiceResponse(tx, replacementId, invoice.legal_entity_id)
        const issuedNote = await loadCreditNote(tx, pending.id, invoice.legal_entity_id)
        const decisionContext = input.reason === undefined ? ctx : { ...ctx, reason: input.reason }
        await auditCreditNote(
          decisionContext,
          pending.id,
          'approve',
          issuedNote as unknown as Record<string, unknown>,
          issuedNote.reason_code_id,
        )
        await auditInvoice(
          decisionContext,
          invoiceId,
          'update',
          { legal_entity_id: invoice.legal_entity_id, status: 'superseded', superseded_by_invoice_id: replacementId },
        )
        return {
          credit_note: mapCreditNoteRow(issuedNote),
          replacement_invoice: replacement.invoice,
        }
      } catch (error) {
        mapSupersedeConflict(error, invoiceId)
      }
    })
  }

  async rejectSupersede(
    invoiceId: string,
    input: InvoiceSupersedeDecisionRequest,
    ctx: WriteContext,
  ): Promise<InvoiceSupersedeResponse> {
    return inTransaction(async (tx) => {
      try {
        const invoice = await lockInvoice(tx, invoiceId, legalEntityOf(ctx))
        const pending = await lockPendingSupersede(tx, invoiceId, invoice.legal_entity_id)
        if (pending.status !== 'pending_second_approval') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'طلب الاستبدال ليس قيد الاعتماد',
            messageEn: 'the supersede request is not pending approval',
            details: { invoice_id: invoiceId, status: pending.status },
          })
        }
        await tx.query("UPDATE credit_note SET status = 'void' WHERE id = $1", [pending.id])
        const rejected = await loadCreditNote(tx, pending.id, invoice.legal_entity_id)
        const decisionContext = input.reason === undefined ? ctx : { ...ctx, reason: input.reason }
        await auditCreditNote(
          decisionContext,
          pending.id,
          'reject',
          rejected as unknown as Record<string, unknown>,
          rejected.reason_code_id,
        )
        return {
          credit_note: mapCreditNoteRow(rejected),
          replacement_invoice: null,
        }
      } catch (error) {
        mapInvoiceWriteError(error, invoiceId)
      }
    })
  }

  async get(ctx: IamScopeContext, invoiceId: string): Promise<InvoiceResponse> {
    return inTransaction(async (tx) => {
      const query = scoped(
        {
          text: 'SELECT i.id FROM invoice i ' +
            'LEFT JOIN work_package wp ON wp.id = i.work_package_id ' +
            'WHERE i.id = $1',
          values: [invoiceId],
        },
        ctx,
        invoiceScopeColumns(ctx),
      )
      const { rows } = await tx.query<{ id: string }>(query.text, query.values)
      if (!rows[0]) throw resourceNotFound('invoice', invoiceId)
      return loadInvoiceResponse(tx, invoiceId, ctx.principal.legalEntityId)
    })
  }

  async list(ctx: IamScopeContext, query: InvoicesListQuery): Promise<InvoicesListResponse> {
    const values: unknown[] = []
    const filters = invoiceFilterClauses(query, values)
    const scopedQuery = scoped(
      {
        text: 'SELECT i.* FROM invoice i LEFT JOIN work_package wp ON wp.id = i.work_package_id' +
          (filters.length > 0 ? ' WHERE ' + filters.join(' AND ') : ''),
        values,
      },
      ctx,
      invoiceScopeColumns(ctx),
    )
    const result = await pagedList<InvoiceResponse['invoice'], InvoicesListResponse['totals']>(
      appPool(),
      {
        select: 'invoices.*',
        from: '(' + scopedQuery.text + ') AS invoices',
        values: scopedQuery.values,
        orderBy: ['created_at DESC', 'id'],
        aggregates: {
          aggregate_total: 'COALESCE(sum(total), 0)',
          aggregate_tax: 'COALESCE(sum(tax), 0)',
          aggregate_grand_total: 'COALESCE(sum(grand_total), 0)',
        },
        mapRow: (raw) => mapInvoiceRow(raw as unknown as RawInvoiceRow),
        mapTotals: (raw) => ({
          total: money4(String(raw.aggregate_total ?? '0')),
          tax: money4(String(raw.aggregate_tax ?? '0')),
          grand_total: money4(String(raw.aggregate_grand_total ?? '0')),
        }),
        page: pageOf(query),
      },
    )
    return result
  }

  async previewHtml(ctx: IamScopeContext, invoiceId: string): Promise<string> {
    return withTransaction(async (tx) => {
      const query = scoped(
        {
          text: 'SELECT i.id FROM invoice i WHERE i.id = $1',
          values: [invoiceId],
        },
        ctx,
        invoiceScopeColumns(ctx),
      )
      const { rows } = await tx.query<{ id: string }>(query.text, query.values)
      if (!rows[0]) throw resourceNotFound('invoice', invoiceId)
      const response = await loadInvoiceResponse(tx, invoiceId, ctx.principal.legalEntityId)
      if (response.invoice.status === 'issued'
        || response.invoice.status === 'credited'
        || response.invoice.status === 'superseded') {
        const snapshot = snapshotRenderDocument(response)
        if (snapshot === null) {
          throw new Error('issued invoice is missing its issued_snapshot')
        }
        return renderInvoiceHtml(snapshot.document, snapshot.layout)
      }
      const layout = await loadTemplateLayout(
        tx,
        response.invoice.template_id,
        ctx.principal.legalEntityId,
      )
      return renderInvoiceHtml(liveRenderDocument(response), layout)
    })
  }
}

export function createPgInvoiceService(): InvoiceService {
  return new PgInvoiceService()
}
