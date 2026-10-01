import { ulid } from 'ulid'
import {
  Dec,
  DOMAIN_ERROR_CODES,
  DomainError,
  OpeningBatchPosted,
  PasteDiffAlreadyApplied,
  OPENING_PLAN_KINDS,
  type ApplyOpeningBalancePasteRequest,
  type ApplyOpeningBalancePasteResponse,
  openingBalancePlanCreateSchema,
  type OpeningBalancePasteDiffResponse,
  type OpeningBalancePasteIgnoredTotal,
  type OpeningBalancePasteRequest,
  type OpeningBalancePasteTotalValue,
  type OpeningBalancePlanCreate,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { personInScopeClause, personScopeColumns } from '../../../kernel/identity/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { OpeningBalancePlanService } from '../index.js'
import {
  columnName,
  mappingForResponse,
  validatePasteMapping,
  type PasteColumn,
} from './mapping.js'
import {
  decimalText,
  isSheetTotalLabel,
  normalizeDigits,
  parsePasteCell,
  PasteCellParseError,
  type ParsedPasteCell,
} from './parsers.js'

type OpeningBalancePlanKind = (typeof OPENING_PLAN_KINDS)[number]

type PasteWriteContext = WriteContext & {
  legalEntityId?: string
  scopeContext?: ScopeContext
}

type PasteBatch = {
  id: string
  legal_entity_id: string
  as_of_date: string
  status: string
}

type PersonRow = {
  id: string
  master_job_number: string | null
  name_ar: string
  name_en: string | null
}

type PersonResolution = { person: PersonRow | null; absorbedSurvivorJobNumber?: string | null }

type StoredPasteRow = {
  row_number: number
  person: Record<string, unknown> | null
  values: Record<string, { value: unknown; unit: string }>
  warnings: string[]
  errors: string[]
  plan: OpeningBalancePlanCreate | null
}

type StoredPasteDiff = {
  id: string
  batch_id: string
  legal_entity_id: string
  kind: OpeningBalancePlanKind
  mapping: Record<string, { field: string; unit: string }>
  rows: StoredPasteRow[]
  computed_totals: Record<string, OpeningBalancePasteTotalValue>
  sheet_totals: OpeningBalancePasteIgnoredTotal[]
  created_by: string
  applied_by: string | null
  applied_at: Date | string | null
}

type ParsedField = { column: PasteColumn; parsed: ParsedPasteCell }
type TotalAccumulator = { value: InstanceType<typeof Dec>; scale: number; unit: string }

const NUMERIC_TOTAL_FIELDS = new Set(['amount', 'days', 'transfer_seconds'])
const PERSONAL_RATE_FIELDS = new Set(['computed_value', 'applied_value'])
const CONTROL_FIELDS = new Set(['key', 'control_value', 'supplied_by', 'source_document_key'])

function domainError(message: string, status = 422, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: status === 403 ? DOMAIN_ERROR_CODES.PermissionDenied : DOMAIN_ERROR_CODES.ValidationFailed,
    status,
    messageAr: status === 403 ? 'ليست لديك صلاحية لهذا الإجراء' : 'بيانات اللصق غير صالحة',
    messageEn: message,
    details,
  })
}

function scopeFor(ctx: PasteWriteContext): ScopeContext {
  if (ctx.scopeContext) return ctx.scopeContext
  throw domainError('paste requires the caller ScopeContext', 403)
}

function entityFor(ctx: PasteWriteContext, scope: ScopeContext): string {
  if (ctx.legalEntityId && ctx.legalEntityId !== scope.principal.legalEntityId) {
    throw domainError('paste entity does not match the caller legal entity', 403)
  }
  return scope.principal.legalEntityId
}

async function loadBatch(
  tx: Pick<Tx, 'query'>,
  batchId: string,
  entityId: string,
  scope: ScopeContext,
  lock = false,
): Promise<PasteBatch> {
  const query = scoped({
    text: `SELECT b.id, b.legal_entity_id, b.as_of_date::text AS as_of_date, b.status
             FROM opening_balance_batch b
            WHERE b.id = $1 AND b.legal_entity_id = $2`,
    values: [batchId, entityId],
  }, scope, {})
  const { rows } = await tx.query<PasteBatch>(`${query.text}${lock ? ' FOR UPDATE' : ''}`, query.values)
  const batch = rows[0]
  if (!batch) throw new Error(`opening balance batch ${batchId} does not exist`)
  if (batch.status === 'posted') throw new OpeningBatchPosted(batch.id)
  if (batch.status === 'void') throw domainError('a void batch cannot accept paste rows', 409, { batch_id: batch.id })
  return batch
}

