import type { ResolveResult } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { assertBusinessDate, toBusinessDate, type BusinessDate } from '../../platform/time.js'
import type { IdentityResolver, ResolverDeps } from './index.js'
import type { Queryable } from './person.repository.js'

/**
 * `IdentityResolver` — PRD §3.5 / phase-1 spec §2.1, behaviour verbatim (P1-T07).
 *
 * ```
 * resolve(device_serial, site_id, raw_badge, punched_at):
 *     entry_date := provisional_entry_date(device_serial, raw_badge, punched_at)
 *     device_candidates := live rows WHERE kind IN (client_badge, biotime_id)
 *                                     AND value = raw_badge
 *                                     AND scope_device_serial = device_serial
 *     candidate  := device_candidates if any, otherwise live site rows for the reader
 *                   with entry_date ∈ [valid_from, valid_to)
 *     exactly one -> resolved (following person.merged_into_person_id)
 *     none        -> quarantine(unknown_badge)   # NEVER auto-create (§7-13)
 *     many        -> quarantine(ambiguous_badge) # naming EVERY candidate
 * ```
 *
 * Four properties of the implementation are load-bearing, and each one is a place
 * where the obvious code is the wrong code:
 *
 *   **Validity is evaluated on the ENTRY DATE, never on `punched_at`.** The 06:00
 *   out-punch of a night shift whose badge validity ends at that midnight must still
 *   resolve — the man entered the day before and one shift cannot have two owners —
 *   and a badge reassigned on the 1st must NOT capture the previous holder's
 *   07-31 → 08-01 shift. The two clauses pull in opposite directions and only the
 *   entry date satisfies both. Neither failure raises anything: the hours simply land
 *   on the wrong payslip.
 *
 *   **The entry date comes from BR-5's callback, always asked.** `deps.pendingInPunch`
 *   is consulted for every punch, in-punch included; `undefined` means no in-punch is
 *   pending and the punch's own LOCAL date is the entry date. Reading the date off the
 *   clock instead would pass the in-punch cases by accident and lose the out-punch ones.
 *
 *   **The stamp is an Asia/Amman wall clock.** A BioTime export carries a local stamp
 *   with no zone at all (0103's comment on `scope_device_serial`), so a bare
 *   `yyyy-MM-ddTHH:mm` is read as its own calendar day. Parsing it as UTC and converting
 *   would move a 23:30 punch on the 31st onto the 1st — the last half hour of a man's
 *   last night, gone. A stamp that DOES carry an offset is an instant and is converted
 *   through `platform/time.ts`, the one place a zone conversion happens (CONVENTIONS §3).
 *
 *   **The scope is a filter, never a fallback.** `person_identifier` is unique only
 *   within `(kind, scope, period)`, so the same digits on another device are somebody
 *   else's badge and not a near miss. A resolver that widened its search when it found
 *   nothing would attribute one client's punch to another client's man.
 *
 * INV-8: nothing here reads a name or a client-department string. There is no name
 * input, no name join, and no name in the result — a department string is evidence into
 * E-4's queue, never a status, and the `foreign_candidate` marking is phase 3's cleaning
 * step rather than this function's.
 */

/** §2.1: only the two chains a reader can produce. `internal_reference` and
 *  `statement_serial` identify a man on paper and resolve no punch. */
const CANDIDATE_KINDS = ['client_badge', 'biotime_id'] as const

/**
 * A wall-clock stamp with no zone — what BioTime exports and what
 * `resolveIdentitySchema.punched_at` accepts. The capture is the calendar day it is
 * written on, which IS the business date: converting it through a UTC instant first is
 * the one-line failure that silently moves a late punch onto the next day.
 */
const LOCAL_STAMP = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)?$/

