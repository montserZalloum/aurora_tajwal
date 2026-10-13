import {
  inviteUserSchema,
  type InviteUserInput,
  type SetUserRolesInput,
  type SetUserScopesInput,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildScopeContext,
  type Principal,
  type ScopeContext,
} from '../../../src/kernel/iam/index.js'
import {
  createExternalUserService,
  createUserAdminService,
  EXTERNAL_REVERIFY_LAPSE_CRON,
  EXTERNAL_REVERIFY_LAPSE_QUEUE,
  runContractExpiryCascade,
  runExternalReverifyLapse,
  type Clock,
  type ExternalUserService,
  type UserAdminService,
} from '../../../src/kernel/iam/phase1.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { toBusinessDate, today } from '../../../src/platform/time.js'
import { fixtureId, seedSession, seedUser } from '../../fixtures/p0/index.js'
import {
  externalAgent,
  seedExternalRepFixture,
  seedOrgFixture,
  type ExternalRepFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-1 exit gate, `gate.md` §2 row `gates/p1/external-lifecycle.spec.ts` (PRD §5.8,
 * §3.2.9; phase-1 spec §2.5):
 *
 *   "invite (external requires `client_id`; staff rejects it) → accept sets
 *    `reverify_due_at = +90 d` (or the contract's `external_reverify_days`) → `reverify`
 *    advances it → advancing the fake clock past `reverify_due_at` and running the job →
 *    `suspended` with an audit event; commercial-contract expiry suspends its reps in the
 *    same transaction; offboarding by the client's delegated admin works; sessions are
 *    revoked on deactivate"
 *
 * ## The hole this closes
 *
 * A client representative is an employee of the CLIENT, not of Tajwal. No HR event in
 * this system will ever deactivate him. An ex-employee of Phosphate keeps approving
 * attendance sheets indefinitely, and neither side notices: on Tajwal's side nothing
 * happened, and on the client's side the account is invisible. That is not a hypothetical
 * — it is the shape of every dormant portal account anyone has ever found in an audit.
 *
 * So the account carries a clock, and the rule the whole file exists to pin is one
 * sentence: **silence deactivates; it does not extend.** Nobody objecting is not consent.
 * Only `accept()` and `reverify()` may push the due date forward, and each of them
 * records who confirmed.
 *
 * ## Why the clock is a parameter
 *
 * `createExternalUserService({ clock })` and both job bodies take a `Clock` (phase1.ts)
 * precisely so this file can advance it. A body that calls `new Date()` cannot be tested
 * for lapse at all without waiting ninety days, which in practice means the lapse is
 * never tested and ships broken. `FakeClock` below is the whole reason the dependency
 * exists; an implementation that ignores it fails here.
 *
 * ## Red for the right reason
 *
 * Every factory in `src/kernel/iam/phase1.ts` throws `"P1-T09 has not run: …"`. The
 * factories are called INSIDE each `it` rather than in `beforeEach`, so each test reports
 * that message against its own assertion rather than dying in setup. Three groups of
 * assertions are GREEN today and say so in their comments: the `inviteUserSchema`
 * refinement (P1-T01 landed it), `audit_event.action = 'suspend'` (migration 0107), and
 * the two pg-boss schedule constants.
 */

// ------------------------------------------------------------------ constants

/**
 * The corpus instant every clock in this file starts at, expressed with Amman's offset.
 * Jordan has been permanently UTC+03 since 2022, so the business date and the instant
 * never disagree by a DST hour here — which is what lets the due dates below be stated
 * as literal dates rather than recomputed by the same arithmetic the implementation uses.
 */
const T0 = '2026-09-01T09:00:00+03:00'

/** §5.8's default cadence, and `commercial_contract.external_reverify_days`' DEFAULT. */
const DEFAULT_REVERIFY_DAYS = 90

/** T0 + 90 days, in Asia/Amman. Counted by hand: 29 in Sept, 31 in Oct, 30 in Nov. */
const DUE_AT_90_DAYS = '2026-11-30'

/** A two-week shutdown crew — 0105's own example of why the cadence is per contract. */
const SHUTDOWN_REVERIFY_DAYS = 14

/** T0 + 14 days. */
const DUE_AT_14_DAYS = '2026-09-15'

/** The first business date on which the 90-day rep is overdue. */
const LAPSE_DAY = '2026-12-01'

/** Spec §2.5: the invitation link is good for 72 hours and then it is not. */
const INVITATION_TTL_HOURS = 72

/** Long enough for argon2 and for `acceptInvitationSchema`'s min of 12. */
const NEW_PASSWORD = 'rep-password-2026'

/**
 * A `Clock` a test can move. The lapse job's whole behaviour is "what does the estate
 * look like on a later day", and the only honest way to ask that of a service is to hand
 * it a different day.
 */
class FakeClock implements Clock {
  private at: Date

  constructor(at: string = T0) {
    this.at = new Date(at)
  }

  now(): Date {
    return new Date(this.at.getTime())
  }

  /** Moves the clock forward. Days, because every deadline in §5.8 is counted in days. */
  advanceDays(days: number): void {
    this.at = new Date(this.at.getTime() + days * 86_400_000)
  }

  /** Moves the clock to a business date at 09:00 Amman — the working morning of that day. */
  setBusinessDate(date: string): void {
    this.at = new Date(`${date}T09:00:00+03:00`)
  }
}

type Services = { clock: FakeClock; external: ExternalUserService; users: UserAdminService }

/**
 * Both services over one clock. Called from inside each `it`: `createExternalUserService`
 * throws today, and a throw in a `beforeEach` would report the same failure for every
 * case in the file with no indication of which behaviour is missing.
 */
function servicesAt(clock: FakeClock = new FakeClock()): Services {
  const external = createExternalUserService({ clock })
  const users = createUserAdminService({ external })
  return { clock, external, users }
}

type LinkRow = {
  client_id: string
  contact_email: string
  sponsor_contact: string | null
  verified_at: Date | null
  reverify_due_at: Date | null
  reverify_interval_days: number
  offboarded_at: Date | null
  offboarded_reason: string | null
  offboarded_by: string | null
}

async function linkOf(userAccountId: string): Promise<LinkRow | undefined> {
  const { rows } = await ownerPool().query<LinkRow>(
    `SELECT client_id, contact_email, sponsor_contact, verified_at, reverify_due_at,
            reverify_interval_days, offboarded_at, offboarded_reason, offboarded_by
       FROM external_user_link WHERE user_account_id = $1`,
    [userAccountId],
  )
  return rows[0]
}

type AccountRow = {
  status: string
  client_id: string | null
  password_hash: string | null
  invitation_token_hash: string | null
  invitation_expires_at: Date | null
  deactivated_at: Date | null
  deactivated_by: string | null
  deactivation_reason: string | null
}

async function accountOf(userAccountId: string): Promise<AccountRow | undefined> {
  // The invitation columns are on `user_account`, not on `external_user_link`: migration
  // 0107 moved them (PD-37) so that a STAFF invitation has somewhere to put its token.
  const { rows } = await ownerPool().query<AccountRow>(
    `SELECT status, client_id, password_hash, invitation_token_hash, invitation_expires_at,
            deactivated_at, deactivated_by, deactivation_reason
       FROM user_account WHERE id = $1`,
    [userAccountId],
  )
  return rows[0]
}

/** Counts come back from pg as STRINGS (the type-parser override in platform/db). */
async function countOf(sql: string, values: unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, values)
  return Number(rows[0]?.count ?? '0')
}

/** The `suspend` events written against one account (migration 0107 added the verb). */
async function suspendEvents(userAccountId: string): Promise<
  Array<{ reason: string | null; entity_type: string; after: Record<string, unknown> | null }>
> {
  const { rows } = await ownerPool().query<{
    reason: string | null
    entity_type: string
    after: Record<string, unknown> | null
  }>(
    `SELECT reason, entity_type, after FROM audit_event
      WHERE action = 'suspend' AND entity_id = $1 ORDER BY at, id`,
    [userAccountId],
  )
  return rows
}

/**
 * The principal the session guard would have built from a session row — realm, roles,
 * permissions and scopes all read from the database rather than typed by hand, because a
 * hand-built principal is a principal that can hold a combination the loader would never
 * produce (and `contextFromSession` filters role grants by realm, which is half the law
 * under test).
 */
async function principalOfSession(sessionId: string): Promise<Principal> {
  return (await buildScopeContext(sessionId, today())).principal
}

/** A staff actor — the Tajwal commercial owner in §5.8's language. */
async function staffPrincipal(login: string): Promise<Principal> {
  const staff = await seedUser({ login, realm: 'staff' })
  return principalOfSession(await seedSession(staff.id, { realm: 'staff' }))
}

/** An invite payload complete but for the two fields the realm law is about. */
function invitation(overrides: Partial<InviteUserInput> & { login: string }): InviteUserInput {
  const { login, ...rest } = overrides
  return {
    realm: 'external',
    login,
    display_name: `مندوب ${login}`,
    contact_email: `${login}@client.example`,
    roles: [],
    scopes: [],
    ...rest,
  }
}

// ------------------------------------------------------------ §3.2.9 realm law

describe('A-18 · invite: external REQUIRES a client, staff REFUSES one', () => {
  let org: OrgFixture

  beforeEach(async () => {
    // Truncation is per TEST (setup.ts's beforeEach), so the world is built here.
    org = await seedOrgFixture()
  })

  it('the contract schema already refuses both halves', () => {
    // GREEN today: `inviteUserSchema`'s superRefine landed with P1-T01. It is asserted
    // anyway because the two halves fail for different reasons and one of them is quiet
    // — a staff account carrying a client_id reads like a harmless narrowing and is in
    // fact an internal account a later scope join will treat as a customer's.
    const externalWithoutClient = inviteUserSchema.safeParse(invitation({ login: 'rep-a' }))
    expect(externalWithoutClient.success).toBe(false)
    expect(JSON.stringify(externalWithoutClient.error?.issues)).toContain('client_id')

    const staffWithClient = inviteUserSchema.safeParse(
      invitation({ login: 'staff-a', realm: 'staff', client_id: org.clientId }),
    )
    expect(staffWithClient.success).toBe(false)
    expect(JSON.stringify(staffWithClient.error?.issues)).toContain('client_id')
  })

  it('refuses an external invite with no client, at the SERVICE', async () => {
    // The law lives in `invite()` and not in a CHECK: 0105's header explains why (phase 0
    // seeded U-171 «ممثل العميل» before `client` existed, so the constraint would be
    // false
    // of a seeded row). A law that lives only in the request schema is a law that any
    // internal caller — a seed, a job, a future admin script — walks straight past.
    const { users } = servicesAt()

    await expect(users.invite(invitation({ login: 'rep-no-client' }), 'admin')).rejects.toThrow(
      /client_id/,
    )
    // And it refuses BEFORE writing anything. A half-created external account with no
    // client is an identity whose data scope resolves to nothing in particular, which is
    // a portal login seeing rows nobody decided it should see.
    const externalAccounts = await countOf(
      "SELECT count(*)::text AS count FROM user_account WHERE realm = 'external'",
    )
    expect(externalAccounts).toBe(0)
  })

  it('refuses a staff invite that carries a client', async () => {
    const { users } = servicesAt()

    await expect(
      users.invite(
        invitation({ login: 'staff-with-client', realm: 'staff', client_id: org.clientId }),
        'admin',
      ),
    ).rejects.toThrow(/client_id/)
    // The reserved job actor is a real FK target; this assertion is about human accounts.
    expect(await countOf('SELECT count(*)::text AS count FROM user_account WHERE is_system = false')).toBe(0)
  })

  it('creates the invited account, its link and a hashed 72-hour token', async () => {
    const { users, clock } = servicesAt()

    const issued = await users.invite(
      invitation({ login: 'rep-cl-01', client_id: org.clientId }),
      'admin',
    )

    const account = await accountOf(issued.user.id)
    expect(account?.status, 'invited, not active: the token is still unspent').toBe('invited')
    expect(account?.client_id).toBe(org.clientId)
    expect(account?.password_hash, 'an invited account has no password yet').toBeNull()

    // The token is returned ONCE, to be emailed. Only its hash is stored: an invitation
    // table holding live tokens is a table whose backup grants access.
    expect(issued.token.length).toBeGreaterThan(16)
    expect(account?.invitation_token_hash).not.toBeNull()
    expect(account?.invitation_token_hash).not.toBe(issued.token)

    const expiresAt = new Date(issued.expiresAt)
    expect(expiresAt.getTime() - clock.now().getTime()).toBe(INVITATION_TTL_HOURS * 3_600_000)

    const link = await linkOf(issued.user.id)
    expect(link?.client_id).toBe(org.clientId)
    // An invited rep has an invitation, not yet a clock. `verified_at` and
    // `reverify_due_at` stay NULL until somebody accepts — the constraint
    // `external_user_link_verified_has_due_date` says the same thing from the database.
    expect(link?.verified_at).toBeNull()
    expect(link?.reverify_due_at).toBeNull()
    expect(link?.reverify_interval_days).toBe(DEFAULT_REVERIFY_DAYS)
  })

  it('copies the contract cadence at invitation time and never re-reads it', async () => {
    // §5.8 "per contract": a client with a two-week shutdown crew and a client with a
    // five-year contract do not need the same cadence. Copied rather than read live, so
    // that shortening the cadence later cannot retroactively suspend reps who were
    // verified under the old one — the audit question is always "what was the rule when
    // this person was verified", never "what is the rule now".
    const shutdown = await seedOrgFixture({
      n: 3,
      externalReverifyDays: SHUTDOWN_REVERIFY_DAYS,
    })
    const { users } = servicesAt()

    const issued = await users.invite(
      invitation({ login: 'rep-shutdown', client_id: shutdown.clientId }),
      'admin',
    )
    expect((await linkOf(issued.user.id))?.reverify_interval_days).toBe(SHUTDOWN_REVERIFY_DAYS)

    await ownerPool().query(
      'UPDATE commercial_contract SET external_reverify_days = 365 WHERE id = $1',
      [shutdown.commercialContractId],
    )
    expect(
      (await linkOf(issued.user.id))?.reverify_interval_days,
      'the copied cadence does not follow the contract',
    ).toBe(SHUTDOWN_REVERIFY_DAYS)
  })
})

// ------------------------------------------------------- accept starts the clock

describe('A-18 · accept starts the re-verification clock', () => {
  let org: OrgFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('sets the password, activates, and dates the clock 90 days out', async () => {
    const clock = new FakeClock()
    const { users, external } = servicesAt(clock)

    const issued = await users.invite(
      invitation({ login: 'rep-accepts', client_id: org.clientId }),
      'admin',
    )
    const rep = await external.accept(issued.user.id, {
      token: issued.token,
      password: NEW_PASSWORD,
    })

    const account = await accountOf(issued.user.id)
    expect(account?.status).toBe('active')
    expect(account?.password_hash, 'the token bought a password').not.toBeNull()

    const link = await linkOf(issued.user.id)
    expect(link?.verified_at).not.toBeNull()
    expect(toBusinessDate(link?.verified_at ?? new Date(0))).toBe(toBusinessDate(clock.now()))
    // The golden date comes from §5.8's ninety days and the corpus instant T0, counted by
    // hand above — not from whatever the implementation happens to produce.
    expect(toBusinessDate(link?.reverify_due_at ?? new Date(0))).toBe(DUE_AT_90_DAYS)
    // The row the A-18 tab renders says the same thing, server-side (INV-9): a browser in
    // another timezone must not be what decides whether an account lapsed today.
    expect(rep.reverify_due_at).not.toBeNull()
    expect(toBusinessDate(new Date(rep.reverify_due_at ?? ''))).toBe(DUE_AT_90_DAYS)
    expect(rep.reverify_interval_days).toBe(DEFAULT_REVERIFY_DAYS)
    expect(rep.days_to_due).toBe(DEFAULT_REVERIFY_DAYS)
  })

  it('honours the contract cadence rather than the ninety-day default', async () => {
    const shutdown = await seedOrgFixture({ n: 3, externalReverifyDays: SHUTDOWN_REVERIFY_DAYS })
    const { users, external } = servicesAt()

    const issued = await users.invite(
      invitation({ login: 'rep-shutdown-accepts', client_id: shutdown.clientId }),
      'admin',
    )
    await external.accept(issued.user.id, { token: issued.token, password: NEW_PASSWORD })

    expect(toBusinessDate((await linkOf(issued.user.id))?.reverify_due_at ?? new Date(0))).toBe(
      DUE_AT_14_DAYS,
    )
  })

  it('refuses a token that is not the one that was issued', async () => {
    // The token IS the authentication on this endpoint — the account has no password yet
    // — so a body that accepts any string accepts anybody.
    const { users, external } = servicesAt()

    const issued = await users.invite(
      invitation({ login: 'rep-bad-token', client_id: org.clientId }),
      'admin',
    )
    await expect(
      external.accept(issued.user.id, { token: `${issued.token}x`, password: NEW_PASSWORD }),
    ).rejects.toThrow()
    expect((await accountOf(issued.user.id))?.status).toBe('invited')
  })
})

// ------------------------------------------------------------- reverify advances

describe('A-18 · reverify advances the clock, and only a human can', () => {
  let org: OrgFixture
  let rep: ExternalRepFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ clientId: org.clientId })
  })

  it('moves verified_at to now and the due date one interval past it', async () => {
    const clock = new FakeClock()
    const { external } = servicesAt(clock)
    const before = await linkOf(rep.userAccountId)

    // Sixty days into the ninety: the sponsor confirms the person still works there.
    clock.advanceDays(60)
    const row = await external.reverify(
      rep.userAccountId,
      { sponsor_contact: 'new.sponsor@client.example' },
      await staffPrincipal('commercial-owner'),
    )

    const after = await linkOf(rep.userAccountId)
    expect(toBusinessDate(after?.verified_at ?? new Date(0))).toBe(toBusinessDate(clock.now()))
    // Advanced from NOW, by the interval — not from the old due date, which would let a
    // late confirmation quietly buy back the days nobody was watching.
    expect(toBusinessDate(after?.reverify_due_at ?? new Date(0))).toBe(
      toBusinessDate(new Date(clock.now().getTime() + DEFAULT_REVERIFY_DAYS * 86_400_000)),
    )
    expect((after?.reverify_due_at ?? new Date(0)).getTime()).toBeGreaterThan(
      (before?.reverify_due_at ?? new Date(0)).getTime(),
    )
    expect(after?.sponsor_contact, 'who vouches is part of the record').toBe(
      'new.sponsor@client.example',
    )
    expect(row.days_to_due).toBe(DEFAULT_REVERIFY_DAYS)
  })

  it('writes an audit event naming who confirmed', async () => {
    // Re-verification deliberately takes no `reason` (demanding prose for the routine act
    // is how a control becomes a formality). Who confirmed and when is the fact anyone
    // will actually ask for, so it has to be in the log.
    const actor = await staffPrincipal('commercial-owner-2')
    const { external } = servicesAt()

    await external.reverify(rep.userAccountId, { sponsor_contact: null }, actor)

    expect(
      await countOf(
        `SELECT count(*)::text AS count FROM audit_event
          WHERE entity_type = 'user_account' AND entity_id = $1 AND actor_id = $2`,
        [rep.userAccountId, actor.userAccountId],
      ),
    ).toBeGreaterThan(0)
  })

  it('refuses a rep re-verifying himself', async () => {
    // The authority is a realm question, which is why `reverify` takes a `Principal` and
    // not an actor id: an account that can extend its own life has no clock on it at all.
    const { external } = servicesAt()

    await expect(
      external.reverify(
        rep.userAccountId,
        { sponsor_contact: null },
        await principalOfSession(rep.sessionId),
      ),
    ).rejects.toThrow()
  })
})

