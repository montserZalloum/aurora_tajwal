import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MissingScopeContext,
  buildScopeContext,
  scoped,
  type Principal,
  type ScopeContext,
  type ScopedQuery,
} from '../../../src/kernel/iam/index.js'
import { fixtureId, seedDraftRuleSet, seedUser } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 row `api/test/gates/p0/scope-context.spec.ts`:
 * "a repository call without `ScopeContext` throws; a scoped query on `rule_set`
 * filters by `legal_entity`".
 *
 * Red until P0-T07.
 *
 * Data scope is a MANDATORY predicate applied in the repository layer, server-side
 * (CONVENTIONS §4). The failure this file exists to prevent is not a dramatic one:
 * it is a `SELECT` that was written before the scope mechanism existed, or copied
 * from one that was, and which therefore returns every row in the table. Nothing
 * about it looks wrong. The screen renders, the totals add up, and one site's
 * supervisor is reading another site's payroll.
 *
 * So the absence of a scope is treated as a BUG and surfaced loudly — `scoped()`
 * throws rather than returning the query unchanged, and `MissingScopeContext`
 * carries status 500, not 403, because nobody's permissions are at fault. It is a
 * programming error, and the only safe response to a programming error in a
 * predicate is to refuse to run the query at all.
 *
 * Scopes are also DATED. A supervisor covering another site for a month gets a
 * scope that ends on its own; it is not revoked by someone remembering to revoke
 * it (migration 0005). The last describe attempts to read through an expired one.
 */

const DATE = '2026-05-15'

const RULE_SET_IN_SCOPE = fixtureId('SETSCOPEDA', 1)
const RULE_SET_ALSO_IN_SCOPE = fixtureId('SETSCOPEDB', 2)

/** `rule_set` carries only the company dimension in P0; phase 1 adds the rest. */
const RULE_SET_SCOPE_COLUMNS = { legal_entity: 'legal_entity_id' } as const

async function defaultLegalEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    "SELECT id FROM legal_entity WHERE code = 'TAJWAL'",
  )
  return rows[0]?.id ?? ''
}

/**
 * A session row, written as raw SQL so this spec fails because the scope mechanism
 * is missing and not because `login()` is.
 */
async function openSession(userAccountId: string, realm: 'staff' | 'external', n: number): Promise<string> {
  const id = fixtureId('SESSIONSCOPE', n)
  await ownerPool().query(
    `INSERT INTO session (id, user_account_id, realm, expires_at)
     VALUES ($1, $2, $3, now() + INTERVAL '8 hours')`,
    [id, userAccountId, realm],
  )
  return id
}

/** A context assembled by hand, for the cases that must not depend on the database. */
function contextFor(legalEntityId: string, scopes: ScopeContext['scopes']): ScopeContext {
  const principal: Principal = {
    userAccountId: fixtureId('ACCTSCOPE', 1),
    realm: 'staff',
    roles: ['site_supervisor'],
    permissions: ['rules.rule_set.read'],
    legalEntityId,
  }
  return { principal, scopes, asOf: DATE }
}

async function run(query: ScopedQuery): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string }>(query.text, query.values)
  return rows.map((r) => r.id).sort()
}

describe('phase-0 gate · a query built without a ScopeContext throws', () => {
  const unscoped: ScopedQuery = { text: 'SELECT id FROM rule_set', values: [] }

  it('refuses an absent context rather than returning the query unchanged', async () => {
    // The violation, attempted: ask for a query with no scope and see whether anything
    // executable comes back. "Unrestricted" is never the right reading of a missing
    // predicate — it is the reading that leaks.
    let thrown: unknown
    let escaped: ScopedQuery | undefined
    try {
      escaped = scoped(unscoped, undefined, RULE_SET_SCOPE_COLUMNS)
    } catch (error) {
      thrown = error
    }
    expect(escaped, 'no query may escape scoped() without a context').toBeUndefined()
    expect(thrown).toBeInstanceOf(MissingScopeContext)
  })

  it('carries the code and the status of a bug, not of a permission failure', () => {
    let thrown: unknown
    try {
      scoped(unscoped, undefined, RULE_SET_SCOPE_COLUMNS)
    } catch (error) {
      thrown = error
    }
    const error = thrown as MissingScopeContext
    expect(error.code).toBe(DOMAIN_ERROR_CODES.MissingScopeContext)
    // 500, deliberately. A 403 would suggest the user is not allowed; nobody has been
    // denied anything here. Some code forgot to pass its context.
    expect(error.status).toBe(500)
  })

  it('names where the context went missing', () => {
    // Whoever reads this in a log at month end needs to know which call site to fix,
    // not that "a scope was missing" somewhere in a payroll run touching forty tables.
    let thrown: unknown
    try {
      scoped(unscoped, undefined, RULE_SET_SCOPE_COLUMNS)
    } catch (error) {
      thrown = error
    }
    const error = thrown as MissingScopeContext
    expect(error.details.where).toBeTruthy()
    expect(String(error.message)).toContain(String(error.details.where))
  })
})

