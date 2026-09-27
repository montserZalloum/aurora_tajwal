import {
  DOMAIN_ERROR_CODES,
  DomainError,
  FieldNotFilterable,
  Hours,
  reportDecimalFilterValueSchema,
  type FilterTree,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import { STATIC_ENUM_DOMAINS } from './enum-domains.js'

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/
const NUMERIC_TYPES = new Set(['money', 'hours', 'int', 'decimal', 'ratio'])
const NUMERIC_OPS = new Set(['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_null'])
const BOOLEAN_OPS = new Set(['eq', 'neq', 'in', 'not_in', 'is_true', 'is_false', 'is_null'])
const STRING_OPS = new Set(['eq', 'neq', 'in', 'not_in', 'contains', 'is_null'])
const ORDERED_OPS = new Set(['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_null'])

type LeafValue = string | boolean

function postgresType(field: SemanticFieldRow): string {
  if (NUMERIC_TYPES.has(field.data_type)) return 'numeric'
  if (field.data_type === 'bool') return 'boolean'
  if (field.data_type === 'date') return 'date'
  if (field.data_type === 'instant') return 'timestamptz'
  return 'text'
}

function filterValueError(field: SemanticFieldRow, messageEn: string, value?: unknown): never {
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'قيمة مرشح التقرير لا تطابق نوع الحقل',
    messageEn,
    details: { field: field.key, data_type: field.data_type, ...(value === undefined ? {} : { value }) },
  })
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function isIsoInstant(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/.exec(value)
  if (!match || !isIsoDate(match[1]!)) return false
  if (Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) return false
  if (match[6] !== undefined && (Number(match[6]) > 15 || Number(match[7]) > 59)) return false
  return Number.isFinite(Date.parse(value))
}

function assertOperator(field: SemanticFieldRow, op: string): void {
  const allowed = field.data_type === 'bool'
    ? BOOLEAN_OPS
    : NUMERIC_TYPES.has(field.data_type)
      ? NUMERIC_OPS
      : field.data_type === 'date' || field.data_type === 'instant'
        ? ORDERED_OPS
        : STRING_OPS
  if (!allowed.has(op)) {
    filterValueError(field, `operator ${op} is not valid for ${field.data_type}`)
  }
}

function assertScalar(field: SemanticFieldRow, value: LeafValue): LeafValue {
  if (NUMERIC_TYPES.has(field.data_type)) {
    if (typeof value !== 'string' || !reportDecimalFilterValueSchema.safeParse(value).success) {
      filterValueError(field, `filter value for ${field.key} must be a decimal string`, value)
    }
    if (field.data_type === 'int' && !/^-?\d+$/.test(value)) {
      filterValueError(field, `filter value for ${field.key} must be an integer string`, value)
    }
    if (field.data_type === 'hours' && field.source_expr.endsWith('_seconds')) {
      try {
        return Hours.fromDecimalHours(value).seconds.toString()
      } catch {
        filterValueError(field, `filter value for ${field.key} must represent whole seconds`, value)
      }
    }
    return value
  }

  if (field.data_type === 'bool') {
    if (typeof value !== 'boolean') filterValueError(field, `filter value for ${field.key} must be boolean`, value)
    return value
  }
  if (typeof value !== 'string') {
    filterValueError(field, `filter value for ${field.key} must be a string`, value)
  }
  if (field.data_type === 'enum' && field.enum_source) {
    const allowed = STATIC_ENUM_DOMAINS[field.enum_source]
    if (allowed && !allowed.includes(value)) {
      filterValueError(field, `filter value for ${field.key} is not in ${field.enum_source}`, value)
    }
  }
  if (field.data_type === 'date' && !isIsoDate(value)) {
    filterValueError(field, `filter value for ${field.key} must be an ISO calendar date`, value)
  }
  if (field.data_type === 'instant' && !isIsoInstant(value)) {
    filterValueError(field, `filter value for ${field.key} must be an ISO instant`, value)
  }
  return value
}