/** The punch's own local date in Asia/Amman — BR-5's fallback when no in-punch is pending. */
function punchLocalDate(punchedAt: string): BusinessDate {
  const day = LOCAL_STAMP.exec(punchedAt)?.[1]
  if (day !== undefined) return assertBusinessDate(day)

  // The stamp carries an offset (or a Z), so it names an INSTANT and the business date
  // is whatever day that instant falls on in Asia/Amman — `platform/time.ts`'s job.
  const instant = new Date(punchedAt)
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError(`not a punch timestamp (yyyy-MM-ddTHH:mm[:ss][±hh:mm]): ${punchedAt}`)
  }
  return toBusinessDate(instant)
}

type CandidateRow = { identifier_id: string; person_id: string }

/**
 * Every live candidate for the badge, with `person.merged_into_person_id` already
 * followed to the survivor — however many merges deep, so a merged man's old badge
 * still resolves and resolves to the man who now holds his history (FR-EMP-5).
 *
 * A device-specific candidate wins as an intentional exception. Site-scoped candidates
 * are considered only when no live device-specific candidate exists for this reader.
 * Unscoped rows are never candidates.
 */
const CANDIDATES_SQL = `
  WITH RECURSIVE candidate AS (
    WITH matching AS MATERIALIZED (
      SELECT pi.id AS identifier_id, pi.person_id, pi.scope_device_serial
        FROM person_identifier pi
       WHERE pi.kind = ANY($1::text[])
         AND pi.value = $2
         AND (pi.scope_device_serial = $3 OR pi.scope_site_id = $4)
         AND pi.valid_from <= $5::date
         AND (pi.valid_to IS NULL OR $5::date < pi.valid_to)
    )
    SELECT identifier_id, person_id
      FROM matching
     WHERE scope_device_serial = $3
    UNION ALL
    SELECT identifier_id, person_id
      FROM matching
     WHERE scope_device_serial IS NULL
       AND NOT EXISTS (SELECT 1 FROM matching WHERE scope_device_serial = $3)
  ),
  redirect (identifier_id, person_id, depth) AS (
    SELECT c.identifier_id, c.person_id, 0 FROM candidate c
    UNION ALL
    SELECT r.identifier_id, p.merged_into_person_id, r.depth + 1
      FROM redirect r
      JOIN person p ON p.id = r.person_id
     WHERE p.merged_into_person_id IS NOT NULL
       AND r.depth < 32
  )
  SELECT DISTINCT ON (identifier_id) identifier_id, person_id
    FROM redirect
   ORDER BY identifier_id, depth DESC
`

export class PgIdentityResolver implements IdentityResolver {
  constructor(
    private readonly deps: ResolverDeps,
    private readonly queryable: Queryable = appPool(),
  ) {}

  async resolve(
    deviceSerial: string,
    siteId: string,
    rawBadge: string,
    punchedAt: string,
  ): Promise<ResolveResult> {
    // BR-5, asked for every punch: the date of the pending in-punch of the same shift,
    // or the punch's own local date when no in-punch is pending. The callback belongs to
    // the caller because the pairing state is phase 3's; the signature does not change
    // when phase 3 lands.
    const pending = await this.deps.pendingInPunch({
      device_serial: deviceSerial,
      raw_badge: rawBadge,
      punched_at: punchedAt,
    })
    const entryDate =
      pending === undefined ? punchLocalDate(punchedAt) : assertBusinessDate(pending)

    const { rows } = await this.queryable.query<CandidateRow>(CANDIDATES_SQL, [
      [...CANDIDATE_KINDS],
      rawBadge,
      deviceSerial,
      siteId,
      entryDate,
    ])

    // None. Evidence into E-4's queue and nothing else: a badge is never turned into a
    // person by a machine (requirements §7-13), so this branch writes nothing at all.
    const first = rows[0]
    if (first === undefined) return { status: 'unknown_badge' }

    // Exactly one — already followed through the merge redirect above.
    if (rows.length === 1) {
      return { status: 'resolved', person_id: first.person_id, identifier_id: first.identifier_id }
    }

    // Two or more. EVERY candidate is named, so the human deciding sees the whole
    // conflict rather than the half a preference for one kind would have kept.
    return { status: 'ambiguous_badge', identifier_ids: rows.map((row) => row.identifier_id) }
  }
}