// -------------------------------------------------------- silence deactivates

describe('A-18 · the lapse job: silence deactivates, it does not extend', () => {
  let org: OrgFixture
  let rep: ExternalRepFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ clientId: org.clientId })
    // Verified at T0 with the default cadence, so the due date is the golden one.
    await ownerPool().query(
      `UPDATE external_user_link
          SET verified_at = $2::timestamptz,
              reverify_due_at = $3::timestamptz,
              reverify_interval_days = $4
        WHERE user_account_id = $1`,
      [rep.userAccountId, T0, `${DUE_AT_90_DAYS}T09:00:00+03:00`, DEFAULT_REVERIFY_DAYS],
    )
  })

  it('suspends the account once the clock is past the due date', async () => {
    const clock = new FakeClock()
    clock.setBusinessDate(LAPSE_DAY)

    const lapse = await runExternalReverifyLapse({ clock })

    expect(lapse.asOf, 'the run compares on the Amman business date').toBe(LAPSE_DAY)
    expect(lapse.suspended).toContain(rep.userAccountId)
    expect((await accountOf(rep.userAccountId))?.status).toBe('suspended')
  })

  it('leaves an account whose date has not passed alone', async () => {
    // The mirror-image failure. A job that suspends early is not a safer job — it is one
    // that locks a client's approver out of a payroll week for no reason, and the next
    // person to be asked about it turns the whole control off.
    const clock = new FakeClock()
    clock.setBusinessDate(DUE_AT_90_DAYS)

    const lapse = await runExternalReverifyLapse({ clock })

    expect(lapse.suspended, 'due TODAY is not yet overdue').not.toContain(rep.userAccountId)
    expect((await accountOf(rep.userAccountId))?.status).toBe('active')
  })

  it('writes audit_event(action = suspend) carrying the reason', async () => {
    const clock = new FakeClock()
    clock.setBusinessDate(LAPSE_DAY)

    await runExternalReverifyLapse({ clock })

    const events = await suspendEvents(rep.userAccountId)
    expect(events, 'the event is the only proof that silence did this').toHaveLength(1)
    expect(events[0]?.entity_type).toBe('user_account')
    // Spec §2.5 names the reason «reverification lapsed». The assertion is on the fact
    // being recorded, not on one wording: what nobody may lose is that the account was
    // closed by a deadline and not by a person.
    expect(events[0]?.reason ?? '').not.toBe('')
    expect(events[0]?.after).toMatchObject({ status: 'suspended' })
  })

  it('is idempotent: a second run finds nothing and writes nothing', async () => {
    // Operations reruns a job it is not sure fired. A second suspension event on the same
    // account would make the log say it happened twice.
    const clock = new FakeClock()
    clock.setBusinessDate(LAPSE_DAY)

    await runExternalReverifyLapse({ clock })
    const second = await runExternalReverifyLapse({ clock })

    expect(second.suspended).toEqual([])
    expect(await suspendEvents(rep.userAccountId)).toHaveLength(1)
  })

  it('accepts the `suspend` verb at the database', async () => {
    // GREEN today, and deliberately so: `audit_event.action` is a CLOSED CHECK, and
    // migration 0107 added `suspend`, `merge` and `deactivate` to it. If a later
    // migration re-narrows the vocabulary, the lapse job's event would fail at INSERT in
    // production and this line is what would say so first.
    await expect(
      ownerPool().query(
        `INSERT INTO audit_event (id, entity_type, entity_id, action, actor_id)
         VALUES ('01SUSPENDVERB0000000000001', 'user_account', $1, 'suspend', 'gate')`,
        [rep.userAccountId],
      ),
    ).resolves.toBeDefined()
    await expect(
      ownerPool().query(
        `INSERT INTO audit_event (id, entity_type, entity_id, action, actor_id)
         VALUES ('01SUSPENDVERB0000000000002', 'user_account', $1, 'suspension', 'gate')`,
        [rep.userAccountId],
      ),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('is scheduled daily, before the working day in Amman', () => {
    // GREEN today (both are constants). Named here because the schedule is half the
    // control: a lapse job that exists and is never registered suspends nobody.
    expect(EXTERNAL_REVERIFY_LAPSE_QUEUE).toBe('external-reverify-lapse')
    expect(EXTERNAL_REVERIFY_LAPSE_CRON).toBe('0 3 * * *')
  })
})

// ------------------------------------------------ the commercial-contract cascade

describe('A-18 · commercial-contract expiry suspends its reps in ONE transaction', () => {
  let org: OrgFixture
  let rep: ExternalRepFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ clientId: org.clientId })
  })

  it('suspends the client reps of the expired contract', async () => {
    const { external } = servicesAt()

    const cascade = await withTransaction((tx) =>
      external.cascadeContractExpiry(tx, org.commercialContractId, 'commercial-owner'),
    )

    expect(cascade.clientId).toBe(org.clientId)
    expect(cascade.suspended).toEqual([rep.userAccountId])
    expect((await accountOf(rep.userAccountId))?.status).toBe('suspended')
    expect(await suspendEvents(rep.userAccountId)).toHaveLength(1)
  })

  it('rolls back with the caller: no rep is suspended by a change that did not land', async () => {
    // THE point of the row. `tx` is the first parameter and not an optional convenience
    // because spec §2.5 says the suspension happens "in the same transaction as the
    // status change". Two failures are possible and this asserts against both: a commit
    // that lands the expiry without the suspensions leaves live portal logins on a
    // contract that ended, and a suspension that survives a rolled-back expiry locks out
    // a client whose contract is still running.
    const { external } = servicesAt()

    await expect(
      withTransaction(async (tx) => {
        await external.cascadeContractExpiry(tx, org.commercialContractId, 'commercial-owner')
        // Whatever the caller was doing around the cascade fails here — an EXCLUDE
        // violation on the successor row, a validation error, a lost connection.
        throw new Error('the caller failed after the cascade')
      }),
    ).rejects.toThrow('the caller failed after the cascade')

    expect((await accountOf(rep.userAccountId))?.status).toBe('active')
    expect(await suspendEvents(rep.userAccountId)).toHaveLength(0)
  })

  it('keeps the reps of a client that still has another live contract', async () => {
    // "Only reps whose LAST live contract with that client this was." A client with two
    // contracts renewing one at a time would otherwise lose its approvers on every
    // renewal boundary, which is how a control gets switched off for being annoying.
    const secondContractId = fixtureId('CMCB', 1)
    await ownerPool().query(
      `INSERT INTO commercial_contract
         (id, legal_entity_id, client_id, series_id, contract_number, valid_from, valid_to,
          special_month_billing_face, billable_default,
          external_reverify_days, status, created_by)
       VALUES ($1, $2, $3, $1, 'CMC-01-SECOND', DATE '2026-01-01', NULL, 'value', true, 90,
               'active', 'gate')`,
      [secondContractId, org.legalEntityId, org.clientId],
    )
    const { external } = servicesAt()

    const cascade = await withTransaction((tx) =>
      external.cascadeContractExpiry(tx, org.commercialContractId, 'commercial-owner'),
    )

    expect(cascade.suspended).toEqual([])
    expect((await accountOf(rep.userAccountId))?.status).toBe('active')
  })

  it('the daily job cascades every contract whose valid_to has passed', async () => {
    await ownerPool().query(
      "UPDATE commercial_contract SET valid_to = DATE '2026-08-31' WHERE id = $1",
      [org.commercialContractId],
    )
    const clock = new FakeClock()

    const run = await runContractExpiryCascade({ clock })

    expect(run.asOf).toBe(today(clock.now()))
    expect(run.cascades.map((c) => c.commercialContractId)).toContain(org.commercialContractId)
    expect((await accountOf(rep.userAccountId))?.status).toBe('suspended')
  })
})

