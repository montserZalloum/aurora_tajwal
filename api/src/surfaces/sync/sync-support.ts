import { NotFoundException } from '@nestjs/common'
import { Dec, Hours, type AttendanceDayKind, type DayKind } from '@tajwal/contracts'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { scoped } from '../../kernel/iam/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * The handful of things this surface's controller and service both need, copied rather than
 * imported across a module boundary — exactly as `operations/attendance/ingestion/import-
 * support.ts` copies the same pattern from `kernel/org/support.ts` (CONVENTIONS §1: module
 * boundaries go through a module's own `index.ts`; there is no shared
 * `operations/attendance/support.ts` or `surfaces/support.ts` for this wave's lanes to fight
 * over, and `surfaces/sync` is its own module besides).
 */

/**
 * Builds the `WriteContext` every repository write needs (`platform/db/repository.ts`) from
 * the request's `ScopeContext` (`SessionGuard`) plus the request/trace ids `bootstrap.ts`'s
 * request-context middleware stamps on every call. Byte-for-byte
 * `ingestion/import-support.ts`'s own `writeContextFrom` — there is no third way to build one.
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
 * `sync_outbox_receipt` (0305:170-207) carries NO `legal_entity_id` of its own — a receipt
 * is addressed to a DEVICE (`device_client_id`), and the device is what carries the legal
 * entity (`sync_device_client.legal_entity_id`, 0305:108). So every scoped read this surface
 * makes joins `sync_device_client AS sdc` and scopes on ITS column, never on a bare
 * `legal_entity_id` the target table does not have — the default below assumes exactly that
 * alias. A read with no `ScopeContext` at all still throws `MissingScopeContext` at 500
 * (`kernel/iam/index.ts`'s `scoped()`), which is what makes an unscoped query impossible to
 * ship rather than merely discouraged.
 */
export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column = 'sdc.legal_entity_id',
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/** The repositories throw `… does not exist` for a row that is not there — translated to a
 *  404 the same way `ingestion/import-support.ts`'s own `notFoundOn404` does. */
export function notFoundOn404(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}

/**
 * `deriveDayKind` and `hoursOf` — VERBATIM copies of `operations/attendance/grid/
 * grid-support.ts:93-105,127-171` (`roundedHours`, `hoursOf`, `isFriday`, `deriveDayKind`),
 * down to the `date` parameter and the Friday → `جمعة` branch. They are copies and not
 * imports for ONE reason only: `grid-support.ts` is not exported through
 * `operations/attendance/index.ts`, and CONVENTIONS §1 lets no module reach into another
 * module's internals (the same reason every helper above is a copy).
 *
 * THEY MUST NOT DRIFT FROM THE GRID'S. PD-308: a `SliceRosterDay` is BYTE-FOR-BYTE the row
 * `POST /attendance/suggest` would answer for that contract and date, plus `date` and
 * `version` — «a second offline shape for one computation is a second place for "a 12-hour
 * shift suggests 12" to be lost» (sync.ts:240-244). So a Friday rest day is `جمعة` here
 * exactly as it is online, and 43 200 s renders `'12'` unpadded, the same string
 * inv-09's golden pins on the grid. An earlier revision of this file deviated on both
 * points to match a first draft of the slice falsifier; the orchestrator corrected the
 * falsifier, not the grid — if either helper ever needs to change, the change belongs to
 * `grid-support.ts` first and is copied here, never the other way around.
 */

function roundedHours(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1, Dec.ROUND_HALF_UP).toString()
}

/** The same conversion for a quantity that is always present (a suggestion, never a blank). */
export function hoursOf(seconds: number): string {
  return roundedHours(seconds)
}

const FRIDAY = 5

/** Whether a business date (`yyyy-MM-dd`) is a Friday. Not a timezone conversion — the
 *  date is already an Asia/Amman civil date (CONVENTIONS §3, `rostering_day()`'s own
 *  output) — so reading its day of week needs no pass through `platform/time.ts`. */
function isFriday(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === FRIDAY
}

/** `GridCell.kind`/`SliceRosterDay.kind` for a roster day. `recordOutOfRoster` is kept
 *  from the grid's own signature even though the slice always passes `false` (a
 *  suggestion is the ROSTER's answer; no record need exist for one). */
export function deriveDayKind(
  rosterDayKind: DayKind | null,
  recordOutOfRoster: boolean,
  date: string,
): AttendanceDayKind {
  if (rosterDayKind === null || recordOutOfRoster) return 'خارج الروستر'
  if (rosterDayKind === 'public_holiday') return 'عطلة رسمية'
  if (rosterDayKind === 'rest') return isFriday(date) ? 'جمعة' : 'راحة'
  return 'عمل'
}

/**
 * The slice's age and the server's staleness verdict, in ONE pure function — the only
 * place the arithmetic lives, so the route and the falsifier read the same rule.
 *
 * THE RULE (spec.md:417, §2.15's «degrade, never refuse»): `stale` is «OLDER THAN
 * `staleness_window_days`», strictly — a slice exactly `window` days old is NOT stale.
 * The client reads the same rule the same way (`app/src/pwa/staleness.ts:19-21`: «stale ⇔
 * age > window … A slice exactly `window` days old is NOT stale»), recomputed locally from
 * `generated_at` as days pass with no network — the ONE local derivation the design
 * permits, since there is no server to ask. `age` is integer seconds like every other
 * duration on the wire (CONVENTIONS §3, INV-5); a clock behind the row's own
 * `generated_at` reads as zero, never negative.
 */
export function sliceStaleness(
  generatedAt: Date,
  now: Date,
  stalenessWindowDays: number,
): { age: { seconds: number }; age_days: number; stale: boolean } {
  const seconds = Math.max(0, Math.floor((now.getTime() - generatedAt.getTime()) / 1000))
  const ageDays = Math.floor(seconds / 86400)
  return { age: { seconds }, age_days: ageDays, stale: ageDays > stalenessWindowDays }
}