async function findPersonInScope(
  tx: Pick<Tx, 'query'>,
  jobNumber: string,
  entityId: string,
  scope: ScopeContext,
): Promise<PersonResolution> {
  const values: unknown[] = [jobNumber, entityId]
  const personScope = personInScopeClause(scope, values)
  const conditions = ['p.master_job_number = $1', 'p.legal_entity_id = $2', 'p.merged_into_person_id IS NULL']
  if (personScope) conditions.push(personScope)
  const query = scoped({
    text: `SELECT p.id, p.master_job_number, p.name_ar, p.name_en
             FROM person p
            WHERE ${conditions.join(' AND ')}`,
    values,
  }, scope, personScopeColumns(scope))
  const { rows } = await tx.query<PersonRow>(`${query.text} ORDER BY p.id LIMIT 2`, query.values)
  if (rows.length > 1) throw domainError('job number resolves to more than one visible person', 422, { job_number: jobNumber })
  if (rows[0]) return { person: rows[0] }

  const absorbedValues: unknown[] = [jobNumber, entityId]
  const absorbedScope = personInScopeClause(scope, absorbedValues)
  const absorbedConditions = ['p.master_job_number = $1', 'p.legal_entity_id = $2', 'p.merged_into_person_id IS NOT NULL']
  if (absorbedScope) absorbedConditions.push(absorbedScope)
  const absorbedQuery = scoped({
    text: `SELECT p.id, p.merged_into_person_id FROM person p WHERE ${absorbedConditions.join(' AND ')}`,
    values: absorbedValues,
  }, scope, personScopeColumns(scope))
  const absorbed = await tx.query<{ id: string; merged_into_person_id: string }>(
    `${absorbedQuery.text} ORDER BY p.id LIMIT 2`, absorbedQuery.values,
  )
  if (absorbed.rows.length > 1) throw domainError('job number resolves to more than one visible absorbed person', 422, { job_number: jobNumber })
  const survivorId = absorbed.rows[0]?.merged_into_person_id
  if (!survivorId) return { person: null }

  const survivorValues: unknown[] = [survivorId, entityId]
  const survivorScope = personInScopeClause(scope, survivorValues)
  const survivorConditions = ['p.id = $1', 'p.legal_entity_id = $2', 'p.merged_into_person_id IS NULL']
  if (survivorScope) survivorConditions.push(survivorScope)
  const survivorQuery = scoped({
    text: `SELECT p.master_job_number FROM person p WHERE ${survivorConditions.join(' AND ')}`,
    values: survivorValues,
  }, scope, personScopeColumns(scope))
  const survivor = await tx.query<{ master_job_number: string | null }>(survivorQuery.text, survivorQuery.values)
  return { person: null, absorbedSurvivorJobNumber: survivor.rows[0]?.master_job_number ?? null }
}

function cellValue(fields: ReadonlyMap<string, ParsedField>, field: string): unknown {
  return fields.get(field)?.parsed.value
}

function cellText(fields: ReadonlyMap<string, ParsedField>, field: string): string | undefined {
  const value = cellValue(fields, field)
  return typeof value === 'string' ? value : undefined
}

function requiredFields(kind: OpeningBalancePlanKind): readonly string[] {
  switch (kind) {
    case 'advance_plan': return ['amount', 'voucher_no', 'disbursed_channel', 'installments_posted']
    case 'withheld_unvouchered': return ['amount']
    case 'suspense': return ['amount', 'hold_reason_code_id']
    case 'leave_balance': return ['days', 'leave_type_id', 'contract_year_anchor']
    case 'ss_registered_wage': return ['amount', 'ss_enrolled']
    case 'hire_date': return ['hire_date']
    case 'in_flight_transfer': return ['transfer_from_ref', 'transfer_to_ref', 'transfer_kind']
    case 'open_review_item': return ['review_kind', 'review_subject_ref']
  }
}

function headerRow(row: readonly string[], jobColumn: PasteColumn): boolean {
  const value = normalizeHeader(row[jobColumn.index] ?? '')
  return JOB_NUMBER_HEADERS.has(value)
}

// Common Arabic and English job-number headers remain labels only; mapping is always explicit.
const JOB_NUMBER_HEADERS = new Set([
  'رقمالوظيفة', 'رقموظيفي', 'الرقمالوظيفي', 'رقمالموظف', 'الرقمالوظيفيللموظف',
  'رقمالعامل', 'رقمالمواردالبشرية', 'رقمالبطاقة', 'رقمالهويةالوظيفية',
  'jobnumber', 'jobno', 'employeenumber', 'employeeno', 'employeeid', 'staffnumber',
  'personnelnumber', 'badgenumber', 'payrollnumber',
])