// ------------------------------------------------------------------ offboarding

describe('A-18 · the client offboards its own person', () => {
  let org: OrgFixture
  let rep: ExternalRepFixture
  let delegatedAdmin: ExternalRepFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ n: 1, clientId: org.clientId })
    // Phase 1's matrix has exactly one external role (`external_client_rep`), so "the
    // client's delegated admin" is an external principal of THIS client. The boundary the
    // assertions are about is the client, which is the boundary §5.8 is about.
    delegatedAdmin = await seedExternalRepFixture({
      n: 2,
      login: 'client-admin',
      clientId: org.clientId,
    })
  })

  it('offboards, deactivates and records who and why', async () => {
    // Waiting for Tajwal to notice that somebody left the client is the exact failure
    // §5.8 exists to prevent: the client knows the day it happens and Tajwal never does.
    const { external } = servicesAt()

    const row = await external.offboard(
      rep.userAccountId,
      { reason: 'انتهت علاقته بالعميل' },
      await principalOfSession(delegatedAdmin.sessionId),
    )

    const link = await linkOf(rep.userAccountId)
    expect(link?.offboarded_at).not.toBeNull()
    expect(link?.offboarded_reason).toBe('انتهت علاقته بالعميل')
    expect(link?.offboarded_by).toBe(delegatedAdmin.userAccountId)
    expect(row.offboarded_at).not.toBeNull()
    // Offboarding is archival, like everything else here (INV-10): the row stays and the
    // account is refused entry.
    expect((await accountOf(rep.userAccountId))?.status).toBe('deactivated')
  })

  it.each([
    { starts: '2026-08-31', ends: null, closed: '2026-09-01', withdrawn: true },
    { starts: '2026-09-01', ends: null, closed: null, withdrawn: true },
    { starts: '2026-09-01', ends: '2026-09-10', closed: '2026-09-10', withdrawn: true },
    { starts: '2026-09-02', ends: '2026-09-10', closed: '2026-09-10', withdrawn: true },
    { starts: '2026-08-30', ends: '2026-09-01', closed: '2026-09-01', withdrawn: false },
  ])('offboards without erasing scope history ($starts → $ends)', async ({ starts, ends, closed, withdrawn }) => {
    const { users, external } = servicesAt()
    const issued = await users.invite(invitation({
      login: 'rep-scope-close', client_id: org.clientId, roles: [delegatedAdmin.roleId],
    }), 'admin')
    await external.accept(issued.user.id, { token: issued.token, password: NEW_PASSWORD })
    const sessionId = await seedSession(issued.user.id, { realm: 'external' })
    await ownerPool().query(
      'UPDATE data_scope SET valid_from = $2::date, valid_to = $3::date WHERE user_account_id = $1',
      [issued.user.id, starts, ends],
    )
    const linkBefore = await linkOf(issued.user.id)
    const rolesBefore = await ownerPool().query('SELECT * FROM user_role WHERE user_account_id = $1 ORDER BY id', [issued.user.id])

    await external.offboard(issued.user.id, { reason: 'انتهاء تمثيل العميل' }, await principalOfSession(delegatedAdmin.sessionId))

    expect((await accountOf(issued.user.id))?.status).toBe('deactivated')
    const { rows: scopes } = await ownerPool().query<{
      valid_from: string; valid_to: string | null; withdrawn_at: Date | null
    }>('SELECT valid_from::text, valid_to::text, withdrawn_at FROM data_scope WHERE user_account_id = $1', [issued.user.id])
    expect(scopes).toHaveLength(1)
    expect(scopes[0]).toMatchObject({ valid_from: starts, valid_to: closed })
    expect(scopes[0]!.withdrawn_at !== null).toBe(withdrawn)
    expect(await countOf('SELECT count(*)::text AS count FROM session WHERE user_account_id = $1 AND revoked_at IS NULL', [issued.user.id])).toBe(0)
    await expect(buildScopeContext(sessionId, toBusinessDate(new Date(T0)))).rejects.toThrow()
    const link = await linkOf(issued.user.id)
    expect(link).toMatchObject({
      verified_at: linkBefore!.verified_at, reverify_due_at: linkBefore!.reverify_due_at,
      offboarded_at: new Date(T0), offboarded_reason: 'انتهاء تمثيل العميل', offboarded_by: delegatedAdmin.userAccountId,
    })
    // Offboarding archives the link and account; role dating is not a closer on this path.
    expect((await ownerPool().query('SELECT * FROM user_role WHERE user_account_id = $1 ORDER BY id', [issued.user.id])).rows).toEqual(rolesBefore.rows)
    expect(await countOf("SELECT count(*)::text AS count FROM audit_event WHERE entity_id = $1 AND action = 'deactivate' AND reason = $2", [issued.user.id, 'انتهاء تمثيل العميل'])).toBe(1)
  })

  it('the offboard API succeeds immediately after same-day invitation and activation', async () => {
    const app = await createTestApp()
    try {
      const staff = await app.asStaff()
      const { users, external } = servicesAt(new FakeClock(new Date().toISOString()))
      const issued = await users.invite(invitation({
        login: 'rep-same-day-api', client_id: org.clientId, roles: [delegatedAdmin.roleId],
      }), staff.userAccountId)
      await external.accept(issued.user.id, { token: issued.token, password: NEW_PASSWORD })
      await seedSession(issued.user.id, { realm: 'external' })
      expect((await accountOf(issued.user.id))?.status).toBe('active')

      const response = await staff.agent.post(`/api/users/${issued.user.id}/offboard`).send({ reason: 'انتهاء تمثيل العميل' })
      expect(response.status, response.text).toBe(201)
      expect(response.body.offboarded_at).not.toBeNull()
      expect((await accountOf(issued.user.id))?.status).toBe('deactivated')
      expect(await countOf('SELECT count(*)::text AS count FROM data_scope WHERE user_account_id = $1 AND withdrawn_at IS NULL', [issued.user.id])).toBe(0)
      expect(await countOf('SELECT count(*)::text AS count FROM session WHERE user_account_id = $1 AND revoked_at IS NULL', [issued.user.id])).toBe(0)
    } finally {
      await app.close()
    }
  })

  it("refuses another client's delegated admin", async () => {
    // The one thing that must not be true of "the client can offboard": that ANY external
    // principal can. PRD §8.5 frames this whole surface as the one deciding whether a
    // client rep can reach another client's data.
    const otherOrg = await seedOrgFixture({ n: 4 })
    const stranger = await seedExternalRepFixture({
      n: 5,
      login: 'other-client-admin',
      clientId: otherOrg.clientId,
    })
    const { external } = servicesAt()

    await expect(
      external.offboard(
        rep.userAccountId,
        { reason: 'محاولة من عميل آخر' },
        await principalOfSession(stranger.sessionId),
      ),
    ).rejects.toThrow()
    expect((await accountOf(rep.userAccountId))?.status).toBe('active')
    expect((await linkOf(rep.userAccountId))?.offboarded_at).toBeNull()
  })

  it('refuses a blank reason', async () => {
    // §5.8 marks offboarding `is_sensitive`, and «مطلوب» has to mean more than a non-empty
    // string or the field fills with a space. `external_user_link_offboarding_has_reason`
    // is the database saying the same thing from underneath.
    const { external } = servicesAt()

    await expect(
      external.offboard(
        rep.userAccountId,
        { reason: '  ' },
        await principalOfSession(delegatedAdmin.sessionId),
      ),
    ).rejects.toThrow()
    expect((await accountOf(rep.userAccountId))?.status).toBe('active')
  })
})

