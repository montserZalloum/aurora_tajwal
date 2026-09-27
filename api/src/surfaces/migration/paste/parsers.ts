import { Dec, OPEN_REVIEW_KINDS, TRANSFER_KINDS } from '@tajwal/contracts'

export type ParsedPasteCell = {
  value: unknown
  display: unknown
  decimal?: InstanceType<typeof Dec>
  scale?: number
  warnings?: string[]
}

export class PasteCellParseError extends Error {}

export function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => {
    const code = digit.codePointAt(0) ?? 0
    const zero = code >= 0x06f0 ? 0x06f0 : 0x0660
    return String(code - zero)
  })
}

function textCell(raw: string): string {
  if (/[\u00a0\u202f]/u.test(raw)) throw new PasteCellParseError('nonbreaking spaces are not accepted in mapped text or codes')
  return raw.trim()
}

const IDENTIFIER_FIELDS = new Set([
  'job_number', 'voucher_no', 'ss_number', 'hold_reason_code_id', 'leave_type_id',
  'employment_contract_id', 'source_ref',
])
const INFORMATIONAL_FIELDS = new Set(['person_name', 'note'])
const FORMAT_CONTROLS = /\p{Cf}/u

function unsignedInteger(value: string): number {
  if (!/^\d+$/.test(value)) throw new PasteCellParseError('expected a nonnegative integer')
  const parsed = BigInt(value)
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) throw new PasteCellParseError('integer is outside the supported range')
  return Number(parsed)
}

function decimalCell(raw: string, options: { minScale?: number; maxScale: number; nonnegative?: boolean }): ParsedPasteCell {
  const value = normalizeDigits(textCell(raw))
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
    throw new PasteCellParseError('expected an exact decimal string using Western or Arabic-Indic digits')
  }
  const scale = value.includes('.') ? value.length - value.indexOf('.') - 1 : 0
  if (scale > options.maxScale) {
    throw new PasteCellParseError(`decimal has ${scale} places; at most ${options.maxScale} are allowed`)
  }
  const decimal = new Dec(value)
  if (!decimal.isFinite()) throw new PasteCellParseError('decimal is not finite')
  if (options.nonnegative && decimal.isNegative()) throw new PasteCellParseError('value must be nonnegative')
  const display = decimalText(decimal, Math.max(options.minScale ?? 0, scale))
  return { value: display, display, decimal, scale }
}

export function decimalText(decimal: InstanceType<typeof Dec>, scale: number): string {
  const canonical = decimal.toString()
  const parts = canonical.split('.')
  const whole = parts[0] ?? '0'
  const fraction = parts[1] ?? ''
  if (fraction.length > scale) return canonical
  return scale === 0 ? whole : `${whole}.${fraction.padEnd(scale, '0')}`
}

function dateCell(raw: string): string {
  const value = normalizeDigits(textCell(raw))
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new PasteCellParseError('date must use YYYY-MM-DD; broken text dates are not guessed')
  const yearText = match[1]
  const monthText = match[2]
  const dayText = match[3]
  if (!yearText || !monthText || !dayText) throw new PasteCellParseError('date must use YYYY-MM-DD')
  const year = unsignedInteger(yearText)
  const month = unsignedInteger(monthText)
  const day = unsignedInteger(dayText)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) {
    throw new PasteCellParseError('date is not a real calendar date')
  }
  return value
}

function countCell(raw: string): number {
  const parsed = decimalCell(raw, { maxScale: 0, nonnegative: true })
  const value = String(parsed.value)
  return unsignedInteger(value)
}

function booleanCell(raw: string): boolean {
  const value = textCell(raw).toLocaleLowerCase('en-US')
  if (['true', 'yes', '1', 'نعم', 'مسجل'].includes(value)) return true
  if (['false', 'no', '0', 'لا', 'غير مسجل'].includes(value)) return false
  throw new PasteCellParseError('expected an explicit true/false value')
}

function objectCell(raw: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(textCell(raw)) as unknown
  } catch {
    throw new PasteCellParseError('expected a JSON object; the cell is not interpreted as a reference')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new PasteCellParseError('expected a JSON object')
  }
  return value as Record<string, unknown>
}

function codeCell(field: string, raw: string): string {
  const value = normalizeDigits(textCell(raw))
  if (field === 'currency' && value !== 'JOD') {
    throw new PasteCellParseError('currency code must be JOD for this batch')
  }
  if (field === 'work_type' && value.includes('+')) {
    throw new PasteCellParseError('compound work types must be split and mapped explicitly')
  }
  if (field === 'disbursed_channel' && !['bank', 'cash', 'exchange_house', 'wallet'].includes(value)) {
    throw new PasteCellParseError('disbursed_channel must be one of bank, cash, exchange_house, wallet')
  }
  if (field === 'transfer_kind' && !TRANSFER_KINDS.includes(value as (typeof TRANSFER_KINDS)[number])) {
    throw new PasteCellParseError('transfer_kind is not a supported migration code')
  }
  if (field === 'review_kind' && !OPEN_REVIEW_KINDS.includes(value as (typeof OPEN_REVIEW_KINDS)[number])) {
    throw new PasteCellParseError('review_kind is not a supported review code')
  }
  return value
}

