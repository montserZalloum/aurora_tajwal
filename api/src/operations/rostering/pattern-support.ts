import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  listPatternsQuerySchema,
  type FieldError,
  type ListPatternsQuery,
  type PatternRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../kernel/iam/index.js'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * Shared helpers for `pattern.service.ts`, `pattern.controller.ts` and `dedup.ts` — kept
 * in their own file and out of `index.ts` for the reason `kernel/org/support.ts` gives for
 * itself: none of this is part of `operations/rostering`'s public surface. It is not
 * imported from `kernel/org/support.ts` or from this module's `assignment-support.ts`
 * either — cross-module (and cross-lane) imports go through a module's `index.ts` only
 * (CONVENTIONS §1), and a lane's own small idiom is not part of another lane's file.
 */

export type Queryable = Pick<Tx, 'query'>

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug, not `undefined`. */
export function onlyRow<T>(rows: readonly T[], what: string, id: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`${what} ${id} does not exist`)
  return row
}

/** The same shape `kernel/org/support.ts`'s `writeContextFrom` builds, built locally. */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
  }
}

/**
 * The "does not exist" → 404 translation every module in this codebase carries: services
 * throw a plain `Error` naming the row, and only the HTTP layer knows that means 404.
 */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/** A single-boolean query param (`?include_retired=true`), tolerant of the `?a=1&a=2` form. */
export function boolParam(query: Record<string, string> | undefined, key: string): boolean | string | undefined {
  const value = query?.[key]
  if (value === undefined) return undefined
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  return value
}

/**
 * BR-14: `roster_pattern`'s ONLY mandatory scope column is `legal_entity_id` — the same
 * "ONLY legal_entity" reasoning `contract.repository.ts`'s `SCOPE_COLUMNS` gives: `scoped()`
 * fails CLOSED per dimension, so naming `site` here would answer every context that grants
 * no site scope (every staff context the phase-2 specs build, `asStaff()`'s own included)
 * with no rows at all. `site`/`department`/`period` narrow the LIST as query filters, not
 * as the mandatory data-scope predicate — that is `site`/`department`'s job in `query`, and
 * this is `scoped()`'s.
 */
export const PATTERN_SCOPE_COLUMNS = { legal_entity: 'rp.legal_entity_id' } as const

const PATTERN_ROW_COLUMNS = `
  rp.id, rp.legal_entity_id, rp.scope_site_id, rp.scope_department_id, rp.code,
  rp.name_ar, rp.name_en, rp.period_kind,
  rp.period_start::text AS period_start, rp.period_end::text AS period_end,
  rp.generated_from_cycle_id, rp.generator_version, rp.crew_offset,
  rp.sliced_from_pattern_id, rp.authored, rp.person_id, rp.dedup_of_pattern_id,
  COALESCE(agg.period_seconds, 0)::int AS period_seconds,
  COALESCE(agg.work_days, 0)::int AS work_days,
  COALESCE(agg.rest_days, 0)::int AS rest_days,
  COALESCE(agg.boundary_split_days, 0)::int AS boundary_split_days,
  rp.retired_at::text AS retired_at, rp.created_by, rp.created_at::text AS created_at
`

/**
 * Aggregates a pattern's OWN days — its whole `period_start`…`period_end`, not a queried
 * window. Used by every SINGLE-row read (`get`, `create`, `update`, `markDuplicateOf`,
 * `putDays`'s before-state); `pattern.service.ts`'s `list()` builds its own windowed
 * version because BR-14's `period_seconds` is "the pattern's own days inside the QUERIED
 * period" and a list is answering more than one pattern's own range at once.
 */
const WHOLE_PATTERN_AGGREGATE_JOIN = `
  LEFT JOIN LATERAL (
    SELECT SUM(pd.seconds)::int AS period_seconds,
           COUNT(*) FILTER (WHERE pd.day_kind = 'work')::int AS work_days,
           COUNT(*) FILTER (WHERE pd.day_kind = 'rest')::int AS rest_days,
           COUNT(*) FILTER (WHERE pd.boundary_split)::int AS boundary_split_days
      FROM pattern_day pd
     WHERE pd.roster_pattern_id = rp.id
  ) agg ON true
`

