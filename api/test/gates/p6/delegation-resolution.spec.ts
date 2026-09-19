import { describe, expect, it } from 'vitest'
import { effectiveIdentities, resolveActiveDelegations, type Principal } from '../../../src/kernel/iam/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedDelegationFixture } from '../../fixtures/p6/index.js'

/**
 * `gates/p6/delegation-resolution.spec.ts` — P6-T06's OWN gate for
 * `kernel/iam/delegation-resolution.ts` (spec §2.8; PD-450's own T06 scope),
 * covering what `m4-delegation-and-dual-approval.spec.ts`/`inv-14-portal.spec.ts`
 * only exercise indirectly through the HTTP/service surface:
 *
 *   1. `effectiveIdentities(tx, userAccountId, on)` — just the user with NO
 *      delegation; the delegator joins the set with exactly ONE live
 *      delegation; a REVOKED delegation contributes nothing; an EXPIRED
 *      (`to_date` before `on`) delegation contributes nothing.
 *   2. `resolveActiveDelegations(principal, on)` — the `[from_date, to_date]`
 *      window is INCLUSIVE at both ends (0105's own `delegation_range` CHECK,
 *      confirmed against the migration, not assumed): `on = from_date` and
 *      `on = to_date` both resolve the row; one day outside either bound
 *      resolves nothing; the resolved row carries `delegationId`/`fromUserId`/
 *      `scopeRef`/`stationId`.
 *
 * Fixtures: `seedUser` (fixtures/p0) for two plain staff accounts — no role or
 * scope needed, this file tests the `delegation` TABLE read, not station
 * authorisation. `seedDelegationFixture` (fixtures/p6/delegations.ts) writes
 * the `delegation` row directly, the same "the delegation is the SUBJECT,
 * never the outcome" split `m4-delegation-and-dual-approval.spec.ts`'s own
 * header draws. No `createTestApp()` — migrations and per-test truncation
 * already run through `test/setup.ts`'s global `setupFiles` hook, and nothing
 * here needs an HTTP session.
 */

async function seedTwoUsers(n: number): Promise<{ delegator: string; delegate: string }> {
  const delegator = await seedUser({ login: `p6t06-delegator-${n}`, realm: 'staff' })
  const delegate = await seedUser({ login: `p6t06-delegate-${n}`, realm: 'staff' })
  return { delegator: delegator.id, delegate: delegate.id }
}

function principalOf(userAccountId: string): Principal {
  return { userAccountId, realm: 'staff', roles: [], permissions: [], legalEntityId: 'TAJWAL' }
}

describe('gates/p6 · delegation-resolution (P6-T06, spec §2.8)', () => {
  describe('effectiveIdentities — {userAccountId} ∪ {fromUserId of every live delegation TO the user}', () => {
    it('no delegation at all — just the user themselves', async () => {
      const { delegate } = await seedTwoUsers(1)
      await withTransaction(async (tx) => {
        const identities = await effectiveIdentities(tx, delegate, '2026-06-15')
        expect([...identities]).toEqual([delegate])
      })
    })

    it('one live delegation — the delegator joins the set', async () => {
      const { delegator, delegate } = await seedTwoUsers(2)
      await seedDelegationFixture({
        n: 20,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-06-01',
        toDate: '2026-06-30',
      })
      await withTransaction(async (tx) => {
        const identities = await effectiveIdentities(tx, delegate, '2026-06-15')
        expect([...identities].toSorted()).toEqual([delegate, delegator].toSorted())
      })
    })

    it('a revoked delegation contributes nothing', async () => {
      const { delegator, delegate } = await seedTwoUsers(3)
      await seedDelegationFixture({
        n: 21,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-06-01',
        toDate: '2026-06-30',
        revokedAt: '2026-06-10T00:00:00Z',
        revokedBy: delegator,
        revokedReason: 'انتهت الحاجة للتغطية',
      })
      await withTransaction(async (tx) => {
        const identities = await effectiveIdentities(tx, delegate, '2026-06-15')
        expect([...identities]).toEqual([delegate])
      })
    })

    it('an expired delegation (to_date before "on") contributes nothing', async () => {
      const { delegator, delegate } = await seedTwoUsers(4)
      await seedDelegationFixture({
        n: 22,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-01-01',
        toDate: '2026-01-31',
      })
      await withTransaction(async (tx) => {
        const identities = await effectiveIdentities(tx, delegate, '2026-06-15')
        expect([...identities]).toEqual([delegate])
      })
    })
  })

  describe('resolveActiveDelegations — [from_date, to_date] is inclusive at BOTH ends (0105 delegation_range)', () => {
    it('on = from_date resolves the row', async () => {
      const { delegator, delegate } = await seedTwoUsers(5)
      const delegation = await seedDelegationFixture({
        n: 23,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegate), '2026-07-01')
      expect(rows.map((r) => r.delegationId)).toEqual([delegation.id])
    })

    it('on = to_date resolves the row', async () => {
      const { delegator, delegate } = await seedTwoUsers(6)
      const delegation = await seedDelegationFixture({
        n: 24,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegate), '2026-07-31')
      expect(rows.map((r) => r.delegationId)).toEqual([delegation.id])
    })

    it('one day before from_date resolves nothing', async () => {
      const { delegator, delegate } = await seedTwoUsers(7)
      await seedDelegationFixture({
        n: 25,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegate), '2026-06-30')
      expect(rows).toEqual([])
    })

    it('one day after to_date resolves nothing', async () => {
      const { delegator, delegate } = await seedTwoUsers(8)
      await seedDelegationFixture({
        n: 26,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegate), '2026-08-01')
      expect(rows).toEqual([])
    })

    it('the resolved row carries delegationId/fromUserId/scopeRef/stationId', async () => {
      const { delegator, delegate } = await seedTwoUsers(9)
      const delegation = await seedDelegationFixture({
        n: 27,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        stationId: null,
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegate), '2026-07-15')
      expect(rows).toEqual([
        { delegationId: delegation.id, fromUserId: delegator, scopeRef: 'TAJWAL', stationId: null },
      ])
    })

    it('resolves only delegations TO the principal, never FROM them', async () => {
      const { delegator, delegate } = await seedTwoUsers(10)
      await seedDelegationFixture({
        n: 28,
        from: delegator,
        to: delegate,
        scopeRef: 'TAJWAL',
        fromDate: '2026-07-01',
        toDate: '2026-07-31',
      })
      const rows = await resolveActiveDelegations(principalOf(delegator), '2026-07-15')
      expect(rows).toEqual([])
    })
  })
})
