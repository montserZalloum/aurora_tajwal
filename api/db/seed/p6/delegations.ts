import { createDelegationService } from '../../../src/kernel/iam/phase1.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { userAccountId } from '../p1/keys.js'
import { departmentIdFor } from '../p1/org.js'
import { departmentChain } from './chains.js'
import { NEXT_WEEK_FROM, NEXT_WEEK_TO } from './keys.js'

/**
 * Delegations (spec §6, §2.8; gate.md §3 item 5). The A-18 screen no longer carries a
 * mock `INITIAL_DELEGATIONS` array (it is wired to `GET /delegations` — `app/src/api/
 * delegations.ts`'s own header); these rows are written in the shape
 * `DelegationRow`/`CreateDelegationInput` (`packages/contracts/src/users.ts`) now
 * define, through `createDelegationService().create()` (mints its own `ulid()`;
 * idempotency is a `(from_user_id, to_user_id, from_date)` detection query first).
 *
 * `by` is a THIRD staff account (super_admin, U-152) rather than `from_user_id` itself,
 * which keeps this an ADMIN-created delegation (`delegation.service.ts`'s
 * `isSelfService = input.from_user_id === by`) — the self-service path additionally
 * validates the delegator's OWN scopes, which is a real HTTP-caller's constraint, not
 * a seed-time one.
 */

const ADMIN_ACTOR = userAccountId('U-152')

/**
 * U-112 (م. خلدون المجالي) is seeded `department_head` at JPMC's "التعدين — شفت A"
 * (`accounts.ts`, `p1/users.ts`), the nearest named cast member to "the JPMC
 * supervisor" the seed-data `USERS` table offers — none of the eight carries
 * `site_supervisor` scoped to JPMC. He gains that SECOND role here, dated the same as
 * every other seeded grant, so he can hold `approval_station.role_id` at the
 * department's supervisor station (spec §6's walk layer, `walk.ts`) as well as escalate
 * to himself as `department_head` (spec §2.6) — a small org wearing two hats is the
 * more plausible reading than inventing a ninth named person.
 */
export async function ensureJpmcSupervisorRole(): Promise<void> {
  const account = userAccountId('U-112')
  await ownerPool().query(
    `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
     VALUES ($1, $2, $3, 'seed', '2026-01-01')
     ON CONFLICT (id) DO NOTHING`,
    [seedId('user_role', 'U-112:site_supervisor'), account, ROLE_ID('site_supervisor')],
  )
}

async function existingDelegation(fromUserId: string, toUserId: string, fromDate: string): Promise<boolean> {
  const { rowCount } = await ownerPool().query(
    `SELECT 1 FROM delegation WHERE from_user_id = $1 AND to_user_id = $2 AND from_date = $3::date LIMIT 1`,
    [fromUserId, toUserId, fromDate],
  )
  return (rowCount ?? 0) > 0
}

async function ensureDelegation(input: {
  fromUserId: string
  toUserId: string
  scopeRef: string
  stationId: string | null
  fromDate: string
  toDate: string
  reason: string
}): Promise<void> {
  if (await existingDelegation(input.fromUserId, input.toUserId, input.fromDate)) return
  await createDelegationService().create(
    {
      from_user_id: input.fromUserId,
      to_user_id: input.toUserId,
      scope_ref: input.scopeRef,
      station_id: input.stationId,
      from_date: input.fromDate,
      to_date: input.toDate,
      reason: input.reason,
    },
    ADMIN_ACTOR,
  )
}

export async function loadDelegations(): Promise<void> {
  await ensureJpmcSupervisorRole()

  const jpmcD01 = departmentIdFor('JPMC', 'التعدين — شفت A')
  const { stationIdByKind } = await departmentChain(jpmcD01)
  const supervisorStationId = stationIdByKind.supervisor
  if (!supervisorStationId) {
    throw new Error('loadDelegations: JPMC-D01 chain has no supervisor station — did loadChains() run first?')
  }

  // gate.md §3 item 5: from the JPMC supervisor (U-112) to a colleague (U-121, an
  // existing `site_supervisor` at Cementra) for "next week", scope = التعدين — شفت A,
  // station = that chain's supervisor station.
  await ensureDelegation({
    fromUserId: userAccountId('U-112'),
    toUserId: userAccountId('U-121'),
    scopeRef: jpmcD01,
    stationId: supervisorStationId,
    fromDate: NEXT_WEEK_FROM,
    toDate: NEXT_WEEK_TO,
    reason: 'تغطية إجازة الأسبوع القادم',
  })

  // A second, already-ended row for A-18's tab to show more than one state — a
  // Cementra-scoped cover that ran and finished before ANCHOR_NOW.
  const cemD01 = departmentIdFor('CEM', 'الإنتاج')
  await ensureDelegation({
    fromUserId: userAccountId('U-121'),
    toUserId: userAccountId('U-104'),
    scopeRef: cemD01,
    stationId: null,
    fromDate: '2026-08-01',
    toDate: '2026-08-10',
    reason: 'تغطية إجازة سنوية',
  })
}