// -------------------------------------------------- deactivate revokes sessions

describe('A-18 · deactivate revokes live sessions in the same transaction', () => {
  let app: TestApp
  let org: OrgFixture
  let rep: ExternalRepFixture
  let agent: Agent

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ clientId: org.clientId })
    app = await createTestApp()
    agent = await externalAgent(app, rep)
  })

  afterEach(async () => {
    await app?.close()
  })

  it('the cookie that worked a moment ago is worth nothing', async () => {
    // PD-3: the session ROW is the truth, which is the whole reason sessions are rows.
    // A deactivation that waits for a cookie to expire is a deactivation that does not
    // take effect on the day somebody is walked off a site.
    expect((await agent.get('/api/auth/me')).status, 'live before').toBe(200)

    const { users } = servicesAt()
    await users.deactivate(rep.userAccountId, { reason: 'انتهاء التعاقد' }, 'admin')

    const account = await accountOf(rep.userAccountId)
    expect(account?.status).toBe('deactivated')
    // `user_account_deactivation_is_reasoned` demands all three together; the service
    // must set them together rather than leaving the CHECK to catch it.
    expect(account?.deactivated_at).not.toBeNull()
    expect(account?.deactivated_by).toBe('admin')
    expect(account?.deactivation_reason).toBe('انتهاء التعاقد')

    expect(
      await countOf(
        `SELECT count(*)::text AS count FROM session
          WHERE user_account_id = $1 AND revoked_at IS NULL`,
        [rep.userAccountId],
      ),
      'no live session survives the deactivation',
    ).toBe(0)
    expect((await agent.get('/api/auth/me')).status, 'dead after').toBe(401)
  })
})

