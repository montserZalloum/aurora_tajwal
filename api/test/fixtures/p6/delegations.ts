import { ownerPool } from '../../setup.js'
import { fixtureId } from '../p0/index.js'

/**
 * Task P6-T02-B's own fixture: one `delegation` row (0105's table; behaviour added by
 * 0603 — the overlap EXCLUDE and the same-realm trigger), written DIRECTLY. A
 * delegation is the SUBJECT of every M4/inv-14-portal case that needs one already to
 * exist before the call under test runs (ORCHESTRATION §2.5 A) — `POST /delegations`
 * itself is phase 1's own, already-registered route and is exercised as the OUTCOME in
 * the cases that are actually ABOUT creating one (M4 case 1, 4); every other case that
 * needs a delegation already in force (M4 cases 2, 3, 5, 6, 7; inv-14-portal) seeds it
 * here instead, the same split `seedSubjectAtStation` (`chains.ts`) draws for a
 * station position.
 *
 * `to_date` is the one inclusive upper bound in this schema (`delegation_range:
 * from_date <= to_date`, 0105) — never `[from, to)` — so a delegation whose `to_date`
 * IS `fromDate` covers that whole day, not zero of it.
 */

export type SeedDelegationFixtureOptions = {
  n?: number
  from: string
  to: string
  scopeRef: string
  /** NULL covers every station in `scopeRef` (0105's own comment on the column). */
  stationId?: string | null
  fromDate: string
  toDate: string
  reason?: string
  createdBy?: string
  /** Pre-revoked, for a case that needs an ALREADY-ended delegation as its subject. */
  revokedAt?: string | null
  revokedBy?: string | null
  revokedReason?: string | null
}

export type DelegationFixture = { id: string }

export async function seedDelegationFixture(
  options: SeedDelegationFixtureOptions,
): Promise<DelegationFixture> {
  const n = options.n ?? 1
  const id = fixtureId('DLGN', n)
  const revoked = options.revokedAt !== undefined && options.revokedAt !== null
  if (revoked && (options.revokedBy === undefined || options.revokedReason === undefined)) {
    throw new Error(
      'seedDelegationFixture: revokedAt without revokedBy/revokedReason — ' +
        'delegation_revocation_has_reason (0105) demands both',
    )
  }
  await ownerPool().query(
    `INSERT INTO delegation
       (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date,
        reason, created_by, revoked_at, revoked_by, revoked_reason)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10::timestamptz, $11, $12)`,
    [
      id,
      options.from,
      options.to,
      options.scopeRef,
      options.stationId ?? null,
      options.fromDate,
      options.toDate,
      options.reason ?? `تغطية ${options.scopeRef}`,
      options.createdBy ?? options.from,
      options.revokedAt ?? null,
      options.revokedBy ?? null,
      options.revokedReason ?? null,
    ],
  )
  return { id }
}