export function parsePasteCell(field: string, unit: string, raw: string, kind: string): ParsedPasteCell | undefined {
  if (raw === '') return undefined
  let sanitized = raw
  const warnings: string[] = []
  if (FORMAT_CONTROLS.test(sanitized)) {
    if (!INFORMATIONAL_FIELDS.has(field)) {
      throw new PasteCellParseError('Unicode format-control characters are not allowed in identifier or coded cells')
    }
    sanitized = sanitized.replace(/\p{Cf}/gu, '')
    warnings.push('Unicode format-control characters were stripped from informational text')
  }
  if (INFORMATIONAL_FIELDS.has(field) && /[\u00a0\u202f]/u.test(sanitized)) {
    sanitized = sanitized.replace(/[\u00a0\u202f]/gu, ' ')
    warnings.push('nonbreaking spaces were converted to ordinary spaces in informational text')
  }
  if (sanitized.trim() === '') {
    return { value: '', display: '', ...(warnings.length > 0 ? { warnings } : {}) }
  }
  try {
    const result = parseSanitizedPasteCell(field, unit, sanitized, kind)
    if (warnings.length === 0) return result
    return { ...result, warnings }
  } catch (error) {
    if (error instanceof PasteCellParseError) throw error
    throw new PasteCellParseError(`invalid ${field} value`)
  }
}

function parseSanitizedPasteCell(field: string, unit: string, raw: string, kind: string): ParsedPasteCell {
  try {
    switch (field) {
      case 'amount':
        return decimalCell(raw, { minScale: 2, maxScale: kind === 'withheld_unvouchered' || kind === 'suspense' ? 2 : 4 })
      case 'days':
        return decimalCell(raw, { minScale: 2, maxScale: 2 })
      case 'computed_value':
      case 'applied_value':
      case 'control_value':
        return decimalCell(raw, { minScale: 2, maxScale: 4 })
      case 'transfer_seconds': {
        const parsed = decimalCell(raw, { maxScale: 6, nonnegative: true })
        const seconds = unit === 'hours' ? parsed.decimal?.times(3600) : parsed.decimal
        if (!seconds?.isInteger()) throw new PasteCellParseError('duration must resolve to an integer number of seconds')
        const secondsText = seconds.toString()
        const secondsNumber = unsignedInteger(secondsText)
        return {
          value: secondsNumber,
          display: parsed.display,
          decimal: seconds,
          scale: 0,
        }
      }
      case 'installments_total':
      case 'installments_posted':
      case 'installments_scheduled': {
        const value = countCell(raw)
        return { value, display: value }
      }
      case 'job_number': {
        const value = normalizeDigits(textCell(raw))
        if (!value) throw new PasteCellParseError('job number is required')
        return { value, display: value }
      }
      case 'voucher_date':
      case 'held_since':
      case 'contract_year_anchor':
      case 'expires_on':
      case 'ss_enrolled_from':
      case 'hire_date':
      case 'control_sheet_date':
      case 'as_of_date': {
        const value = dateCell(raw)
        return { value, display: value }
      }
      case 'ss_enrolled': {
        const value = booleanCell(raw)
        return { value, display: value }
      }
      case 'transfer_from_ref':
      case 'transfer_to_ref':
      case 'review_subject_ref': {
        const value = objectCell(raw)
        return { value, display: value }
      }
      case 'disbursed_channel':
      case 'transfer_kind':
      case 'review_kind':
      case 'currency':
      case 'work_type':
      case 'amount_unit': {
        const value = codeCell(field, raw)
        return { value, display: value }
      }
      default: {
        const value = textCell(raw)
        const normalized = IDENTIFIER_FIELDS.has(field) ? normalizeDigits(value) : value
        return { value: normalized, display: normalized }
      }
    }
  } catch (error) {
    if (error instanceof PasteCellParseError) throw error
    throw new PasteCellParseError(`invalid ${field} value`)
  }
}

export function isSheetTotalLabel(raw: string): boolean {
  const value = normalizeDigits(raw)
    .normalize('NFD')
    .replace(/[\p{M}\u0640]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/[\s:：]/gu, '')
    .toLocaleLowerCase('en-US')
  if (value.includes('مجموع') || value.includes('اجمالي')) return true
  return /(?:^|[^a-z])(grandtotal|subtotal|total|sum)(?:$|[^a-z])/u.test(value)
}