function normalizeValue(field: SemanticFieldRow, op: string, value: unknown): unknown {
  assertOperator(field, op)
  if (op === 'is_true' || op === 'is_false' || op === 'is_null') return undefined
  if (op === 'in' || op === 'not_in') {
    if (!Array.isArray(value)) filterValueError(field, `${op} requires a value list`, value)
    return value.map((item) => assertScalar(field, item as LeafValue))
  }
  if (op === 'between') {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || !('from' in value) || !('to' in value)) {
      filterValueError(field, 'between requires a lower and optional upper value', value)
    }
    const range = value as { from: unknown; to: unknown }
    const from = assertScalar(field, range.from as LeafValue)
    const to = range.to === null ? null : assertScalar(field, range.to as LeafValue)
    return { from, to }
  }
  if (value === undefined) filterValueError(field, `${op} requires a value`)
  return assertScalar(field, value as LeafValue)
}

function fieldFor(key: string, fields: readonly SemanticFieldRow[]): SemanticFieldRow {
  const field = fields.find((candidate) => candidate.key === key)
  if (!field || !IDENTIFIER.test(field.source_expr)) {
    throw new FieldNotFilterable({ field: key, use: 'filter' })
  }
  return field
}

/** A-21's compiler is deliberately separate from Phase 0's targeting `toSql`. */
export function compileReportFilter(
  tree: FilterTree,
  fields: readonly SemanticFieldRow[],
  values: unknown[],
): string {
  const compile = (node: FilterTree): string => {
    if ('all' in node) return `(${node.all.map(compile).join(' AND ') || 'TRUE'})`
    if ('any' in node) return `(${node.any.map(compile).join(' OR ') || 'FALSE'})`
    if ('not' in node) return `(NOT ${compile(node.not)})`

    const field = fieldFor(node.field, fields)
    const column = `r.${field.source_expr}`
    const type = postgresType(field)
    const compareColumn = `${column}::${type}`
    const normalized = normalizeValue(field, node.op, node.value)
    const bind = (value: unknown, array = false): string => {
      values.push(value)
      const position = values.length
      return array ? `$${position}::${type}[]` : `$${position}::${type}`
    }

    switch (node.op) {
      case 'eq': {
        const parameter = bind(normalized)
        return `(${column} IS NOT NULL AND ${compareColumn} = ${parameter})`
      }
      case 'neq': {
        const parameter = bind(normalized)
        return `(${column} IS NULL OR ${compareColumn} IS DISTINCT FROM ${parameter})`
      }
      case 'in': {
        const parameter = bind(normalized, true)
        return `(${column} IS NOT NULL AND ${compareColumn} = ANY(${parameter}))`
      }
      case 'not_in': {
        const parameter = bind(normalized, true)
        return `(${column} IS NULL OR ${compareColumn} <> ALL(${parameter}))`
      }
      case 'contains': {
        const parameter = bind(normalized, false)
        return `(${column} IS NOT NULL AND POSITION(${parameter} IN ${column}::text) > 0)`
      }
      case 'gt': {
        const parameter = bind(normalized)
        return `(${column} IS NOT NULL AND ${compareColumn} > ${parameter})`
      }
      case 'gte': {
        const parameter = bind(normalized)
        return `(${column} IS NOT NULL AND ${compareColumn} >= ${parameter})`
      }
      case 'lt': {
        const parameter = bind(normalized)
        return `(${column} IS NOT NULL AND ${compareColumn} < ${parameter})`
      }
      case 'lte': {
        const parameter = bind(normalized)
        return `(${column} IS NOT NULL AND ${compareColumn} <= ${parameter})`
      }
      case 'between': {
        const range = normalized as { from: string | boolean; to: string | boolean | null }
        const lower = bind(range.from)
        const upper = range.to === null ? null : bind(range.to)
        return `(${column} IS NOT NULL AND ${compareColumn} >= ${lower}${upper ? ` AND ${compareColumn} <= ${upper}` : ''})`
      }
      case 'is_true':
        return `(${column} IS TRUE)`
      case 'is_false':
        return `(${column} IS FALSE)`
      case 'is_null':
        return `(${column} IS NULL)`
    }
  }

  return compile(tree)
}