describe('phase-0 gate · a scoped query on rule_set filters by legal_entity', () => {
  let legalEntityId: string

  beforeEach(async () => {
    legalEntityId = await defaultLegalEntityId()
    await seedDraftRuleSet({ id: RULE_SET_IN_SCOPE, name: 'scoped a', version: 1 })
    await seedDraftRuleSet({ id: RULE_SET_ALSO_IN_SCOPE, name: 'scoped b', version: 2 })
  })

  it('returns the sets inside the scope', async () => {
    const ctx = contextFor(legalEntityId, [{ kind: 'legal_entity', ref: legalEntityId }])
    const query = scoped({ text: 'SELECT id FROM rule_set', values: [] }, ctx, RULE_SET_SCOPE_COLUMNS)
    expect(await run(query)).toEqual([RULE_SET_ALSO_IN_SCOPE, RULE_SET_IN_SCOPE].sort())
  })

  it('returns nothing for a context scoped to another company', async () => {
    // Both seeded sets belong to the default «الشركة» row, so a context pointing
    // anywhere else must come back empty. If the predicate were dropped this returns
    // two rows, which is exactly the leak the mechanism exists to prevent — and the
    // reason this assertion is the one that matters more than the one above it.
    const ctx = contextFor(legalEntityId, [
      { kind: 'legal_entity', ref: fixtureId('OTHERENTITY', 9) },
    ])
    const query = scoped({ text: 'SELECT id FROM rule_set', values: [] }, ctx, RULE_SET_SCOPE_COLUMNS)
    expect(await run(query)).toEqual([])
  })

  it('adds its predicate to a query that already has a WHERE, without swallowing it', async () => {
    // The caller's own placeholders keep their numbers and the caller's own filter
    // survives. A scope predicate that quietly replaced the caller's WHERE would be a
    // second, subtler version of the same bug.
    const ctx = contextFor(legalEntityId, [{ kind: 'legal_entity', ref: legalEntityId }])
    const query = scoped(
      { text: 'SELECT id FROM rule_set WHERE name = $1', values: ['scoped b'] },
      ctx,
      RULE_SET_SCOPE_COLUMNS,
    )
    expect(await run(query)).toEqual([RULE_SET_ALSO_IN_SCOPE])
  })

  it('ignores a scope kind the entity does not carry', async () => {
    // A supervisor's context legitimately holds site and department scopes. `rule_set`
    // has no site column in P0, so those kinds are simply not filtered on — they must
    // not become a predicate against a column that does not exist, and they must not
    // silently drop the company predicate either.
    const ctx = contextFor(legalEntityId, [
      { kind: 'legal_entity', ref: legalEntityId },
      { kind: 'site', ref: 'SITE-JPMC' },
      { kind: 'department', ref: 'DEPT-MAINT-CENTRAL' },
    ])
    const query = scoped({ text: 'SELECT id FROM rule_set', values: [] }, ctx, RULE_SET_SCOPE_COLUMNS)
    expect(await run(query)).toEqual([RULE_SET_ALSO_IN_SCOPE, RULE_SET_IN_SCOPE].sort())
  })

  it('parameterises the scope reference instead of interpolating it', async () => {
    // A scope_ref is data: it arrives from `data_scope`, which is edited by an admin
    // screen. Interpolating it into SQL would turn the mandatory security predicate
    // into the injection point — the worst possible place for one.
    const hostile = "X' OR '1'='1"
    const ctx = contextFor(legalEntityId, [{ kind: 'legal_entity', ref: hostile }])
    const query = scoped({ text: 'SELECT id FROM rule_set', values: [] }, ctx, RULE_SET_SCOPE_COLUMNS)

    expect(query.text, 'the reference belongs in values, never in the text').not.toContain(hostile)
    expect(query.values).toContain(hostile)
    expect(await run(query), 'and the tautology must not open the table').toEqual([])
  })
})