// ------------------------------------------------------ reactivate: the way back

/** The `activate` events written against one account, oldest first. */
async function activateEvents(userAccountId: string): Promise<
  Array<{ reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>
> {
  const { rows } = await ownerPool().query<{
    reason: string | null
    before: Record<string, unknown> | null
    after: Record<string, unknown> | null
  }>(
    `SELECT reason, before, after FROM audit_event
      WHERE action = 'activate' AND entity_id = $1 ORDER BY at, id`,
    [userAccountId],
  )
  return rows
}

describe('A-13 · reactivate is the way back from deactivate, and only from there', () => {
  it('restores a staff account to active, clears the deactivation columns, and says why', async () => {
    // INV-10 keeps the row so that a period of access can be accounted for; the same
    // kept row is what makes restoring the account possible at all. A screen that can
    // archive and never restore leaves the admin re-inviting a person who already has
    // an account, a login and a history — which is a duplicate identity, not a fix.
    const staff = await seedUser({ login: 'returning-staff', passwordHash: 'kept-hash' })
    const { users } = servicesAt()
    await users.deactivate(staff.id, { reason: 'إجازة طويلة' }, 'admin')
    expect((await accountOf(staff.id))?.status).toBe('deactivated')

    const row = await users.reactivate(staff.id, { reason: 'عودة من الإجازة' }, 'admin')

    expect(row.status).toBe('active')
    const account = await accountOf(staff.id)
    expect(account?.status).toBe('active')
    // Cleared TOGETHER, the mirror of how `deactivate` set them together; the history
    // is on the audit event, not on columns that would otherwise describe an active
    // account as deactivated.
    expect(account?.deactivated_at).toBeNull()
    expect(account?.deactivated_by).toBeNull()
    expect(account?.deactivation_reason).toBeNull()
    expect(account?.password_hash, 'the password survives the round trip').toBe('kept-hash')

    const events = await activateEvents(staff.id)
    expect(events).toHaveLength(1)
    expect(events[0]?.reason).toBe('عودة من الإجازة')
    expect(events[0]?.before).toEqual({ status: 'deactivated' })
    expect(events[0]?.after).toEqual({ status: 'active' })
  })

  it('returns an account that never set a password to invited, not active', async () => {
    // `active` with no password hash is a door with no key and no way to cut one:
    // `resendInvitation` refuses anything but `invited`. So the account goes back to
    // where it was — waiting for its invitation to be accepted.
    const invited = await seedUser({ login: 'never-accepted', status: 'invited' })
    const { users } = servicesAt()
    await users.deactivate(invited.id, { reason: 'دُعي بالخطأ' }, 'admin')

    const row = await users.reactivate(invited.id, { reason: 'الدعوة صحيحة بعد كل شيء' }, 'admin')

    expect(row.status).toBe('invited')
    expect((await accountOf(invited.id))?.status).toBe('invited')
    // And the invitation can be re-issued from there.
    await expect(users.resendInvitation(invited.id, 'admin')).resolves.toMatchObject({
      user: { status: 'invited' },
    })
  })

  it('refuses an account that is not deactivated', async () => {
    const active = await seedUser({ login: 'still-active', passwordHash: 'h' })
    const { users } = servicesAt()

    await expect(users.reactivate(active.id, { reason: 'لا شيء' }, 'admin')).rejects.toMatchObject({
      status: 422,
    })
    expect(await activateEvents(active.id)).toHaveLength(0)
  })

  it('refuses an offboarded client rep: §5.8 re-invites, it does not resurrect', async () => {
    // Offboarding closed the link (who, why, which side), every delegation and every
    // data scope. A status flip would bring back a rep with none of that restored and
    // a lifecycle record that says the account ended.
    const org = await seedOrgFixture()
    const rep = await seedExternalRepFixture({ n: 1, clientId: org.clientId })
    const { external, users } = servicesAt()
    await external.offboard(
      rep.userAccountId,
      { reason: 'انتهت علاقته بالعميل' },
      await staffPrincipal('commercial-owner'),
    )
    expect((await accountOf(rep.userAccountId))?.status).toBe('deactivated')

    await expect(
      users.reactivate(rep.userAccountId, { reason: 'رجع إلى العميل' }, 'admin'),
    ).rejects.toMatchObject({ status: 422 })
    expect((await accountOf(rep.userAccountId))?.status).toBe('deactivated')
    expect((await linkOf(rep.userAccountId))?.offboarded_at).not.toBeNull()
  })

  it('refuses a blank reason (PD-44) and changes nothing', async () => {
    const staff = await seedUser({ login: 'unreasoned-return', passwordHash: 'h' })
    const { users } = servicesAt()
    await users.deactivate(staff.id, { reason: 'إجازة طويلة' }, 'admin')

    await expect(users.reactivate(staff.id, { reason: '  ' }, 'admin')).rejects.toThrow()
    expect((await accountOf(staff.id))?.status).toBe('deactivated')
  })
})

// ------------------------------------ a withdrawal takes effect when it is made

/**
 * A-13 · `PUT /users/{id}/roles` and `PUT /users/{id}/scopes` (spec §2.5, gate.md §3
 * row 10, PD-46, migration 0110).
 *
 * ## Why this group is in the external-lifecycle file
 *
 * It is the same sentence read from the other end. Everything above pins «silence
 * deactivates»: an account nobody re-verified stops working on its own, on the day the
 * clock says so. This pins the other half — «a correction takes effect when it is
 * made». Both are about the day access ENDS, and both had the same failure available to
 * them: the endpoint reports success and the account keeps what it was supposed to lose.
 *
 * ## The defect (P1-FIX-07)
 *
 * Both endpoints take the COMPLETE set and withdraw a grant the new set no longer names
 * by CLOSING the dated row, never by deleting it (INV-10 — an erased grant is a period
 * of access nobody can account for afterwards). That much is right. But
 * `user_role_valid_range` and `data_scope_valid_range` forbid `valid_to = valid_from`,
 * so a grant that STARTED TODAY could only be closed at `valid_from + 1 day` and stayed
 * live until midnight, and a FUTURE-dated one came into force on its start date exactly
 * as if nobody had withdrawn it. An admin who granted `super_admin` by mistake at 09:00
 * and corrected it at 09:00:30 was told the correction had been saved, and the account
 * held `super_admin` for the rest of the day. A date cannot say «this stopped at
 * 09:00:30»; a timestamp can, so migration 0110 gave both tables `withdrawn_at` and
 * every reader of a LIVE grant filters on it.
 *
 * ## What these cases assert, and what they refuse to assert
 *
 * The RESOLVED PRINCIPAL and the resolved scopes — what `buildScopeContext()` puts on
 * the next request, which is what `can()` and every repository predicate actually read.
 * Never the `user_role` or `data_scope` row: the row is precisely the thing that stayed
 * there and lied, and a case that read it back would have been green right through the
 * defect. `GET /users` is no good either, and deliberately so — `loadUserRows` returns
 * the whole dated history of a grant so the A-13 screen can show what was held and when.
 *
 * Reverting looks like: dropping either `withdrawn_at IS NULL` line from
 * `contextFromSession` (kernel/iam/index.ts), or letting `closingDateFor`
 * (kernel/iam/users.admin.service.ts) go back to shortening `valid_to` alone. Either one
 * turns the first, second and fourth cases red — the withdrawn grant is still on the
 * principal, on the day it was withdrawn and on the day it was due to start.
 *
 * The revival cases are the counterweight and they are not decoration. A withdrawal that
 * could never be lifted would satisfy every assertion above and be the worse bug:
 * `user_role_no_overlap` refuses a fresh row over the same period, so a re-grant would
 * either 409 or leave the account holding a grant that is present, listed by the
 * endpoint, and dead. Dropping the `SET withdrawn_at = NULL` revival turns them red.
 */

/** The staff role the story is about: the one an accidental grant costs the most. */
const SUPER_ADMIN = 'super_admin'

/**
 * One permission off `super_admin`'s row in the matrix, seeded rather than the whole row:
 * what is under test is that the permission arrives and LEAVES with the grant, and a
 * hundred codes prove that no better than one does.
 */
const GRANT_ROLE_PERMISSION = 'iam.users.grant_role'

/** A complete role set, every grant starting TODAY — the shape a date could not close. */
function rolesFromToday(roleIds: readonly string[], reason: string): SetUserRolesInput {
  return {
    grants: roleIds.map((roleId) => ({ role_id: roleId, valid_from: today(), valid_to: null })),
    reason,
  }
}

/** The same, for `client` data scopes: the complete set, all of it starting today. */
function clientScopesFromToday(refs: readonly string[], reason: string): SetUserScopesInput {
  return {
    scopes: refs.map((ref) => ({
      scope_kind: 'client',
      scope_ref: ref,
      valid_from: today(),
      valid_to: null,
    })),
    reason,
  }
}

/**
 * The scopes the request guard would have carried, read the same way `principalOfSession`
 * reads the principal — from the database, through the loader, never assembled by hand.
 */
async function scopesOfSession(sessionId: string): Promise<ScopeContext['scopes']> {
  return (await buildScopeContext(sessionId, today())).scopes
}

describe('A-13 · user scope rows carry the referenced catalogue name', () => {
  let org: OrgFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  it('resolves each scope reference without replacing the stable key', async () => {
    const user = await seedUser({
      login: 'scope-labels',
      realm: 'staff',
      scopes: [
        { kind: 'legal_entity', ref: org.legalEntityId },
        { kind: 'client', ref: org.clientId },
        { kind: 'site', ref: org.siteId },
        { kind: 'department', ref: org.openDepartmentId },
        { kind: 'work_package', ref: org.workPackageId },
      ],
    })
    const { users } = servicesAt()

    const result = await users.list({ page: 1, limit: 50 }, user.id)
    const row = result.rows.find((candidate) => candidate.id === user.id)
    expect(row).toBeDefined()
    expect(row?.scopes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope_kind: 'legal_entity',
          scope_ref: org.legalEntityId,
          scope_label: 'تجوال',
        }),
        expect.objectContaining({
          scope_kind: 'client',
          scope_ref: org.clientId,
          scope_label: 'عميل 01',
        }),
        expect.objectContaining({
          scope_kind: 'site',
          scope_ref: org.siteId,
          scope_label: 'موقع 01',
        }),
        expect.objectContaining({
          scope_kind: 'department',
          scope_ref: org.openDepartmentId,
          scope_label: 'التعبئة',
        }),
        expect.objectContaining({
          scope_kind: 'work_package',
          scope_ref: org.workPackageId,
          scope_label: 'حزمة عمل 01',
        }),
      ]),
    )
  })
})