/** By id, no scope predicate — for a row this transaction just wrote itself. */
export async function readPatternRow(queryable: Queryable, id: string): Promise<PatternRow | undefined> {
  const { rows } = await queryable.query<PatternRow>(
    `SELECT ${PATTERN_ROW_COLUMNS} FROM roster_pattern rp ${WHOLE_PATTERN_AGGREGATE_JOIN} WHERE rp.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readPatternRowOrThrow(queryable: Queryable, id: string): Promise<PatternRow> {
  const row = await readPatternRow(queryable, id)
  if (!row) throw new Error(`roster_pattern ${id} does not exist`)
  return row
}

/** By id, THROUGH `scoped()`: a row outside the caller's legal entity is no row at all. */
export async function readScopedPatternRowOrThrow(id: string, ctx: ScopeContext): Promise<PatternRow> {
  const query = scoped(
    {
      text: `SELECT ${PATTERN_ROW_COLUMNS} FROM roster_pattern rp ${WHOLE_PATTERN_AGGREGATE_JOIN} WHERE rp.id = $1`,
      values: [id],
    },
    ctx,
    PATTERN_SCOPE_COLUMNS,
  )
  const { rows } = await appPool().query<PatternRow>(query.text, query.values)
  return onlyRow(rows, 'roster_pattern', id)
}

/** `'2026-05'` → `'2026-05-01'` — `period_start`'s own format, and BR-14's identity column. */
export function periodStartOf(period: string): string {
  return `${period}-01`
}

/** `'2026-05'` → `{ start: '2026-05-01', end: '2026-06-01' }` — a half-open `[start, end)` month. */
export function monthWindow(period: string): { start: string; end: string } {
  const [yearText, monthText] = period.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  return {
    start: periodStartOf(period),
    end: `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`,
  }
}

/**
 * The half-open `[start, end)` window a pattern list answers: `period`'s month alone, or
 * `period`…`period_to` inclusive, or from `period` on with no end (`'open'` — `infinity`).
 */
export function listWindow(period: string, periodTo: string | undefined): { start: string; end: string } {
  const { start } = monthWindow(period)
  if (periodTo === 'open') return { start, end: 'infinity' }
  return { start, end: monthWindow(periodTo ?? period).end }
}

/**
 * BR-14 in the query string: `GET /patterns` requires `period`, and a bare code — or any
 * other query with no period — is `422 PatternScopeRequired`, not a generic `ValidationFailed`.
 * `M` is 200 h at GAS and 168 h at Cementra/Maint in the same May 2026 (case B1); `KK` is
 * 31 d/248 h in May and 26 d/208 h in July at the same Cementra department (case B2). A
 * query without a period does not return the wrong pattern — it returns A pattern, and
 * nothing downstream can tell which.
 */
export function parseListPatternsQuery(raw: Record<string, string>): ListPatternsQuery {
  // Keep unknown keys in the candidate so the contract's strict object can reject them.
  // Selecting only known keys here would silently turn a typo into an unfiltered list.
  const candidate = {
    ...raw,
    site: raw['site'],
    department: raw['department'],
    period: raw['period'],
    period_to: raw['period_to'],
    person: raw['person'],
    include_retired: boolParam(raw, 'include_retired'),
    page: raw['page'],
    limit: raw['limit'],
  }
  const parsed = listPatternsQuerySchema.safeParse(candidate)
  if (parsed.success) {
    const { period, period_to: periodTo } = parsed.data
    if (periodTo !== undefined && periodTo !== 'open' && periodTo < period) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'نهاية الفترة (period_to) تسبق بدايتها (period)',
        messageEn: `GET /patterns: period_to ${periodTo} is before period ${period}`,
        details: { fields: [{ path: 'period_to', code: 'custom', message_en: 'period_to is before period', message_ar: 'نهاية الفترة تسبق بدايتها' }] },
      })
    }
    return parsed.data
  }

  const missingPeriod = parsed.error.issues.some((issue) => issue.path[0] === 'period')
  if (missingPeriod) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PatternScopeRequired,
      status: 422,
      messageAr: 'يجب تحديد الفترة (period) عند طلب الأنماط — رمز النمط وحده ليس مفتاحاً (BR-14)',
      messageEn:
        'GET /patterns requires `period`: BR-14 makes pattern identity (code, site/department, ' +
        'period) — a query without a period does not return the wrong pattern, it returns A ' +
        'pattern, and nothing downstream can tell which',
      details: {},
    })
  }

  const fields: FieldError[] = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
    code: issue.code,
    message_en: issue.message,
    message_ar: 'فشل التحقق من صحة الحقل',
  }))
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة معايير البحث',
    messageEn: `GET /patterns query failed validation: ${fields
      .map((field) => `${field.path}: ${field.message_en}`)
      .join('; ')}`,
    details: { fields },
  })
}