function normalizeHeader(value: string): string {
  return normalizeDigits(value)
    .normalize('NFD')
    .replace(/[\p{M}\u0640]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function rowIsEmpty(row: readonly string[], columns: readonly PasteColumn[]): boolean {
  return columns.every((column) => (row[column.index] ?? '') === '') &&
    !row.some((value) => /\p{Cf}/u.test(value))
}

function rowFormatControlErrors(row: readonly string[], rowNumber: number): string[] {
  return row.flatMap((value, index) => /\p{Cf}/u.test(value)
    ? [`${columnName(index)}${rowNumber}: Unicode format-control characters are not allowed in header cells`]
    : [])
}

function sameName(left: string, right: string): boolean {
  return left.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ar') ===
    right.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ar')
}

function isTypeHeader(value: string): boolean {
  const normalized = value.normalize('NFC').trim().replace(/[\s:：]/gu, '').toLocaleLowerCase('ar')
  return ['الفئة', 'النوع', 'نوعالبند', 'التصنيف', 'type', 'category', 'classification'].includes(normalized)
}

function mappedCellError(column: PasteColumn, rowNumber: number, message: string): string {
  return `${column.column}${rowNumber}: ${message}`
}

function rowFieldError(rowNumber: number, field: string, message: string): string {
  return `row ${rowNumber} [${field}]: ${message}`
}

function displayValue(column: PasteColumn, parsed: ParsedPasteCell): { value: unknown; unit: string } {
  return { value: parsed.display, unit: column.unit }
}

function addRequiredMappingErrors(
  kind: OpeningBalancePlanKind,
  mapping: readonly PasteColumn[],
  rowNumber: number,
  errors: string[],
): void {
  const mapped = new Set(mapping.map((column) => column.field))
  for (const field of requiredFields(kind)) {
    if (!mapped.has(field)) errors.push(rowFieldError(rowNumber, field, 'required plan field has no mapped source column'))
  }
  if (kind === 'advance_plan' && !mapped.has('installments_total') && !mapped.has('installments_scheduled')) {
    errors.push(rowFieldError(rowNumber, 'installments_total', 'map the total count or the scheduled count explicitly'))
  }
}

function planCandidate(
  kind: OpeningBalancePlanKind,
  personId: string,
  fields: ReadonlyMap<string, ParsedField>,
  sourceRef: string,
): Record<string, unknown> {
  const common: Record<string, unknown> = {
    kind,
    person_id: personId,
    source_ref: sourceRef,
  }
  const contractId = cellValue(fields, 'employment_contract_id')
  if (typeof contractId === 'string' && contractId !== '') common['employment_contract_id'] = contractId
  const note = cellText(fields, 'note')
  if (note !== undefined) common['note'] = note || null

  switch (kind) {
    case 'advance_plan': {
      const posted = cellValue(fields, 'installments_posted')
      const scheduled = cellValue(fields, 'installments_scheduled')
      const total = cellValue(fields, 'installments_total') ??
        (typeof posted === 'number' && typeof scheduled === 'number' ? posted + scheduled : undefined)
      return {
        ...common,
        amount: cellText(fields, 'amount'),
        voucher_no: cellText(fields, 'voucher_no'),
        voucher_date: cellText(fields, 'voucher_date') ?? null,
        disbursed_channel: cellText(fields, 'disbursed_channel'),
        installments_total: total,
        installments_posted: posted,
      }
    }
    case 'withheld_unvouchered':
      return { ...common, amount: cellText(fields, 'amount') }
    case 'suspense':
      return {
        ...common,
        amount: cellText(fields, 'amount'),
        hold_reason_code_id: cellText(fields, 'hold_reason_code_id'),
        held_since: cellText(fields, 'held_since') ?? null,
      }
    case 'leave_balance':
      return {
        ...common,
        days: cellText(fields, 'days'),
        leave_type_id: cellText(fields, 'leave_type_id'),
        contract_year_anchor: cellText(fields, 'contract_year_anchor'),
        expires_on: cellText(fields, 'expires_on') ?? null,
      }
    case 'ss_registered_wage':
      return {
        ...common,
        amount: cellText(fields, 'amount'),
        ss_enrolled: cellValue(fields, 'ss_enrolled'),
        ss_number: cellText(fields, 'ss_number') ?? null,
        ss_enrolled_from: cellText(fields, 'ss_enrolled_from') ?? null,
      }
    case 'hire_date':
      return { ...common, hire_date: cellText(fields, 'hire_date') }
    case 'in_flight_transfer':
      return {
        ...common,
        transfer_from_ref: cellValue(fields, 'transfer_from_ref'),
        transfer_to_ref: cellValue(fields, 'transfer_to_ref'),
        transfer_kind: cellText(fields, 'transfer_kind'),
        ...(cellValue(fields, 'transfer_seconds') === undefined ? {} : { transfer_seconds: cellValue(fields, 'transfer_seconds') }),
        ...(cellText(fields, 'amount') === undefined ? {} : { amount: cellText(fields, 'amount') }),
      }
    case 'open_review_item':
      return {
        ...common,
        review_kind: cellText(fields, 'review_kind'),
        review_subject_ref: cellValue(fields, 'review_subject_ref'),
      }
  }
}

function sourceRefFor(
  fields: ReadonlyMap<string, ParsedField>,
  mapping: readonly PasteColumn[],
  diffId: string,
  rowNumber: number,
  errors: string[],
): string {
  const sourceColumn = mapping.find((column) => column.field === 'source_ref')
  if (!sourceColumn) return `paste-diff/${diffId}/row/${rowNumber}`
  const value = cellText(fields, 'source_ref')
  if (!value?.trim()) {
    errors.push(mappedCellError(sourceColumn, rowNumber, 'source_ref is required; manual rows need a provenance source'))
    return ''
  }
  return value
}

function validateDateRules(
  fields: ReadonlyMap<string, ParsedField>,
  batch: PasteBatch,
  rowNumber: number,
  errors: string[],
): void {
  const cutover = batch.as_of_date
  const dateFields = ['hire_date', 'voucher_date', 'held_since', 'contract_year_anchor', 'ss_enrolled_from', 'control_sheet_date', 'as_of_date']
  for (const field of dateFields) {
    const cell = fields.get(field)
    if (!cell) continue
    const value = cell.parsed.value
    if (typeof value !== 'string') continue
    if (field === 'control_sheet_date' && value < cutover) {
      errors.push(mappedCellError(cell.column, rowNumber, `stale control block date ${value} predates batch cutover ${cutover}`))
    } else if (field === 'as_of_date' && value !== cutover) {
      errors.push(mappedCellError(cell.column, rowNumber, `sheet as-of date must equal batch cutover ${cutover}`))
    } else if (field !== 'control_sheet_date' && field !== 'as_of_date' && value > cutover) {
      errors.push(mappedCellError(cell.column, rowNumber, `${field} is after batch cutover ${cutover}`))
    }
  }
}

function planValidationErrors(
  candidate: Record<string, unknown>,
  columns: readonly PasteColumn[],
  rowNumber: number,
): string[] {
  const parsed = openingBalancePlanCreateSchema.safeParse(candidate)
  if (parsed.success) return []
  return parsed.error.issues.map((issue) => {
    const field = String(issue.path[0] ?? 'plan')
    const column = columns.find((candidateColumn) => candidateColumn.field === field)
    return column
      ? mappedCellError(column, rowNumber, issue.message)
      : rowFieldError(rowNumber, field, issue.message)
  })
}

async function parseDataRow(
  tx: Pick<Tx, 'query'>,
  row: readonly string[],
  rowNumber: number,
  request: OpeningBalancePasteRequest,
  columns: readonly PasteColumn[],
  batch: PasteBatch,
  entityId: string,
  scope: ScopeContext,
  diffId: string,
  headers: readonly string[] | null,
): Promise<StoredPasteRow> {
  const errors: string[] = []
  const warnings: string[] = []
  const values: StoredPasteRow['values'] = {}
  const fields = new Map<string, ParsedField>()

  for (const column of columns) {
    const raw = row[column.index] ?? ''
    if (raw === '') {
      if (column.field === 'source_ref') values[column.field] = { value: '', unit: column.unit }
      continue
    }
    try {
      const parsed = parsePasteCell(column.field, column.unit, raw, request.kind)
      if (!parsed) continue
      fields.set(column.field, { column, parsed })
      values[column.field] = displayValue(column, parsed)
      for (const warning of parsed.warnings ?? []) warnings.push(`${column.column}${rowNumber}: ${warning}`)
    } catch (error) {
      const message = error instanceof PasteCellParseError ? error.message : `invalid ${column.field} value`
      errors.push(mappedCellError(column, rowNumber, message))
    }
  }

  const mappedIndexes = new Set(columns.map((column) => column.index))
  for (let index = 0; index < row.length; index += 1) {
    const raw = row[index] ?? ''
    if (mappedIndexes.has(index) || !/\p{Cf}/u.test(raw)) continue
    errors.push(`${columnName(index)}${rowNumber}: Unicode format-control characters are not allowed in unmapped cells`)
  }

  addRequiredMappingErrors(request.kind, columns, rowNumber, errors)
  for (const field of requiredFields(request.kind)) {
    const column = columns.find((mapped) => mapped.field === field)
    if (column && !fields.has(field)) errors.push(mappedCellError(column, rowNumber, `${field} is required`))
  }
  if (request.kind === 'advance_plan' && !fields.has('installments_total') && !fields.has('installments_scheduled')) {
    errors.push(rowFieldError(rowNumber, 'installments_total', 'total or scheduled installment count is required'))
  }
  if (request.kind === 'advance_plan' && fields.has('installments_scheduled') && fields.has('installments_posted')) {
    const total = cellValue(fields, 'installments_total')
    const scheduled = cellValue(fields, 'installments_scheduled')
    const posted = cellValue(fields, 'installments_posted')
    if (typeof total === 'number' && typeof scheduled === 'number' && typeof posted === 'number' && total !== scheduled + posted) {
      const countCellColumn = fields.get('installments_scheduled')?.column
      if (countCellColumn) errors.push(mappedCellError(countCellColumn, rowNumber, 'posted plus scheduled installments must equal the total'))
    }
  }

  const jobColumn = columns.find((column) => column.field === 'job_number')
  const jobNumber = cellText(fields, 'job_number')
  if (!jobNumber) {
    const column = jobColumn
    if (column) errors.push(mappedCellError(column, rowNumber, 'job number is required; names never identify a person'))
    return { row_number: rowNumber, person: null, values, warnings, errors, plan: null }
  }
  const resolution = await findPersonInScope(tx, jobNumber, entityId, scope)
  const person = resolution.person
  if (!person) {
    const detail = resolution.absorbedSurvivorJobNumber
      ? `job number belongs to an absorbed person; use survivor job number ${resolution.absorbedSurvivorJobNumber}`
      : 'job number does not identify an active person in the caller data scope'
    if (jobColumn) errors.push(mappedCellError(jobColumn, rowNumber, detail))
    return { row_number: rowNumber, person: null, values, warnings, errors, plan: null }
  }
  const personValue = {
    person_id: person.id,
    job_number: person.master_job_number,
    name_ar: person.name_ar,
    name_en: person.name_en,
  }
  const sheetName = cellText(fields, 'person_name')
  const personNames = [person.name_ar, person.name_en].filter((name): name is string => name !== null)
  const nameMatches = !!sheetName && personNames.some((name) => sameName(sheetName, name))
  const nameColumn = columns.find((column) => column.field === 'person_name')
  const headerText = nameColumn ? headers?.[nameColumn.index] : undefined
  if (nameColumn && sheetName && nameMatches && headerText && isTypeHeader(headerText)) {
    // A category/type header paired with a person's name is ambiguous input (spec §2.9 L8).
    // The header never chooses a plan field; it only prevents this contradictory cell from applying.
    errors.push(mappedCellError(nameColumn, rowNumber, 'a person name appears under a type/category column'))
  } else if (sheetName && !nameMatches) {
    warnings.push(`person name does not match job number ${person.master_job_number}; person was resolved by job number`)
  }

  for (const field of PERSONAL_RATE_FIELDS) {
    const column = columns.find((mapped) => mapped.field === field)
    if (column) {
      errors.push(mappedCellError(column, rowNumber, 'MIG-PERSONAL-RATE: a personal rate is not an opening balance; route it to the standing override register with a reason'))
    }
  }
  for (const field of CONTROL_FIELDS) {
    const column = columns.find((mapped) => mapped.field === field)
    if (column) {
      errors.push(mappedCellError(column, rowNumber, 'control anchors must use the batch control-totals path with supplier and source document'))
    }
  }
  const amountUnit = fields.get('amount_unit')
  const amountColumn = columns.find((mapped) => mapped.field === 'amount')
  if (amountUnit && amountColumn && amountUnit.parsed.value !== amountColumn.unit) {
    errors.push(mappedCellError(amountUnit.column, rowNumber, `amount unit must match mapped amount unit ${amountColumn.unit}`))
  }

  validateDateRules(fields, batch, rowNumber, errors)
  const sourceRef = sourceRefFor(fields, columns, diffId, rowNumber, errors)
  values['source_ref'] = { value: sourceRef, unit: 'text' }
  const candidate = planCandidate(request.kind, person.id, fields, sourceRef)
  if (errors.length === 0) errors.push(...planValidationErrors(candidate, columns, rowNumber))
  const parsedPlan = errors.length === 0 ? openingBalancePlanCreateSchema.safeParse(candidate) : null
  const plan = parsedPlan?.success ? parsedPlan.data : null
  return { row_number: rowNumber, person: personValue, values, warnings, errors, plan }
}

function addTotal(
  target: Map<string, TotalAccumulator>,
  field: string,
  parsed: ParsedPasteCell,
  unit: string,
): void {
  if (!parsed.decimal) return
  const current = target.get(field)
  target.set(field, {
    value: current ? current.value.plus(parsed.decimal) : parsed.decimal,
    scale: Math.max(current?.scale ?? 0, parsed.scale ?? 0, field === 'transfer_seconds' ? 0 : 2),
    unit: field === 'transfer_seconds' ? 'seconds' : unit,
  })
}

function totalForSheetRow(
  row: readonly string[],
  columns: readonly PasteColumn[],
  kind: OpeningBalancePlanKind,
): { totals: Record<string, OpeningBalancePasteTotalValue>; errors: OpeningBalancePasteIgnoredTotal['errors'] } {
  const totals = new Map<string, TotalAccumulator>()
  const errors: OpeningBalancePasteIgnoredTotal['errors'] = []
  for (const column of columns) {
    if (!NUMERIC_TOTAL_FIELDS.has(column.field)) continue
    const raw = row[column.index] ?? ''
    if (!raw) continue
    try {
      const parsed = parsePasteCell(column.field, column.unit, raw, kind)
      if (parsed) addTotal(totals, column.field, parsed, column.unit)
    } catch (error) {
      const message = error instanceof PasteCellParseError ? error.message : `invalid ${column.field} value`
      errors.push({ column: column.column, field: column.field, message })
    }
  }
  return { totals: totalsRecord(totals), errors }
}

function totalsRecord(totals: ReadonlyMap<string, TotalAccumulator>): Record<string, OpeningBalancePasteTotalValue> {
  return Object.fromEntries([...totals].map(([field, total]) => [field, {
    value: decimalText(total.value, total.scale),
    unit: total.unit,
  }]))
}

function rowFieldValue(row: StoredPasteRow, field: string): unknown {
  const value = row.values[field]
  if (value !== null && typeof value === 'object' && 'value' in value) return value.value
  return value
}

function totalLabelColumns(row: readonly string[], columns: readonly PasteColumn[]): PasteColumn[] {
  return columns.filter((column) =>
    (column.field === 'job_number' || column.field === 'person_name') && isSheetTotalLabel(row[column.index] ?? ''),
  )
}

function appendDuplicateError(row: StoredPasteRow, column: PasteColumn | undefined, field: string, message: string): void {
  const error = column
    ? mappedCellError(column, row.row_number, message)
    : rowFieldError(row.row_number, field, message)
  if (!row.errors.includes(error)) row.errors.push(error)
  row.plan = null
}

function addWithinSheetDuplicateErrors(
  rows: StoredPasteRow[],
  columns: readonly PasteColumn[],
  kind: OpeningBalancePlanKind,
): void {
  const jobColumn = columns.find((column) => column.field === 'job_number')
  const groups = new Map<string, StoredPasteRow[]>()
  const add = (key: string, row: StoredPasteRow) => groups.set(key, [...(groups.get(key) ?? []), row])

  if (kind === 'advance_plan') {
    const voucherColumn = columns.find((column) => column.field === 'voucher_no')
    const vouchers = new Map<string, StoredPasteRow[]>()
    for (const row of rows) {
      const voucher = rowFieldValue(row, 'voucher_no')
      if (typeof voucher !== 'string' || !voucher) continue
      vouchers.set(voucher, [...(vouchers.get(voucher) ?? []), row])
      const personId = typeof row.person?.['person_id'] === 'string' ? row.person['person_id'] : null
      if (personId) add(`advance_plan\u0000${personId}\u0000${voucher}`, row)
    }
    for (const [voucher, grouped] of vouchers) {
      if (grouped.length < 2) continue
      for (const row of grouped) appendDuplicateError(row, voucherColumn, 'voucher_no', `voucher_no ${voucher} occurs more than once in this sheet`)
    }
  }

  if (kind === 'leave_balance') {
    const leaveColumn = columns.find((column) => column.field === 'leave_type_id')
    for (const row of rows) {
      const personId = typeof row.person?.['person_id'] === 'string' ? row.person['person_id'] : null
      const leaveTypeId = rowFieldValue(row, 'leave_type_id')
      if (personId && typeof leaveTypeId === 'string' && leaveTypeId) add(`leave_balance\u0000${personId}\u0000${leaveTypeId}`, row)
    }
    for (const [key, grouped] of groups) {
      if (!key.startsWith('leave_balance\u0000') || grouped.length < 2) continue
      for (const row of grouped) appendDuplicateError(row, leaveColumn, 'leave_type_id', 'the A-16 person and leave_type_id key occurs more than once in this sheet')
    }
  }

  if (['ss_registered_wage', 'hire_date', 'withheld_unvouchered'].includes(kind)) {
    const personRows = new Map<string, StoredPasteRow[]>()
    for (const row of rows) {
      const personId = typeof row.person?.['person_id'] === 'string' ? row.person['person_id'] : null
      if (personId) personRows.set(personId, [...(personRows.get(personId) ?? []), row])
    }
    for (const grouped of personRows.values()) {
      if (grouped.length < 2) continue
      for (const row of grouped) appendDuplicateError(row, jobColumn, 'job_number', `the A-16 ${kind} person key occurs more than once in this sheet`)
    }
  }
}

function planErrorMessage(error: unknown): { message: string; field?: string } {
  if (error instanceof DomainError) {
    const field = error.details['field']
    return { message: error.message, ...(typeof field === 'string' ? { field: field.split('.')[0] ?? field } : {}) }
  }
  return { message: error instanceof Error ? error.message : 'plan validation failed' }
}

function applyRowFailure(error: unknown, rowNumber: number): DomainError {
  if (error instanceof DomainError && (error.status === 409 || error.status === 422)) {
    return new DomainError({
      code: error.code,
      status: error.status,
      messageAr: error.messageAr,
      messageEn: error.message,
      details: { ...error.details, row_number: rowNumber },
    })
  }
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'تعذر تطبيق صف اللصق لأنه غير صالح',
    messageEn: error instanceof Error ? error.message : 'paste row could not be applied',
    details: { row_number: rowNumber },
  })
}

