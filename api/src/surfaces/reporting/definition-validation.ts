import {
  DOMAIN_ERROR_CODES,
  DomainError,
  FieldNotFilterable,
  type FilterTree,
  type ReportDefinition,
  type SemanticFieldRow,
} from '@tajwal/contracts'
import { MissingScopeContext, type ScopeContext } from '../../kernel/iam/index.js'
import { STATIC_ENUM_DOMAINS } from './enum-domains.js'
import { semanticFieldsForRoot } from './semantic.service.js'
import { SERVED_REPORT_ROOTS } from './root-permissions.js'

export type DefinitionPhase = 'save' | 'publish' | 'preview' | 'run'

export type ValidatedDefinition = {
  fields: SemanticFieldRow[]
  byKey: Map<string, SemanticFieldRow>
  columns: string[]
}

function invalidRoot(root: string): never {
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'جذر التقرير غير معروف',
    messageEn: `unknown report root ${root}`,
    details: { root },
  })
}

export function requireFieldVisibility(ctx: ScopeContext): void {
  if (ctx.fieldVisibility === undefined) throw new MissingScopeContext('reporting field visibility')
}

export function visibilityOf(field: SemanticFieldRow, ctx: ScopeContext): 'visible' | 'masked' | 'hidden' {
  if (!field.visibility_entity || !field.visibility_field) return 'visible'
  return ctx.fieldVisibility?.[field.visibility_entity]?.[field.visibility_field] ?? 'visible'
}

function filterLeaves(tree: FilterTree | null): Array<{ field: string }> {
  if (!tree) return []
  if ('all' in tree) return tree.all.flatMap((node) => filterLeaves(node))
  if ('any' in tree) return tree.any.flatMap((node) => filterLeaves(node))
  if ('not' in tree) return filterLeaves(tree.not)
  return [{ field: tree.field }]
}

function filterValues(tree: FilterTree | null): Array<{ field: string; value: unknown }> {
  if (!tree) return []
  if ('all' in tree) return tree.all.flatMap((node) => filterValues(node))
  if ('any' in tree) return tree.any.flatMap((node) => filterValues(node))
  if ('not' in tree) return filterValues(tree.not)
  return tree.op === 'is_null' || tree.op === 'is_true' || tree.op === 'is_false'
    ? []
    : [{ field: tree.field, value: tree.value }]
}

function validateEnumFilters(
  tree: FilterTree | null,
  byKey: Map<string, SemanticFieldRow>,
): void {
  const valuesByKey = new Map<string, Set<string>>()
  for (const leaf of filterValues(tree)) {
    const field = byKey.get(leaf.field)
    if (!field || field.data_type !== 'enum' || !field.enum_source) continue
    const values = valuesByKey.get(field.key) ?? new Set<string>()
    const candidates = Array.isArray(leaf.value)
      ? leaf.value
      : typeof leaf.value === 'object' && leaf.value !== null
        ? [(leaf.value as { from?: unknown; to?: unknown }).from, (leaf.value as { from?: unknown; to?: unknown }).to]
        : [leaf.value]
    for (const candidate of candidates) if (typeof candidate === 'string') values.add(candidate)
    valuesByKey.set(field.key, values)
  }

  for (const [key, candidates] of valuesByKey) {
    const field = byKey.get(key)!
    const allowed = field.enum_source ? STATIC_ENUM_DOMAINS[field.enum_source] : undefined
    if (!allowed) continue
    const requested = [...candidates]
    if (requested.some((value) => !allowed.includes(value))) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'قيمة مرشح التقرير غير موجودة في مصدر التعداد',
        messageEn: `filter values for ${key} are not in ${field.enum_source}`,
        details: { field: key, enum_source: field.enum_source },
      })
    }
  }
}

function scopeKindPin(tree: FilterTree | null): string | null {
  if (!tree || 'not' in tree) return null
  if ('all' in tree) {
    const pins = tree.all.map(scopeKindPin).filter((pin): pin is string => pin !== null)
    const unique = [...new Set(pins)]
    return unique.length === 1 ? unique[0]! : null
  }
  if ('any' in tree) {
    const pins = tree.any.map(scopeKindPin)
    return pins.length > 0 && pins.every((pin) => pin !== null) && new Set(pins).size === 1
      ? pins[0]!
      : null
  }
  return tree.field === 'scope_kind' && tree.op === 'eq' && typeof tree.value === 'string'
    ? tree.value
    : null
}

function requireProfitabilityLevel(root: string, definition: ReportDefinition): void {
  if (root !== 'profitability' || definition.totals.length === 0) return
  if (scopeKindPin(definition.filters) === null) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'تعريف التقرير أو معاملاته غير صالحة',
      messageEn: 'profitability totals require one scope_kind equality filter',
      details: { field: 'scope_kind' },
    })
  }
}

/** Centralizes save, publish, preview and run checks so none can widen visibility. */
export async function validateReportDefinition(
  root: string,
  definition: ReportDefinition,
  ctx: ScopeContext,
  phase: DefinitionPhase,
): Promise<ValidatedDefinition> {
  requireFieldVisibility(ctx)
  if (!SERVED_REPORT_ROOTS.has(root)) invalidRoot(root)
  const fields = await semanticFieldsForRoot(root)
  if (fields.length === 0) invalidRoot(root)
  const byKey = new Map(fields.map((field) => [field.key, field]))
  const requireField = (key: string, use: 'filter' | 'group_by' | 'sort' | 'totals' | 'column'): SemanticFieldRow => {
    const field = byKey.get(key)
    if (!field) throw new FieldNotFilterable({ field: key, use: use === 'column' ? 'filter' : use })
    return field
  }

  const columns: string[] = []
  for (const key of definition.columns) {
    const field = requireField(key, 'column')
    if (visibilityOf(field, ctx) === 'hidden') {
      if (phase === 'run') continue
      throw new FieldNotFilterable({ field: key, use: 'filter', visibility: 'hidden' })
    }
    columns.push(key)
  }

  for (const { field: key } of filterLeaves(definition.filters)) {
    const field = requireField(key, 'filter')
    const visibility = visibilityOf(field, ctx)
    if (visibility !== 'visible') throw new FieldNotFilterable({ field: key, use: 'filter', visibility })
  }
  validateEnumFilters(definition.filters, byKey)
  for (const key of definition.group_by) {
    const field = requireField(key, 'group_by')
    const visibility = visibilityOf(field, ctx)
    if (visibility !== 'visible') throw new FieldNotFilterable({ field: key, use: 'group_by', visibility })
  }
  for (const { field: key } of definition.sort) {
    const field = requireField(key, 'sort')
    const visibility = visibilityOf(field, ctx)
    if (visibility !== 'visible') throw new FieldNotFilterable({ field: key, use: 'sort', visibility })
  }
  for (const key of definition.totals) {
    const field = requireField(key, 'totals')
    const visibility = visibilityOf(field, ctx)
    if (visibility === 'hidden') throw new FieldNotFilterable({ field: key, use: 'totals', visibility })
    if (!field.summable) throw new FieldNotFilterable({ field: key, use: 'totals' })
    // R-10 masks the aggregate itself and keeps its row_count, avoiding a value leak.
  }

  requireProfitabilityLevel(root, definition)

  return { fields, byKey, columns }
}