describe('phase-0 gate · scopes are dated, and an expired one is not in the context', () => {
  const LIVE_SITE = 'SITE-JPMC'
  const EXPIRED_SITE = 'SITE-CEMENTRA'
  const FUTURE_SITE = 'SITE-PHOSPHATE'

  let sessionId = ''
  let userId = ''
  let legalEntityId = ''

  beforeEach(async () => {
    legalEntityId = await defaultLegalEntityId()
    const user = await seedUser({
      id: fixtureId('ACCTSUPERVISOR', 3),
      realm: 'staff',
      login: 'site.supervisor',
      roles: [{ code: 'site_supervisor', permissions: ['rules.rule_set.read'] }],
      // The builder's scopes are open-ended, which is the ordinary case.
      scopes: [
        { kind: 'legal_entity', ref: legalEntityId },
        { kind: 'site', ref: LIVE_SITE },
      ],
    })
    userId = user.id

    // The dated cases go in as raw SQL because the builder only writes open-ended
    // grants. One cover that has ended, one that has not started: both are rows a real
    // `data_scope` table accumulates, and neither may reach the request.
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from, valid_to)
       VALUES ($1, $2, 'site', $3, 'seed', DATE '2025-11-01', DATE '2025-12-01')`,
      [fixtureId('DSEXPIRED', 1), userId, EXPIRED_SITE],
    )
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'site', $3, 'seed', DATE '2030-01-01')`,
      [fixtureId('DSFUTURE', 1), userId, FUTURE_SITE],
    )

    sessionId = await openSession(userId, 'staff', 1)
  })

  it('the expired and future rows are really in data_scope', async () => {
    // The premise, asserted: if the rows were never written, the exclusions below would
    // pass for the wrong reason and this gate would guard nothing.
    const { rows } = await ownerPool().query<{ scope_ref: string }>(
      'SELECT scope_ref FROM data_scope WHERE user_account_id = $1',
      [userId],
    )
    expect(rows.map((r) => r.scope_ref).sort()).toEqual(
      [legalEntityId, EXPIRED_SITE, FUTURE_SITE, LIVE_SITE].sort(),
    )
  })

  it('builds the context from the grants live on the date, and only those', async () => {
    const ctx = await buildScopeContext(sessionId, DATE)

    expect(ctx.asOf).toBe(DATE)
    expect(ctx.principal.userAccountId).toBe(userId)
    expect(ctx.scopes).toContainEqual({ kind: 'site', ref: LIVE_SITE })
    expect(ctx.scopes).toContainEqual({ kind: 'legal_entity', ref: legalEntityId })

    // A cover that ended in December is not a cover in May. The row stays for the audit
    // trail; it stops granting anything on its own, which is the whole point of dating
    // the grant rather than trusting someone to delete it.
    expect(ctx.scopes).not.toContainEqual({ kind: 'site', ref: EXPIRED_SITE })
    expect(ctx.scopes).not.toContainEqual({ kind: 'site', ref: FUTURE_SITE })
  })

  it('cannot read through an expired scope, because the predicate never sees it', async () => {
    // The end-to-end form of the same statement: whatever the context holds is what the
    // query filters by, so an expired grant cannot widen a result set.
    const ctx = await buildScopeContext(sessionId, DATE)
    const refs = ctx.scopes.filter((s) => s.kind === 'site').map((s) => s.ref)
    expect(refs).toEqual([LIVE_SITE])
  })
})