/**
 * The stable code behind a finding message (W3-10). Classifying the already-built message
 * keeps every existing reader (and the Group L specs that assert the prose) working, while
 * the app maps the code to Arabic and never depends on the server's English wording.
 */
function findingCodeFor(message: string, level: 'warning' | 'error'): { code: string; params?: Record<string, unknown> } {
  const cell = /^([A-Z]{1,3}\d+):/.exec(message)?.[1]
  const params = cell ? { cell } : undefined
  const text = message.toLowerCase()
  let code = level === 'warning' ? 'PASTE_WARNING' : 'PASTE_ERROR'
  if (text.includes('job number is required') || text.includes('names never identify')) code = 'PASTE_JOB_NUMBER_REQUIRED'
  else if (text.includes('active person')) code = 'PASTE_JOB_NUMBER_UNRESOLVED'
  else if (text.includes('absorbed') || text.includes('merged')) code = 'PASTE_PERSON_ABSORBED'
  else if (text.includes('does not match job number')) code = 'PASTE_NAME_MISMATCH'
  else if (text.includes('required plan field')) code = 'PASTE_FIELD_REQUIRED'
  else if (text.includes('total count or the scheduled count')) code = 'PASTE_INSTALLMENTS_TOTAL_REQUIRED'
  else if (text.includes('sum') && (text.includes('total') || text.includes('amount'))) code = 'PASTE_INSTALLMENTS_SUM'
  else if (text.includes('more than once')) code = 'PASTE_DUPLICATE'
  else if (text.includes('source_ref is required')) code = 'PASTE_SOURCE_REF_REQUIRED'
  else if (text.includes('predates batch cutover')) code = 'PASTE_STALE_CONTROL_BLOCK'
  else if (text.includes('must equal batch cutover')) code = 'PASTE_ASOF_MISMATCH'
  else if (text.includes('is after batch cutover')) code = 'PASTE_DATE_AFTER_CUTOVER'
  else if (text.includes('unicode format-control')) code = 'PASTE_UNICODE_CONTROL'
  else if (text.includes('personal rate')) code = 'PASTE_PERSONAL_RATE'
  else if (text.includes('control anchors')) code = 'PASTE_CONTROL_ANCHOR'
  else if (text.includes('amount unit must match')) code = 'PASTE_AMOUNT_UNIT_MISMATCH'
  else if (
    text.includes('malformed') || text.includes('could not be parsed') || text.includes('parse') ||
    text.includes('not guessed') || text.includes('must use yyyy-mm-dd') || text.includes('nonbreaking') ||
    text.includes('expected a') || text.includes('is outside the supported range') || text.includes('is not finite') ||
    text.includes('must resolve to an integer')
  ) {
    code = level === 'warning' ? 'PASTE_PARSE_WARNING' : 'PASTE_PARSE_ERROR'
  }
  return { code, ...(params ? { params } : {}) }
}

