import {
  DOMAIN_ERROR_CODES,
  DomainError,
  LOOKUP_ENTITY_BY_KIND,
  LOOKUP_REASON_DOMAIN_BY_KIND,
  type LookupKind,
  type LookupListTotals,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type {
  LookupCreateByKind,
  LookupListQuery,
  LookupReference,
  LookupReferenceRegistry,
  LookupRowByKind,
  LookupService,
  LookupUpdateByKind,
} from './index.js'
import { isUniqueViolation } from '../org/support.js'
import { dateOrNull, RowRepository, type RowScope } from './repository.js'

/**
 * `LookupService` and `LookupReferenceRegistry` (`kernel/lookups/index.ts`) over the
 * seven A-6 tables (migrations 0102 and 0611). One implementation, config-driven, for the
 * reason the interface's own doc comment gives: they differ by three or four columns and
 * share every rule that matters — an eighth lookup is a row in `LOOKUP_CONFIG` below,
 * never an eighth service. `exchange-houses` cost exactly that: three lines and a table.
 *
 * `ss-reasons` and `advance-reasons` (PD-571) are the two kinds without a table of their
 * own: each is `reason_code` narrowed to one domain, archived through `retired_at`. The
 * config carries both facts, and every statement below reads them from here, so a list,
 * a count, an edit and an archive can never reach another domain's row.
 */

type LookupConfig = {
  /** `LOOKUP_ENTITY_BY_KIND[kind]` — kept alongside the columns so both live in one place. */
  table: string
  /** Columns beyond `id` / `archived_at`, in the order the CREATE payload carries them. */
  createColumns: readonly string[]
  /** `retired_at` for the reason kinds; `archived_at` otherwise. */
  archivedColumn?: string
  /** The `reason_code.domain` a reason kind is pinned to. */
  scope?: { column: string; value: string }
  reason?: boolean
}

function reasonKind(domain: string): LookupConfig {
  return {
    table: 'reason_code',
    createColumns: ['name_ar', 'name_en'],
    archivedColumn: 'retired_at',
    scope: { column: 'domain', value: domain },
    reason: true,
  }
}

const LOOKUP_CONFIG: Record<LookupKind, LookupConfig> = {
  nationalities: { table: LOOKUP_ENTITY_BY_KIND.nationalities, createColumns: ['code', 'name_ar', 'name_en'] },
  'contract-types': {
    table: LOOKUP_ENTITY_BY_KIND['contract-types'],
    createColumns: ['name_ar', 'name_en'],
  },
  banks: { table: LOOKUP_ENTITY_BY_KIND.banks, createColumns: ['name_ar', 'name_en', 'swift'] },
  'exchange-houses': {
    table: LOOKUP_ENTITY_BY_KIND['exchange-houses'],
    createColumns: ['name_ar', 'name_en'],
  },
  'allowance-types': {
    table: LOOKUP_ENTITY_BY_KIND['allowance-types'],
    createColumns: ['name_ar', 'kind', 'taxable', 'prorated'],
  },
  'settlement-categories': {
    table: LOOKUP_ENTITY_BY_KIND['settlement-categories'],
    createColumns: ['name_ar', 'sign'],
  },
  'non-labor-kinds': { table: LOOKUP_ENTITY_BY_KIND['non-labor-kinds'], createColumns: ['name_ar'] },
  'ss-reasons': reasonKind(LOOKUP_REASON_DOMAIN_BY_KIND['ss-reasons']),
  'advance-reasons': reasonKind(LOOKUP_REASON_DOMAIN_BY_KIND['advance-reasons']),
  'rules-reasons': reasonKind(LOOKUP_REASON_DOMAIN_BY_KIND['rules-reasons']),
  'leave-correction-reasons': reasonKind(LOOKUP_REASON_DOMAIN_BY_KIND['leave-correction-reasons']),
}

function archivedColumnOf(kind: LookupKind): string {
  return LOOKUP_CONFIG[kind].archivedColumn ?? 'archived_at'
}

const NAME_ONLY_KINDS = new Set<LookupKind>([
  'contract-types', 'banks', 'allowance-types', 'settlement-categories', 'non-labor-kinds', 'exchange-houses',
])

function nameOnly(kind: LookupKind): boolean {
  return NAME_ONLY_KINDS.has(kind)
}

function nameSearch(kind: LookupKind, prefix = ''): string {
  const nameAr = `${prefix}name_ar`
  return LOOKUP_CONFIG[kind].createColumns.includes('name_en')
    ? `(${nameAr} ILIKE $N OR ${prefix}name_en ILIKE $N)`
    : `${nameAr} ILIKE $N`
}

function nameConflict(kind: LookupKind, name: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.LookupNameExists,
    status: 409,
    messageAr: `الاسم «${name}» مستخدم بالفعل`,
    messageEn: `name already exists: ${name}`,
    details: { kind, name_ar: name },
  })
}