describe('A-13 · a grant withdrawn today is dead today, not at midnight', () => {
  let org: OrgFixture
  let rep: ExternalRepFixture
  /** The Tajwal admin doing the granting and the taking back. */
  let actor: Principal
  let superAdminRoleId: string
  /** The account the mistake is made ON. Never the actor: that is 409 `SelfGrant`. */
  let target: { id: string }
  let targetSession: string

  beforeEach(async () => {
    org = await seedOrgFixture()
    rep = await seedExternalRepFixture({ clientId: org.clientId })

    const admin = await seedUser({
      login: 'iam-admin',
      realm: 'staff',
      roles: [{ code: SUPER_ADMIN, permissions: [GRANT_ROLE_PERMISSION] }],
    })
    superAdminRoleId = admin.roleIds[0] ?? ''
    actor = await principalOfSession(await seedSession(admin.id, { realm: 'staff' }))

    // Seeded with no roles at all, so «carries super_admin» and «does not» are the only
    // two readings its principal can have.
    target = await seedUser({ login: 'ops-assistant', realm: 'staff' })
    targetSession = await seedSession(target.id, { realm: 'staff' })
  })

  it('the role granted this morning and taken back the same minute is gone NOW', async () => {
    const { users } = servicesAt()

    // 09:00 — the mistake. A grant starting today, which is what an admin means when he
    // grants a role: not «from tomorrow», from now.
    await users.setRoles(
      target.id,
      rolesFromToday([superAdminRoleId], 'تفويض مؤقت أثناء إجازة المدير'),
      actor,
    )
    const granted = await principalOfSession(targetSession)
    expect(granted.roles, 'a grant starting today is live today').toContain(SUPER_ADMIN)
    expect(granted.permissions, 'and the permission comes with it').toContain(
      GRANT_ROLE_PERMISSION,
    )

    // 09:00:30 — the correction. The COMPLETE set no longer names it; nothing is deleted.
    await users.setRoles(target.id, rolesFromToday([], 'الإسناد كان خطأً وسُحب فوراً'), actor)

    const after = await principalOfSession(targetSession)
    expect(after.roles, 'the withdrawal is effective now, not at midnight').not.toContain(
      SUPER_ADMIN,
    )
    // The line that matters operationally: `can()` reads `permissions`, so a role that
    // lingers for the rest of the day is a day of `iam.users.grant_role` on an account
    // somebody already corrected.
    expect(after.permissions).not.toContain(GRANT_ROLE_PERMISSION)
  })

  it('a grant withdrawn BEFORE it starts never comes into force', async () => {
    // The half that is invisible until it bites: nothing looks wrong on the day of the
    // withdrawal — the grant was not live anyway — and then it switches itself on next
    // week. `buildScopeContext` takes the date as a parameter precisely so this question
    // can be asked without waiting for the day.
    const nextWeek = toBusinessDate(new Date(Date.now() + 7 * 86_400_000))
    const { users } = servicesAt()

    await users.setRoles(
      target.id,
      {
        grants: [{ role_id: superAdminRoleId, valid_from: nextWeek, valid_to: null }],
        reason: 'تفويض يبدأ الأسبوع القادم',
      },
      actor,
    )
    expect(
      (await principalOfSession(targetSession)).roles,
      'not live today — it has not started',
    ).not.toContain(SUPER_ADMIN)
    // Stated before the withdrawal, so the assertion after it is not vacuous: this grant
    // really was going to come into force.
    expect((await buildScopeContext(targetSession, nextWeek)).principal.roles).toContain(
      SUPER_ADMIN,
    )

    await users.setRoles(target.id, rolesFromToday([], 'أُلغي التفويض قبل أن يبدأ'), actor)

    expect(
      (await buildScopeContext(targetSession, nextWeek)).principal.roles,
      'withdrawn before it started, so it never starts',
    ).not.toContain(SUPER_ADMIN)
  })

  it('naming the same grant again makes it live: a withdrawal is not a tombstone', async () => {
    const { users } = servicesAt()

    await users.setRoles(
      target.id,
      rolesFromToday([superAdminRoleId], 'تفويض مؤقت أثناء إجازة المدير'),
      actor,
    )
    await users.setRoles(target.id, rolesFromToday([], 'الإسناد كان خطأً وسُحب فوراً'), actor)
    expect((await principalOfSession(targetSession)).roles).not.toContain(SUPER_ADMIN)

    // The same role over the same period, decided again — which is the ordinary shape of
    // «he does need it after all», not an exotic case.
    await users.setRoles(
      target.id,
      rolesFromToday([superAdminRoleId], 'أُعيد الإسناد بعد موافقة المدير'),
      actor,
    )

    const revived = await principalOfSession(targetSession)
    expect(revived.roles, 'the account holds what the set says it holds').toContain(SUPER_ADMIN)
    expect(revived.permissions).toContain(GRANT_ROLE_PERMISSION)
  })

  it("a client scope withdrawn the day it was granted leaves the rep's context", async () => {
    // PRD §8.5 in one line: whether a client rep can reach another client's data. The
    // rep is lent a second client for a shutdown and it is taken back the same day, which
    // under the defect meant he could read that client until midnight.
    const otherOrg = await seedOrgFixture({ n: 4 })
    const { users } = servicesAt()

    await users.setScopes(
      rep.userAccountId,
      clientScopesFromToday([rep.clientId, otherOrg.clientId], 'تغطية مؤقتة لعميل ثانٍ'),
      actor,
    )
    expect(await scopesOfSession(rep.sessionId)).toContainEqual({
      kind: 'client',
      ref: otherOrg.clientId,
    })

    await users.setScopes(
      rep.userAccountId,
      clientScopesFromToday([rep.clientId], 'انتهت التغطية المؤقتة'),
      actor,
    )

    const narrowed = await scopesOfSession(rep.sessionId)
    expect(narrowed, 'the scope the set stopped naming is gone today').not.toContainEqual({
      kind: 'client',
      ref: otherOrg.clientId,
    })
    // And the one the set still names survived. Without this the case would also pass
    // against a `setScopes` that empties the account on every call, which is the adjacent
    // measurement, not the rule.
    expect(narrowed, 'his own client is untouched').toContainEqual({
      kind: 'client',
      ref: rep.clientId,
    })
  })

  it('and naming that client again in a later set restores it', async () => {
    const otherOrg = await seedOrgFixture({ n: 4 })
    const { users } = servicesAt()

    await users.setScopes(
      rep.userAccountId,
      clientScopesFromToday([rep.clientId, otherOrg.clientId], 'تغطية مؤقتة لعميل ثانٍ'),
      actor,
    )
    await users.setScopes(
      rep.userAccountId,
      clientScopesFromToday([rep.clientId], 'انتهت التغطية المؤقتة'),
      actor,
    )
    await users.setScopes(
      rep.userAccountId,
      clientScopesFromToday([rep.clientId, otherOrg.clientId], 'مُددت التغطية بطلب العميل'),
      actor,
    )

    expect(
      await scopesOfSession(rep.sessionId),
      'the withdrawal was a stamp, not a headstone',
    ).toContainEqual({ kind: 'client', ref: otherOrg.clientId })
  })

  it('the directory says WHICH row was withdrawn: the dates alone cannot', async () => {
    // A-13 reads the whole dated history (see the note above) and draws each row live
    // or closed. A grant withdrawn on its first day keeps `valid_to` open — the CHECK
    // forbids a same-day close — so without `withdrawn_at` on the row the screen calls
    // it «مفتوح», and its next complete-set PUT names it again, which REVIVES it (the
    // case right above). The row has to carry the stamp.
    const { users } = servicesAt()

    await users.setRoles(
      target.id,
      rolesFromToday([superAdminRoleId], 'تفويض مؤقت أثناء إجازة المدير'),
      actor,
    )
    const withdrawn = await users.setRoles(
      target.id,
      rolesFromToday([], 'الإسناد كان خطأً وسُحب فوراً'),
      actor,
    )

    const row = withdrawn.roles.find((grant) => grant.role_id === superAdminRoleId)
    expect(row, 'the withdrawn grant is history, not a deleted row (INV-10)').toBeDefined()
    expect(row?.valid_to, 'a same-day withdrawal cannot close the date range').toBeNull()
    expect(row?.withdrawn_at, 'so the row must say it was withdrawn').toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
    )
    const live = withdrawn.roles.filter((grant) => grant.withdrawn_at === null)
    expect(live, 'and a live grant says it was not').toHaveLength(0)
  })

  it('a later set that still omits the withdrawn row leaves its stamp alone', async () => {
    // `closingDateFor` reads dates only, and a same-day withdrawal left `valid_to` open,
    // so every later PUT used to find the row «still live by its dates» and re-stamp
    // `withdrawn_at = now()` — dating the withdrawal to a moment at which nobody withdrew
    // anything. The audit answer to «when was this taken back» must not drift.
    const { users } = servicesAt()

    await users.setRoles(
      target.id,
      rolesFromToday([superAdminRoleId], 'تفويض مؤقت أثناء إجازة المدير'),
      actor,
    )
    await users.setRoles(target.id, rolesFromToday([], 'الإسناد كان خطأً وسُحب فوراً'), actor)
    const stampedAt = async () =>
      (
        await ownerPool().query<{ withdrawn_at: Date }>(
          'SELECT withdrawn_at FROM user_role WHERE user_account_id = $1 AND role_id = $2',
          [target.id, superAdminRoleId],
        )
      ).rows[0]?.withdrawn_at
    const first = await stampedAt()
    expect(first).toBeInstanceOf(Date)

    // Any unrelated later edit of the same account's set — here an empty one, the
    // smallest — still omits the withdrawn row.
    await new Promise((resolve) => setTimeout(resolve, 5))
    await users.setRoles(target.id, rolesFromToday([], 'مراجعة الأدوار دون تغيير'), actor)

    expect((await stampedAt())?.getTime(), 'the withdrawal keeps its original time').toBe(
      first?.getTime(),
    )
  })
})
