import { NotFoundException } from '@nestjs/common'
import type { ScopeKind } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * Small helpers shared by `declaration.service.ts`, `variance.ts` and the two
 * controllers this module owns (P2-T08) — this module's own copy of the pattern
 * `kernel/org/support.ts` sets, kept local rather than imported across a module
 * boundary (CONVENTIONS §1: cross-module imports go through `index.ts` only, and
 * a support file is not part of any module's public surface).
 */

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a bug, not `undefined`. */
export function onlyRow<T>(rows: readonly T[], what: string, id: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`${what} ${id} does not exist`)
  return row
}

/**
 * Builds the `WriteContext` every repository write needs from the request's
 * `ScopeContext` (`SessionGuard`) plus the request/trace ids the platform's request-context
 * middleware stamps on every call — the same construction `kernel/org/support.ts` does.
 */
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
 * The "does not exist" → 404 translation every controller in this module shares: a
 * service throws a plain `Error` naming the row, and only the HTTP layer knows that
 * means 404 (the same pattern `kernel/org/support.ts` and `kernel/rules` use).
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

/**
 * `"12*2"` → 43,200 s. Duty strings are the client's own notation, `<hours>*<shifts>`
 * (`packages/contracts/src/rostering/declaration.ts`'s `dutyString`): the hours are the
 * first number and the shift count is coverage, never a multiplier on one head's own day
 * (BR-24) — reading `"12*2"` as 24 hours doubles the margin phase 7 prices off this number.
 * `null` or an unparseable string contributes zero, which only matters for a row nobody
 * could translate at all.
 *
 * The hours are read in TENTHS (`"8.3*1"` → 83) and multiplied by 360 (`tenths × (3600 ÷ 10)`),
 * so the result is an EXACT integer number of seconds. `8.3 * 3600` is `29880.000000000004`,
 * which makes `declared_seconds` a non-integer and `Hours.fromSeconds` refuses the whole reported
 * run (INV-5, W3-5).
 */
export function dutySeconds(dutyString: string | null): number {
  if (!dutyString) return 0
  const match = /^(\d{1,2})(?:\.(\d))?\*\d{1,2}$/.exec(dutyString)
  if (!match?.[1]) return 0
  const tenths = Number(match[1]) * 10 + Number(match[2] ?? 0)
  return tenths * 360
}

/**
 * `"2026-05"` → the half-open `[start, end)` this whole module dates against
 * (CONVENTIONS §3), plus the day count the declared-seconds formula multiplies by
 * (spec §2.7: «heads × duty × days»).
 */
export function periodBounds(period: string): { start: string; end: string; days: number } {
  const [yearPart, monthPart] = period.split('-')
  const year = Number(yearPart)
  const month = Number(monthPart)
  const start = `${period}-01`
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  const end = `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`
  // Day 0 of the FOLLOWING month, in JS's 0-indexed month argument, is the last day of
  // THIS one — the same computation the phase-2 test fixtures use (`fixtures/p2/index.ts`
  // `daysInMonth`), reproduced here because production code does not import from `test/`.
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { start, end, days }
}

/** The mandatory scope predicate for `client_roster_declaration` reads (CONVENTIONS §4). */
export const DECLARATION_SCOPE_COLUMNS: Partial<Record<ScopeKind, string>> = {
  legal_entity: 'cd.legal_entity_id',
}

/** The mandatory scope predicate for `pattern_assignment` reads (the variance's employed side). */
export const ASSIGNMENT_SCOPE_COLUMNS: Partial<Record<ScopeKind, string>> = {
  legal_entity: 'pa.legal_entity_id',
}
