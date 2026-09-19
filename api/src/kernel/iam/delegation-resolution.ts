import { appPool } from '../../platform/db/pool.js'
import type { Tx } from '../../platform/db/tx.js'
import type { DelegationResolution, Principal } from './index.js'

/**
 * P6-T06 — delegation resolution (spec §2.8; PD-450). `delegation-resolution.
 * factories.ts` re-exports `resolveActiveDelegations` from here now that the
 * throwing stub is filled in; `kernel/iam/index.ts` re-exports both this and
 * `effectiveIdentities` for the approval/money surfaces that consult them.
 *
 * Read off the app-role pool (`appPool()`), the same least-privilege floor every
 * other `kernel/iam` read uses (`contextFromSession`) — a delegation LOOKUP, not
 * a write that needs the caller's own transaction snapshot.
 */

type DelegationDbRow = {
  id: string
  from_user_id: string
  scope_ref: string
  station_id: string | null
}

const ACTIVE_DELEGATIONS_TO_SQL = `
  SELECT id, from_user_id, scope_ref, station_id
    FROM delegation
   WHERE to_user_id = $1
     AND revoked_at IS NULL
     AND from_date <= $2::date AND $2::date <= to_date`

/**
 * The live `delegation` rows TO `principal` as of business date `on` —
 * `revoked_at IS NULL` and `on` inside `[from_date, to_date]`, INCLUSIVE at
 * both ends (0105's own `delegation_range` CHECK; 0603's overlap EXCLUDE
 * assumes the same inclusive bound — confirmed against the migrations, not
 * assumed). `PermissionGuard`'s own header (P6-T02a's brief) leaves this
 * function uncalled by the guard itself; `approval.service.ts#
 * assertStationAuthorization` is the seam that actually consults it (spec
 * §2.8's "the pool = users holding role_id … or a covering delegation").
 */
export async function resolveActiveDelegations(
  principal: Principal,
  on: string,
): Promise<DelegationResolution[]> {
  const { rows } = await appPool().query<DelegationDbRow>(ACTIVE_DELEGATIONS_TO_SQL, [
    principal.userAccountId,
    on,
  ])
  return rows.map((row) => ({
    delegationId: row.id,
    fromUserId: row.from_user_id,
    scopeRef: row.scope_ref,
    stationId: row.station_id,
  }))
}

/**
 * `{userAccountId} ∪ {fromUserId of every live delegation TO userAccountId as of
 * "on"}` — the set spec §2.8's segregation-of-duties checks compare `held_by`/
 * `proposed_by` against (INV-14-portal's own header: "a live delegation from the
 * holder/proposer to the actor taints the release/approval even when the actor
 * holds the permission independently"). Takes the caller's own `tx` (unlike
 * `resolveActiveDelegations`, whose signature was fixed before this task by
 * P6-T02a) because both money-module call sites —
 * `instruction.service.ts#release`, `periods.service.ts#approveClose` — run the
 * check inside their own `FOR UPDATE` transaction, and the read must see
 * whatever that transaction already sees.
 */
export async function effectiveIdentities(
  tx: Tx,
  userAccountId: string,
  on: string,
): Promise<Set<string>> {
  const { rows } = await tx.query<{ from_user_id: string }>(
    `SELECT from_user_id FROM delegation
      WHERE to_user_id = $1
        AND revoked_at IS NULL
        AND from_date <= $2::date AND $2::date <= to_date`,
    [userAccountId, on],
  )
  return new Set([userAccountId, ...rows.map((row) => row.from_user_id)])
}