function rowResponse(row: StoredPasteRow) {
  return {
    row_number: row.row_number,
    person: row.person,
    values: row.values,
    warnings: row.warnings,
    errors: row.errors,
    warning_codes: row.warnings.map((message) => findingCodeFor(message, 'warning')),
    error_codes: row.errors.map((message) => findingCodeFor(message, 'error')),
  }
}

function decodeRows(rows: StoredPasteDiff['rows'] | unknown): StoredPasteRow[] {
  const parsed = typeof rows === 'string' ? JSON.parse(rows) as unknown : rows
  if (!Array.isArray(parsed)) throw new Error('stored opening-balance paste diff rows are invalid')
  return parsed as StoredPasteRow[]
}

function auditContext(ctx: WriteContext) {
  return {
    actorId: ctx.actorId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
    reason: ctx.reason ?? null,
    reasonCodeId: null,
  }
}

async function auditPasteDiff(
  ctx: WriteContext,
  legalEntityId: string,
  action: 'create' | 'apply',
  diffId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
): Promise<void> {
  await createAuditWriter().write({
    ...auditContext(ctx),
    legalEntityId,
    entityType: 'opening_balance_paste_diff',
    entityId: diffId,
    action,
    before,
    after,
  })
}

export function createPasteDiffService(planService: OpeningBalancePlanService) {
  return {
    async diff(
      batchId: string,
      request: OpeningBalancePasteRequest,
      ctx: PasteWriteContext,
    ): Promise<OpeningBalancePasteDiffResponse> {
      const scope = scopeFor(ctx)
      const entityId = entityFor(ctx, scope)
      const columns = validatePasteMapping(request.mapping)
      if (request.rows.length === 0) throw domainError('paste requires at least one row')
      return inTransaction(async (tx) => {
        const batch = await loadBatch(tx, batchId, entityId, scope)
        const diffId = ulid()
        const jobColumn = columns.find((column) => column.field === 'job_number')
        if (!jobColumn) throw domainError('job_number mapping is required')

        const computed = new Map<string, TotalAccumulator>()
        const unattributed = new Map<string, TotalAccumulator>()
        const sheetTotals: OpeningBalancePasteIgnoredTotal[] = []
        const rows: StoredPasteRow[] = []
        const firstRow = request.rows[0]
        const headers = firstRow && headerRow(firstRow, jobColumn) ? firstRow : null
        for (let index = 0; index < request.rows.length; index += 1) {
          const row = request.rows[index] ?? []
          const rowNumber = index + 1
          if (headerRow(row, jobColumn)) {
            const headerErrors = rowFormatControlErrors(row, rowNumber)
            if (headerErrors.length > 0) rows.push({
              row_number: rowNumber, person: null, values: {}, warnings: [], errors: headerErrors, plan: null,
            })
            continue
          }
          if (rowIsEmpty(row, columns)) continue
          const labels = totalLabelColumns(row, columns)
          if (labels.length > 0) {
            const parsedTotals = totalForSheetRow(row, columns, request.kind)
            sheetTotals.push({
              row_number: rowNumber,
              label_columns: labels.map((column) => column.column),
              raw_text: labels.map((column) => row[column.index] ?? '').join(' | '),
              totals: parsedTotals.totals,
              errors: parsedTotals.errors,
            })
            continue
          }
          const parsedRow = await parseDataRow(tx, row, rowNumber, request, columns, batch, entityId, scope, diffId, headers)
          rows.push(parsedRow)
          const target = parsedRow.person === null ? unattributed : computed
          for (const column of columns) {
            if (!NUMERIC_TOTAL_FIELDS.has(column.field)) continue
            const raw = row[column.index] ?? ''
            if (!raw) continue
            try {
              const parsed = parsePasteCell(column.field, column.unit, raw, request.kind)
              if (parsed) addTotal(target, column.field, parsed, column.unit)
            } catch {
              // Invalid cells remain visible on the diff row and do not enter a computed total.
            }
          }
        }

        addWithinSheetDuplicateErrors(rows, columns, request.kind)
        for (const row of rows) {
          if (row.errors.length > 0 || !row.plan) continue
          try {
            await planService.validate(batch.id, row.plan, ctx)
          } catch (error) {
            const detail = planErrorMessage(error)
            const column = detail.field ? columns.find((mapped) => mapped.field === detail.field) : undefined
            row.errors.push(column
              ? mappedCellError(column, row.row_number, detail.message)
              : rowFieldError(row.row_number, detail.field ?? 'plan', detail.message))
            row.plan = null
          }
        }

        const computedTotals = totalsRecord(computed)
        const unattributedTotals = totalsRecord(unattributed)
        const mapping = mappingForResponse(columns)
        await tx.query(
          `INSERT INTO opening_balance_paste_diff
             (id, batch_id, legal_entity_id, kind, mapping, rows, computed_totals, sheet_totals, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9)`,
          [diffId, batch.id, entityId, request.kind, JSON.stringify(mapping), JSON.stringify(rows),
            JSON.stringify(computedTotals), JSON.stringify(sheetTotals), ctx.actorId],
        )
        await auditPasteDiff(ctx, entityId, 'create', diffId, null, {
          batch_id: batch.id,
          kind: request.kind,
          mapping,
          row_count: rows.length,
          computed_totals: computedTotals,
          unattributed_totals: unattributedTotals,
          sheet_totals: sheetTotals,
        })
        return {
          diff_id: diffId,
          mapping,
          rows: rows.map(rowResponse),
          computed_totals: computedTotals,
          unattributed_totals: unattributedTotals,
          sheet_totals_ignored: sheetTotals,
        }
      })
    },

    async apply(
      diffId: string,
      _input: ApplyOpeningBalancePasteRequest,
      ctx: PasteWriteContext,
      expectedBatchId?: string,
    ): Promise<ApplyOpeningBalancePasteResponse> {
      const scope = scopeFor(ctx)
      const entityId = entityFor(ctx, scope)
      return inTransaction(async (tx) => {
        const initialQuery = scoped({
          text: `SELECT d.batch_id FROM opening_balance_paste_diff d
                  WHERE d.id = $1 AND d.legal_entity_id = $2`,
          values: [diffId, entityId],
        }, scope, {})
        const { rows: initialRows } = await tx.query<{ batch_id: string }>(initialQuery.text, initialQuery.values)
        const batchId = initialRows[0]?.batch_id
        if (!batchId || (expectedBatchId !== undefined && expectedBatchId !== batchId)) {
          throw new Error(`opening balance paste diff ${diffId} does not exist`)
        }

        // Match plan entry's lock order: batch first, then the stored diff.
        const batch = await loadBatch(tx, batchId, entityId, scope, true)
        const diffQuery = scoped({
          text: `SELECT d.id, d.batch_id, d.legal_entity_id, d.kind, d.mapping, d.rows,
                        d.computed_totals, d.sheet_totals, d.created_by, d.applied_by, d.applied_at
                   FROM opening_balance_paste_diff d
                  WHERE d.id = $1 AND d.batch_id = $2 AND d.legal_entity_id = $3
                  FOR UPDATE`,
          values: [diffId, batch.id, entityId],
        }, scope, {})
        const { rows: diffRows } = await tx.query<StoredPasteDiff>(diffQuery.text, diffQuery.values)
        const stored = diffRows[0]
        if (!stored) throw new Error(`opening balance paste diff ${diffId} does not exist`)
        if (stored.applied_by !== null || stored.applied_at !== null) throw new PasteDiffAlreadyApplied(diffId)

        const storedRows = decodeRows(stored.rows)
        const skipped = storedRows
          .filter((row) => row.errors.length > 0)
          .map((row) => {
            const jobNumber = rowFieldValue(row, 'job_number')
            return {
              row_number: row.row_number,
              job_number: typeof jobNumber === 'string' ? jobNumber : null,
              errors: [...row.errors],
              error_codes: row.errors.map((message) => findingCodeFor(message, 'error')),
            }
          })
        let appliedPlanCount = 0
        for (const row of storedRows) {
          if (row.errors.length > 0) continue
          if (!row.plan) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ValidationFailed,
              status: 422,
              messageAr: 'صف اللصق لا يحمل خطة صالحة',
              messageEn: `paste diff row ${row.row_number} has no validated plan`,
              details: { row_number: row.row_number },
            })
          }
          // The public plan service owns every validation, audit and write. Its nested
          // inTransaction joins this ambient transaction, so any failure rolls back all rows.
          try {
            await planService.create(batch.id, row.plan, ctx)
          } catch (error) {
            throw applyRowFailure(error, row.row_number)
          }
          appliedPlanCount += 1
        }

        const { rows: updatedRows } = await tx.query<StoredPasteDiff>(
          `UPDATE opening_balance_paste_diff d
              SET applied_by = $3, applied_at = now()
            WHERE d.id = $1 AND d.legal_entity_id = $2 AND d.applied_at IS NULL
            RETURNING d.id, d.batch_id, d.legal_entity_id, d.kind, d.mapping, d.rows,
                      d.computed_totals, d.sheet_totals, d.created_by, d.applied_by, d.applied_at`,
          [diffId, entityId, ctx.actorId],
        )
        const updated = updatedRows[0]
        if (!updated) throw new PasteDiffAlreadyApplied(diffId)
        await auditPasteDiff(ctx, entityId, 'apply', diffId, {
          batch_id: batch.id,
          kind: stored.kind,
          applied_by: null,
        }, {
          batch_id: batch.id,
          kind: stored.kind,
          applied_by: updated.applied_by,
          applied_at: new Date(updated.applied_at as string | Date).toISOString(),
          applied_plan_count: appliedPlanCount,
          skipped,
        })
        return { applied_plan_count: appliedPlanCount, skipped }
      })
    },
  }
}
