import { DOMAIN_ERROR_CODES, DomainError, type OpeningBalancePasteMapping } from '@tajwal/contracts'

const FIELD_UNITS: Readonly<Record<string, readonly string[]>> = {
  job_number: ['identifier'],
  person_name: ['text'],
  employment_contract_id: ['identifier'],
  source_ref: ['text'],
  note: ['text'],
  amount: ['JOD'],
  days: ['days'],
  voucher_no: ['text'],
  voucher_date: ['date'],
  disbursed_channel: ['code'],
  installments_total: ['count'],
  installments_posted: ['count'],
  installments_scheduled: ['count'],
  hold_reason_code_id: ['identifier'],
  held_since: ['date'],
  leave_type_id: ['identifier'],
  contract_year_anchor: ['date'],
  expires_on: ['date'],
  ss_enrolled: ['boolean'],
  ss_number: ['text'],
  ss_enrolled_from: ['date'],
  hire_date: ['date'],
  transfer_from_ref: ['json'],
  transfer_to_ref: ['json'],
  transfer_kind: ['code'],
  transfer_seconds: ['hours', 'seconds'],
  review_kind: ['code'],
  review_subject_ref: ['json'],
  control_sheet_date: ['date'],
  as_of_date: ['date'],
  currency: ['text'],
  work_type: ['text'],
  computed_value: ['JOD'],
  applied_value: ['JOD'],
  amount_unit: ['text'],
  key: ['text'],
  control_value: ['JOD'],
  supplied_by: ['text'],
  source_document_key: ['text'],
}

export type PasteColumn = {
  column: string
  index: number
  field: string
  unit: string
}

function mappingError(message: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'خريطة أعمدة اللصق غير صالحة',
    messageEn: message,
    details,
  })
}

export function columnIndex(column: string): number {
  let index = 0
  for (const character of column) index = index * 26 + character.charCodeAt(0) - 64
  return index - 1
}

export function columnName(index: number): string {
  let value = index + 1
  let name = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

export function validatePasteMapping(mapping: OpeningBalancePasteMapping): PasteColumn[] {
  const columns: PasteColumn[] = []
  const seenFields = new Set<string>()
  for (const [column, entry] of Object.entries(mapping)) {
    if (!/^[A-Z]{1,3}$/.test(column)) {
      throw mappingError(`column ${column} must use an uppercase Excel column name`, { column })
    }
    const index = columnIndex(column)
    if (index > 16_383) {
      throw mappingError(`column ${column} is outside Excel's supported range A:XFD`, { column })
    }
    const acceptedUnits = FIELD_UNITS[entry.field]
    if (!acceptedUnits) {
      throw mappingError(`column ${column} maps to unsupported field ${entry.field}`, {
        column, field: entry.field,
      })
    }
    if (!entry.unit.trim()) {
      throw mappingError(`column ${column} requires a unit for ${entry.field}`, {
        column, field: entry.field,
      })
    }
    if (!acceptedUnits.includes(entry.unit)) {
      throw mappingError(`column ${column} has invalid unit ${entry.unit} for ${entry.field}; expected ${acceptedUnits.join(' or ')}`, {
        column, field: entry.field, unit: entry.unit, expected_units: acceptedUnits,
      })
    }
    if (seenFields.has(entry.field)) {
      throw mappingError(`field ${entry.field} is mapped more than once`, { column, field: entry.field })
    }
    seenFields.add(entry.field)
    columns.push({ column, index, field: entry.field, unit: entry.unit })
  }
  if (!seenFields.has('job_number')) {
    throw mappingError('a job_number column is required; names never identify a person', { field: 'job_number' })
  }
  return columns.toSorted((left, right) => left.index - right.index)
}

export function mappingForResponse(columns: readonly PasteColumn[]): OpeningBalancePasteMapping {
  return Object.fromEntries(columns.map(({ column, field, unit }) => [column, { field, unit }]))
}