function repositoryFor(kind: LookupKind): RowRepository {
  const { table, archivedColumn, scope } = LOOKUP_CONFIG[kind]
  const rowScope: RowScope = {}
  if (archivedColumn) rowScope.archivedColumn = archivedColumn
  if (scope) rowScope.scope = scope
  return new RowRepository(table, rowScope)
}

/** Pushes the kind's scope predicate (if any) onto `conditions`/`values`, aliased by `prefix`. */
function pushScope(kind: LookupKind, conditions: string[], values: unknown[], prefix = ''): void {
  const scope = LOOKUP_CONFIG[kind].scope
  if (!scope) return
  values.push(scope.value)
  conditions.push(`${prefix}${scope.column} = $${values.length}`)
}

function updateColumnsFor(kind: LookupKind): readonly string[] {
  // Only nationality retains a code; the remaining lookup kinds are name based.
  return LOOKUP_CONFIG[kind].createColumns.filter((column) => column !== 'code')
}

function toRow<K extends LookupKind>(
  kind: K,
  raw: Record<string, unknown>,
  usageCount: number,
): LookupRowByKind[K] {
  const row: Record<string, unknown> = { id: raw['id'] }
  for (const column of LOOKUP_CONFIG[kind].createColumns) row[column] = raw[column]
  row['archived_at'] = dateOrNull(raw[archivedColumnOf(kind)])
  row['usage_count'] = usageCount
  return row as LookupRowByKind[K]
}

/**
 * What a "use" of a lookup row is, in ONE place — the count on the archive dialog and
 * the refusal `assertReferenceable` issues read the SAME list (index.ts's own note on
 * why two lists would drift). References from payroll and billing are listed here too.
 */
const REFERENCES: readonly LookupReference[] = [
  {
    kind: 'nationalities',
    table: 'person',
    column: 'nationality_id',
    // An archived person does not hold a nationality "in use" (index.ts's example).
    liveWhere: 'archived_at IS NULL',
  },
  {
    kind: 'contract-types',
    table: 'employment_contract',
    column: 'contract_type_id',
    liveWhere: "status = 'active'",
  },
  {
    kind: 'exchange-houses',
    table: 'person_disbursement_profile',
    column: 'exchange_house_id',
    // Every profile that ever named this house counts, for `banks`' reason below. Rows
    // written before 0611 carry the house as text with no id and are NOT counted: the
    // count is what an archive decision is taken on, and a string this registry cannot
    // join on is not a reference it can honestly claim to have found.
    liveWhere: null,
  },
  {
    kind: 'banks',
    table: 'person_disbursement_profile',
    column: 'bank_id',
    // `person_disbursement_profile` is dated (`valid_from`/`valid_to`), but scoping
    // "live" to as-of today would mean computing a business date here — CONVENTIONS
    // §3 keeps that in ONE helper (platform/time.ts) and forbids it ad hoc. Every
    // profile that ever named this bank counts, which is also the more conservative
    // read for an archive decision: a bank paid through last quarter is still a bank
    // an operator should see before retiring it.
    liveWhere: null,
  },
  { kind: 'allowance-types', table: 'contract_allowance', column: 'allowance_type_id', liveWhere: null },
  { kind: 'settlement-categories', table: 'payslip_line', column: 'settlement_category_id', liveWhere: null },
  { kind: 'non-labor-kinds', table: 'non_labor_item', column: 'kind_id', liveWhere: null },
  {
    // PD-571. A P-8 acknowledgement is history; every one that cited the reason counts.
    kind: 'ss-reasons',
    table: 'ss_assessment',
    column: 'warning_reason_code_id',
    liveWhere: null,
  },
  {
    kind: 'advance-reasons',
    table: 'advance_recovery',
    column: 'write_off_reason_code_id',
    liveWhere: null,
  },
  {
    // PD-673 R9 / §12.0b A-9/A-10: a `fingerprint_exempt_policy` of `standard` that
    // targets the exempt cohort is saved only against a mandatory reason, and that
    // reason is recorded on the audit event the save writes — the rule row itself
    // carries no reason column, exactly as `saveRule()`'s other audited writes do.
    // `reason_code.reason_code_id` is the count, so a reason still cited by a rule
    // save cannot be archived out from under it.
    kind: 'rules-reasons',
    table: 'audit_event',
    column: 'reason_code_id',
    liveWhere: null,
  },
]

