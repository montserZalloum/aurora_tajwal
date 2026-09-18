import type { DelegationResolution, Principal } from './index.js'

/**
 * P6-T06 owes this (phase-6 spec §2.8, PD-450): the active `delegation` rows
 * TO `principal` as of date `on`, for `PermissionGuard` to consult after the
 * principal's own grants. Same throwing-stub idiom as
 * `surfaces/workflow/not-implemented.ts`'s `owedBy` — inlined here rather than
 * imported, because `kernel` modules never depend on `surfaces` modules
 * (CONVENTIONS §1's dependency law runs the other way) and this is `kernel/
 * iam`'s only phase-6 seam, not a reason to add a per-module helper file this
 * task's "Change" list does not name.
 *
 * `Do not touch the guard` (P6-T02a's own brief): `permission.guard.ts` is not
 * edited by this task and does not call this function yet.
 */
export async function resolveActiveDelegations(
  _principal: Principal,
  _on: string,
): Promise<DelegationResolution[]> {
  throw new Error('resolveActiveDelegations is not implemented yet — P6-T06 owes it')
}
