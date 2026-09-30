import { loadChains, resetAttendanceApprovalState } from './chains.js'
import { loadClosePolicies } from './close-policies.js'
import { loadDelegations } from './delegations.js'
import { loadExternal } from './external.js'
import { loadNotifications } from './notifications.js'
import { loadCloseReasonCodes, loadWorkflowReasonCodes } from './reason-codes.js'
import { loadWalk } from './walk.js'

/**
 * `pnpm db:seed`, phase-6 half — chains, external accounts, delegations, the default
 * close policy, notification fixtures and the walk layer (phase-6 spec §6; gate.md §3;
 * P6-T16a).
 *
 * ORDER IS A DEPENDENCY ORDER:
 *   1. chains       — one dated client-scoped attendance chain per seeded client (PD-632).
 *   2. external      — U-171's link + scopes, the Cementra admin, the lapsed rep.
 *   3. delegations   — needs chains' station ids; also grants U-112 the extra
 *                      `site_supervisor` role `walk.ts` acts as.
 *   4. close policies — independent; a plain reference row.
 *   5. notifications  — independent; illustrative N-1 rows.
 *   6. workflow reason codes — independent (P6-FIX-04); `walk.ts`'s own reject uses
 *                      one of these codes, so it must run before the walk layer.
 *   7. close reason codes — independent (P6-FIX-08); the close-override path
 *                      (`periods.service.ts`) and P-11's override modal read
 *                      `domain = 'close'` (spec §3).
 *   8. the walk layer — LAST: creates the ESS demo account only. PD-631/634 leave all
 *                       attendance records captured and all sheets unsigned for QA.
 *
 * Every loader is idempotent on its own terms (a natural-key detection query before
 * driving a service with no id-injection seam, or `ON CONFLICT` on a deterministic id
 * for a direct row) — see each module's own header.
 */
export async function seedPhase6(options: { walk?: boolean } = {}): Promise<void> {
  await loadChains()
  await loadExternal()
  await loadDelegations()
  await loadClosePolicies()
  await loadNotifications()
  await loadWorkflowReasonCodes()
  await loadCloseReasonCodes()
  // PD-418's shape, carried into phase 6: the walk layer drives real workflow
  // services (submit/act/reject) whose ids and instants are the runtime's, not the
  // seed's — a caller comparing the derived seed without it (a future
  // `gates/p6/seed-idempotent`-style whole-schema check) leaves it out the same way
  // `seedPhase5`'s own `walk` option does.
  if (options.walk !== false) await loadWalk()
  // PD-631/634: every P6 seed ends with unsigned sheets and no legacy attendance
  // actions or client approvals, ready for QA to exercise the sign boundary.
  await resetAttendanceApprovalState()
}

export { departmentChain, type DepartmentChain } from './chains.js'
export { CEMENTRA_ADMIN_LOGIN, ESS_DEMO_LOGIN, LAPSED_REP_LOGIN, seedInvitedPassword } from './keys.js'