export class PgLookupReferenceRegistry implements LookupReferenceRegistry {
  all(): readonly LookupReference[] {
    return REFERENCES
  }

  forKind(kind: LookupKind): readonly LookupReference[] {
    return REFERENCES.filter((reference) => reference.kind === kind)
  }
}

async function usageCountsFor(kind: LookupKind, ids: readonly string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>(ids.map((id) => [id, 0]))
  if (ids.length === 0) return counts

  const registry = new PgLookupReferenceRegistry()
  for (const reference of registry.forKind(kind)) {
    const where = reference.liveWhere
      ? `${reference.column} = ANY($1) AND ${reference.liveWhere}`
      : `${reference.column} = ANY($1)`
    const { rows } = await appPool().query<{ col: string; count: string }>(
      `SELECT ${reference.column} AS col, count(*)::text AS count
         FROM ${reference.table} WHERE ${where} GROUP BY ${reference.column}`,
      [ids],
    )
    for (const row of rows) {
      counts.set(row.col, (counts.get(row.col) ?? 0) + Number(row.count))
    }
  }
  return counts
}

export class PgLookupService implements LookupService {
  async list<K extends LookupKind>(kind: K, query: LookupListQuery = {}): Promise<LookupRowByKind[K][]> {
    const { table } = LOOKUP_CONFIG[kind]
    const conditions: string[] = []
    const values: unknown[] = []
    pushScope(kind, conditions, values)
    if (!query.includeArchived) conditions.push(`${archivedColumnOf(kind)} IS NULL`)
    if (query.q) {
      values.push(`%${query.q}%`)
      conditions.push(LOOKUP_CONFIG[kind].reason
        ? `name_ar ILIKE $${values.length}`
        : nameOnly(kind)
          ? nameSearch(kind).replaceAll('$N', `$${values.length}`)
          : `(code ILIKE $${values.length} OR name_ar ILIKE $${values.length})`)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT * FROM ${table} ${where} ORDER BY ${LOOKUP_CONFIG[kind].reason || nameOnly(kind) ? 'name_ar' : 'code'}`,
      values,
    )
    const ids = rows.map((row) => row['id'] as string)
    const counts = await usageCountsFor(kind, ids)
    return rows.map((row) => toRow(kind, row, counts.get(row['id'] as string) ?? 0))
  }

  async listPage<K extends LookupKind>(
    kind: K,
    query: LookupListQuery,
    page: PageWindow,
  ): Promise<{
    rows: LookupRowByKind[K][]
    total_row_count: number
    totals: LookupListTotals
  }> {
    const { table } = LOOKUP_CONFIG[kind]
    const archivedColumn = archivedColumnOf(kind)
    const conditions: string[] = []
    const values: unknown[] = []
    pushScope(kind, conditions, values, 'l.')
    if (!query.includeArchived) conditions.push(`l.${archivedColumn} IS NULL`)
    if (query.q) {
      values.push(`%${query.q}%`)
      conditions.push(LOOKUP_CONFIG[kind].reason
        ? `l.name_ar ILIKE $${values.length}`
        : nameOnly(kind)
          ? nameSearch(kind, 'l.').replaceAll('$N', `$${values.length}`)
          : `(l.code ILIKE $${values.length} OR l.name_ar ILIKE $${values.length})`)
    }
    const references = new PgLookupReferenceRegistry().forKind(kind)
    const usageExpressions = references.map((reference, index) => {
      const alias = `ref_${index}`
      return `(SELECT count(*) FROM ${reference.table} ${alias} WHERE ${alias}.${reference.column} = l.id${
        reference.liveWhere ? ` AND ${reference.liveWhere}` : ''
      })`
    })
    const usageCount = usageExpressions.length > 0 ? `(${usageExpressions.join(' + ')})::int` : '0::int'
    const response = await pagedList<Record<string, unknown>, LookupListTotals>(appPool(), {
      // The totals below read `archived_at`; a reason kind exposes its `retired_at` under that name.
      select: `l.*, ${archivedColumn === 'archived_at' ? '' : `l.${archivedColumn} AS archived_at, `}${usageCount} AS usage_count`,
      from: `${table} l`,
      where: conditions.join(' AND '),
      values,
      orderBy: [LOOKUP_CONFIG[kind].reason || nameOnly(kind) ? 'name_ar ASC' : 'code ASC', 'id ASC'],
      aggregates: {
        archived_count: 'count(*) FILTER (WHERE archived_at IS NOT NULL)::int',
        unreferenced_count: 'count(*) FILTER (WHERE usage_count = 0)::int',
      },
      mapRow: (raw) => toRow(kind, raw, Number(raw['usage_count'] ?? 0)),
      mapTotals: (raw) => ({
        archived_count: Number(raw['archived_count'] ?? 0),
        unreferenced_count: Number(raw['unreferenced_count'] ?? 0),
      }),
      page,
    })
    return response as {
      rows: LookupRowByKind[K][]
      total_row_count: number
      totals: LookupListTotals
    }
  }

  async get<K extends LookupKind>(kind: K, id: string): Promise<LookupRowByKind[K]> {
    const { table } = LOOKUP_CONFIG[kind]
    const conditions = ['id = $1']
    const values: unknown[] = [id]
    pushScope(kind, conditions, values)
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT * FROM ${table} WHERE ${conditions.join(' AND ')}`,
      values,
    )
    const row = rows[0]
    // «does not exist» is what `notFoundOn404` maps to a 404; a reason kind's scope makes
    // another domain's id land here too.
    if (!row) throw new Error(`${table} ${id} does not exist`)
    const counts = await usageCountsFor(kind, [id])
    return toRow(kind, row, counts.get(id) ?? 0)
  }

