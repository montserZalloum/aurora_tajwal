import { createHash } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { Dec, Hours, type AttendanceDayKind, type DayKind } from '@tajwal/contracts'
import type { SliceRosterDay } from '@tajwal/contracts'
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

/**
 * THE HASH RULE'S VERSION, in front of the digest rather than beside it: PD-306's
 * `roster_version_hash` is one `TEXT` column and a device caches the value in IndexedDB, so
 * the rule that produced a stored hash has to travel WITH the value. A second column would
 * answer a question this cut-over does not need asked — the only consumer that cares is a
 * device holding a stored copy, and it holds the string, not the row.
 *
 * WHY IT IS BUMPED HERE (PD-673 R1, amended PD-306): the canonical rows now carry
 * `suggested_segments`, so a digest taken before WS-D was taken over a SHORTER input list.
 * Comparing the two is meaningless in both directions — equality would be an accident and
 * inequality would be an artefact of the version, not of the roster. WS-A withheld the field
 * from `SliceRosterDay` for exactly this reason and named the version bump as the price of
 * taking it (`packages/contracts/src/attendance/sync.ts`, `SliceRosterDay`).
 *
 * WHAT AN OLD HASH MEANS, SPELLED OUT, because this is the decision the plan does not settle:
 * a stored slice written under an older version is «MUST REFRESH», never «equal» and never
 * «different». `processManualEntry` therefore widens PD-182's staleness gate with it — a
 * capture made against such a slice is re-validated against the authoritative roster, which
 * is the only place a disagreement can be reported. The alternative — treat the old copy as
 * authoritative — is the silent-trust failure the whole slice mechanism exists to prevent.
 */
export const ROSTER_VERSION_HASH_VERSION = 3

/**
 * PD-306's digest, carrying the rule's version, in the SPELLING THIS BRANCH ALREADY USED for
 * a versioned hash with no column to put it in: `approved_fingerprint` writes `v2:<hex>`
 * (`surface/workflow/sheet-fingerprint.ts`, and `gates/inout/fingerprint-version.spec.ts:85`
 * pins the shape with those words — «the version lives IN the value, so the column needs no
 * migration»). One convention for «a hash that names its own rule», so a reader who has met
 * one has met both.
 */
export function versionedRosterHash(digest: string): string {
  return `v${ROSTER_VERSION_HASH_VERSION}:${digest}`
}

/**
 * PD-306's canonical roster hash, AS A FUNCTION rather than as eight lines inside the route —
 * because the rule is now VERSIONED, and a version nobody can call is a version nobody can
 * test. The input list is the decision, so it lives where a reviewer reads it:
 *
 *   contract id · date · kind · pattern code · source · suggested seconds · SUGGESTED SEGMENTS
 *
 * Two properties the tuple is built to keep, both from PD-306 and neither optional:
 *   · THE HASH IS A FUNCTION OF THE ROWS, NEVER OF ONE QUERY'S ORDER — hence the explicit sort
 *     by contract then date, which is why two slices cut for the same roster under two ids
 *     agree and a moved roster does not.
 *   · A SUGGESTION THAT MOVED IS A CHANGE EVEN WHEN THE TOTAL DID NOT. Version 1 hashed the
 *     seconds and could not see `08:00–16:00` become `10:00–18:00`: the same day, the same
 *     eight hours, a different statement about when the man was there — which is the whole
 *     question R11 exists to make expressible. Segments are rendered as one
 *     `in_at|out_at` join per segment in the order the roster offered them, so the digest is
 *     a function of the ANSWER and not of an array's identity.
 */
export function rosterVersionHashFor(rows: readonly SliceRosterDay[]): string {
  const canonical = rows
    .map((row) => [
      row.employment_contract_id,
      row.date,
      row.kind,
      row.pattern_code,
      row.source,
      row.suggested_seconds?.seconds ?? null,
      row.suggested_segments?.map((segment) => `${segment.in_at}|${segment.out_at}`).join(';') ?? null,
      // PD-673 R9, WS-E6: the exempt flag is HASHED, and this is why the version went to 3.
      // A roster and a slice can be byte-identical in every field above while disagreeing about
      // whether this man needs clocks at all: the flag lives in CONFIGURATION (the person flag,
      // the contract's pay kind, the dated `fingerprint_exempt_policy` — §12.0), not in the
      // roster. So a capture queued against a slice that called the day a normal one is
      // re-validated once the policy says otherwise, which is the whole point of the version:
      // an unplugged tablet must never file hours for a contract that does not need them.
      //
      // THE PRICE, PAID ONCE AND ON PURPOSE. Bumping makes every slice stored under `v2`
      // «MUST REFRESH» through the path above — `rosterHashVersion` reads the version out of
      // the value and `sliceHashIsCurrent` compares it, so an old hash is never «equal» and
      // never silently trusted. It is re-fetched on next connect; nothing is migrated.
      row.contract_exempt,
    ])
    .toSorted((a, b) =>
      a[0] === b[0]
        ? String(a[1]).localeCompare(String(b[1]))
        : String(a[0]).localeCompare(String(b[0])),
    )
  return versionedRosterHash(createHash('sha256').update(JSON.stringify(canonical)).digest('hex'))
}

/**
 * The version a STORED hash was written under — `null` for a value written before the hash
 * carried one, which is version 1 in everything but its spelling. `null` is NOT «unknown» and
 * is never treated as current: a hash this function cannot date is a hash nobody may rely on.
 */
export function rosterHashVersion(hash: string): number | null {
  const match = /^v(\d+):/.exec(hash)
  return match?.[1] === undefined ? null : Number(match[1])
}

/** Whether a capture made against this slice may be trusted without a re-walk. */
export function sliceHashIsCurrent(hash: string): boolean {
  return rosterHashVersion(hash) === ROSTER_VERSION_HASH_VERSION
}
