import { NotFoundException } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { ScopeContext } from '../iam/index.js'

type OverlapEntity = 'department' | 'commercial_contract'

const OVERLAP_ENTITY_LABEL_AR = {
  department: 'القسم',
  commercial_contract: 'العقد التجاري',
} satisfies Record<OverlapEntity, string>

/**
 * Small helpers shared by the five entities in this module — kept here rather than
 * copied five times, and kept OUT of `index.ts` because none of it is part of the
 * module's public surface (index.ts's own rule: "the module's ONLY public surface").
 */

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug, not `undefined`. */
export function onlyRow<T>(rows: readonly T[], what: string, id: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`${what} ${id} does not exist`)
  return row
}

/** A single-boolean query param (`?include_archived=true`), tolerant of the `?a=1&a=2` form. */
export function boolParam(query: Record<string, unknown> | undefined, key: string): boolean | undefined {
  const value = query?.[key]
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === undefined) return undefined
  return raw === 'true' || raw === '1'
}

/** A free-text query param: trimmed, and absent when empty so a blank search box adds no filter. */
export function textParam(query: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = query?.[key]
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return undefined
  const text = raw.trim()
  return text === '' ? undefined : text
}

/**
 * Builds the `WriteContext` every repository write needs (`platform/db/repository.ts`)
 * from the request's `ScopeContext` (`SessionGuard`) plus the `Idempotency`-adjacent
 * request/trace ids `bootstrap.ts`'s request-context middleware stamps on every call.
 *
 * `actorRole` takes the FIRST held role. A principal is data assembled per request and
 * may hold several; the audit event records one string, and `roles[0]` is at least
 * deterministic for a given session rather than an arbitrary join of however many the
 * account has accumulated. `reason` is passed through only when the caller has one —
 * `undefined` here is not the same as an explanation nobody gave (CONVENTIONS §4/§5.8).
 */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    legalEntityId: scope.principal.legalEntityId,
    reason,
    ip: req.ip,
  }
}

/** Org tenancy follows the principal's entity; data-scope grants describe visibility, not ownership. */
export function appendOrgEntityScope(
  conditions: string[], values: unknown[], scope: ScopeContext | undefined, column: string,
): void {
  if (!scope) return // Internal callers predating the HTTP scope contract.
  if (!scope.principal.legalEntityId) {
    conditions.push('FALSE')
    return
  }
  values.push(scope.principal.legalEntityId)
  conditions.push(`${column} = $${values.length}`)
}

/** True when `error` carries SQLSTATE 23P01 — a `gist EXCLUDE` violation. */
function isExcludeViolation(error: unknown): error is { code: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23P01'
  )
}

function violatedConstraint(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'constraint' in error &&
    typeof (error as { constraint: unknown }).constraint === 'string'
    ? (error as { constraint: string }).constraint
    : undefined
}

/**
 * True when `error` is a `23505` on EXACTLY the named UNIQUE constraint — never a bare
 * SQLSTATE check, which would misreport an unrelated collision (a minted ulid's primary
 * key, say) as the constraint the caller asked about. Same shape as
 * `operations/attendance/devices/registry.ts`'s `isDuplicateSerial`, generalised over the
 * constraint name because this module maps the live-name guards for clients and sites.
 */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === '23505' &&
    'constraint' in error &&
    (error as { constraint: unknown }).constraint === constraint
  )
}

/**
 * Runs a write that may collide with a `gist EXCLUDE` constraint (department series/name,
 * `commercial_contract_no_overlap`, migration 0101) and, on SQLSTATE 23P01, converts the
 * raw Postgres error into the ONE envelope CONVENTIONS §4 promises — a 409 carrying the
 * overlapping row's id in `details`, never a bubbled-up `DatabaseError` (P1-T03 brief).
 *
 * `findOverlap` runs on a FRESH connection (`appPool()`, not the failed transaction's
 * client): once `write()` throws, the transaction that hit the constraint is aborted and
 * refuses every further query until it rolls back, so the lookup that explains the
 * refusal cannot share that connection.
 *
 * Reuses `DatedRowStarted` (`DOMAIN_ERROR_CODES`) rather than inventing a new code:
 * `packages/contracts` is out of this task's scope, and a dated row whose period
 * collides with one already on file is the same family of refusal — "this period is
 * already spoken for" — as the in-place edit of a row that has already begun.
 */
export async function withOverlapMapped<T>(
  entity: OverlapEntity,
  write: () => Promise<T>,
  findOverlap: () => Promise<string | undefined>,
  /** The department's submitted name, so a live-name refusal can name it (code-field refactor mechanics). */
  nameAr?: string,
): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (!isExcludeViolation(error)) throw error
    const overlappingId = await findOverlap().catch(() => undefined)
    const departmentNameConflict = entity === 'department' &&
      violatedConstraint(error) === 'department_live_name_no_overlap'
    const name = nameAr?.trim()
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.DatedRowStarted,
      status: 409,
      messageAr: departmentNameConflict
        ? `اسم القسم ${name ? `«${name}» ` : ''}مستخدم في هذا الموقع خلال الفترة نفسها`
        : `الفترة الزمنية المطلوبة لـ ${OVERLAP_ENTITY_LABEL_AR[entity]} تتعارض مع سجل موجود`,
      messageEn: departmentNameConflict
        ? `the department name ${name ? `"${name}" ` : ''}is already used at this site during the same period`
        : `the requested period for ${entity} overlaps a row already on file`,
      details: {
        ...(overlappingId ? { overlapping_id: overlappingId } : {}),
        ...(departmentNameConflict && name ? { name } : {}),
      },
    })
  }
}

/** The overlapping `department` row's id, by the same series or live-name key as the exclusions. */
export async function findOverlappingDepartment(args: {
  seriesId: string
  siteId: string
  nameAr: string
  openedOn: string
  closedOn: string | null
  excludeId?: string
}): Promise<string | undefined> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM department
      WHERE (series_id = $1 OR (site_id = $2 AND lower(btrim(name_ar)) = lower(btrim($3))))
        AND daterange(opened_on, closed_on, '[)') && daterange($4::date, $5::date, '[)')
        AND ($6::text IS NULL OR id <> $6)
      LIMIT 1`,
    [args.seriesId, args.siteId, args.nameAr, args.openedOn, args.closedOn, args.excludeId ?? null],
  )
  return rows[0]?.id
}

/**
 * The "does not exist" → 404 translation every org controller shares, the same
 * pattern `RuleSetController.get` (`kernel/rules/rule-set.controller.ts`) uses: services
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

/** The overlapping `commercial_contract` row's id, by the same key the EXCLUDE constraint uses. */
export async function findOverlappingContract(args: {
  seriesId: string
  validFrom: string
  validTo: string | null
  excludeId?: string
}): Promise<string | undefined> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM commercial_contract
      WHERE series_id = $1
        AND daterange(valid_from, valid_to, '[)') && daterange($2::date, $3::date, '[)')
        AND ($4::text IS NULL OR id <> $4)
      LIMIT 1`,
    [args.seriesId, args.validFrom, args.validTo, args.excludeId ?? null],
  )
  return rows[0]?.id
}