  async create<K extends LookupKind>(
    kind: K,
    input: LookupCreateByKind[K],
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]> {
    const { table, createColumns, scope } = LOOKUP_CONFIG[kind]
    const id = ulid()
    try {
      return await inTransaction(async () => {
        const repo = repositoryFor(kind)
        const raw = await repo.insert(
          id,
          createColumns,
          input as Record<string, unknown>,
          ctx,
          scope ? { [scope.column]: scope.value } : {},
        )
        return toRow(kind, raw, 0)
      })
    } catch (error) {
      const constraint = nameOnly(kind)
        ? `${table}_name_ar_live_key`
        : LOOKUP_CONFIG[kind].reason
        ? 'reason_code_entity_domain_name_key'
        : scope ? `${table}_${scope.column}_code_key` : `${table}_code_key`
      if (isUniqueViolation(error, constraint)) {
        if (nameOnly(kind) || LOOKUP_CONFIG[kind].reason) {
          const name = String((input as Record<string, unknown>)['name_ar'])
          if (nameOnly(kind)) throw nameConflict(kind, name)
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.LookupCodeExists,
            status: 409,
            messageAr: `السبب «${name}» موجود مسبقاً`,
            messageEn: `reason name already exists: ${name}`,
            details: { kind, name_ar: name },
          })
        }
        const code = String((input as Record<string, unknown>)['code'])
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.LookupCodeExists,
          status: 409,
          messageAr: `الرمز «${code}» مستخدم من قبل في هذه القائمة (بما فيها القيم المؤرشفة)`,
          messageEn: `code "${code}" already exists in ${kind} (archived rows included)`,
          details: { kind, code },
        })
      }
      throw error
    }
  }

  async update<K extends LookupKind>(
    kind: K,
    id: string,
    input: LookupUpdateByKind[K],
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]> {
    try { return await inTransaction(async () => {
      const repo = repositoryFor(kind)
      const raw = await repo.update(id, updateColumnsFor(kind), input as Record<string, unknown>, ctx)
      const counts = await usageCountsFor(kind, [id])
      return toRow(kind, raw, counts.get(id) ?? 0)
    }) } catch (error) {
      if (nameOnly(kind) && isUniqueViolation(error, `${LOOKUP_CONFIG[kind].table}_name_ar_live_key`)) {
        throw nameConflict(kind, String((input as Record<string, unknown>)['name_ar']))
      }
      throw error
    }
  }

  async archive<K extends LookupKind>(
    kind: K,
    id: string,
    input: { reason: string | null },
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]> {
    return inTransaction(async () => {
      if (LOOKUP_CONFIG[kind].reason) {
        const { rows } = await appPool().query<{ system_key: string }>(
          `SELECT system_key FROM reason_code
            WHERE id = $1 AND legal_entity_id = $2 AND system_key IS NOT NULL`,
          [id, ctx.legalEntityId ?? null],
        )
        if (rows[0]) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'سبب يستخدمه النظام ولا يمكن إيقافه',
            messageEn: 'a system reason cannot be retired',
            details: { system_key: rows[0].system_key },
          })
        }
      }
      const repo = repositoryFor(kind)
      const raw = await repo.archive(id, input.reason, ctx)
      const counts = await usageCountsFor(kind, [id])
      return toRow(kind, raw, counts.get(id) ?? 0)
    })
  }

  async unarchive<K extends LookupKind>(
    kind: K,
    id: string,
    input: { reason: string | null },
    ctx: WriteContext,
  ): Promise<LookupRowByKind[K]> {
    try { return await inTransaction(async () => {
      const repo = repositoryFor(kind)
      const raw = await repo.unarchive(id, input.reason, ctx)
      const counts = await usageCountsFor(kind, [id])
      return toRow(kind, raw, counts.get(id) ?? 0)
    }) } catch (error) {
      if (nameOnly(kind) && isUniqueViolation(error, `${LOOKUP_CONFIG[kind].table}_name_ar_live_key`)) {
        const current = await this.get(kind, id)
        throw nameConflict(kind, current.name_ar)
      }
      throw error
    }
  }

  /**
   * The service half of "never free text" (§7-7): refuses a NEW reference to an
   * archived row and keeps every existing one resolving (INV-10) — this method never
   * touches the row, only reads whether it is archived.
   */
  async assertReferenceable(kind: LookupKind, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return
    const { table, scope } = LOOKUP_CONFIG[kind]
    if (scope) {
      // PD-571: `reason_code`'s FK accepts every domain; this kind accepts only its own.
      const { rows: known } = await appPool().query<{ id: string }>(
        `SELECT id FROM ${table} WHERE id = ANY($1) AND ${scope.column} = $2`,
        [ids, scope.value],
      )
      const knownIds = new Set(known.map((row) => row.id))
      const unknownIds = ids.filter((candidate) => !knownIds.has(candidate))
      if (unknownIds.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'السبب المختار ليس من هذه القائمة المرجعية — اختر سبباً من القائمة',
          messageEn: `reason ${unknownIds.join(', ')} is not a ${kind} row (reason_code.domain = '${scope.value}')`,
          details: { kind, ids: unknownIds, field: 'reason_code_id' },
        })
      }
    }
    const archivedColumn = archivedColumnOf(kind)
    const { rows } = await appPool().query<{ id: string }>(
      `SELECT id FROM ${table} WHERE id = ANY($1) AND ${archivedColumn} IS NOT NULL`,
      [ids],
    )
    if (rows.length === 0) return

    const archivedIds = rows.map((row) => row.id)
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ArchivedReference,
      status: 409,
      messageAr: 'لا يمكن الإشارة إلى قيمة مؤرشفة من القائمة — السجل موجود والمرجع الجديد مرفوض',
      messageEn: `cannot create a new reference to an archived ${kind} row`,
      details: { kind, ids: archivedIds },
    })
  }
}
