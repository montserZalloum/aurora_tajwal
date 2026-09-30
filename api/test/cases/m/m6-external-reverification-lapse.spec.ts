import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runExternalReverifyLapse, type Clock } from '../../../src/kernel/iam/phase1.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedExternalRepFixture } from '../../fixtures/p1/index.js'
import { seedCommercialOwner, seedExternalRepOf } from '../../fixtures/p6/index.js'
import { recipientsForRoleWithinScope } from '../../../src/surfaces/workflow/approval.service.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2 row `m6-external-reverification-lapse.spec.ts` (docs/phases/
 * phase-6-workflow-portals/gate.md:20):
 *
 *   > Invite → invited, token single-use, 7-day expiry; accept → active,
 *   > reverify_due_at = now + contract.reverification_days (90 default,
 *   > per-contract override respected); the daily job at due − 7 d writes
 *   > reverification_due to the sponsor; at due + 1 d the account is suspended,
 *   > sessions revoked, reverification_lapsed sent to sponsor and commercial owner;
 *   > re-verify restores active and advances the due date; the job is idempotent
 *   > across two runs.
 *
 * PD-450/PD-451 narrow this to phase 6's ADD-ONs only — invite/accept/lapse/
 * suspend/session-revoke/idempotence are ALL landed, green, phase-1 behaviour
 * (`gates/p1/external-lifecycle.spec.ts`, cited per case below rather than
 * re-asserted): PD-451 also withdraws the "7-day expiry" text (the landed TTL is
 * 72 h, tested here as a green anchor beside the new assertion it sits next to).
 * This file's own subject is: (1) the `invitation` notification to `sponsor_user_id`
 * — a column `inviteUserSchema` does not yet carry; (2) `reverification_due` /
 * `reverification_lapsed`, which no landed code writes (NotificationRouter is
 * `owedBy`); (3) `reverify()` restoring `status = 'active'` from `suspended` — read
 * (`external.service.ts` lines ~495–540): it advances `verified_at`/
 * `reverify_due_at` but never touches `user_account.status`.
 *
 * PINS:
 *   · PD-451: 72 h invitation TTL (`external.service.ts`'s `INVITATION_TTL_HOURS`).
 *   · 0604 `external_user_link.sponsor_user_id` — nullable, nothing writes it yet.
 *   · spec.md §2.9 pseudocode: `lapse` job's two thresholds; PD-450's T07 scope.
 *   · matrix.ts: `project_manager` is "the commercial owner" (holds
 *     `iam.external.reverify`, `iam.external.offboard`'s sibling reads).
 *
 * ## §2.5 A
 *
 * - **Red for the right reason.** Case 1/2 are DB observations (zero `notification`
 *   rows) — the routes/jobs themselves are registered and run to completion; case 3
 *   is a DB observation (`status` stays `suspended`). Never a fixture error.
 * - **Reaches the writer.** The `sponsor_user_id`/due-date/suspended-status
 *   PRECONDITIONS are set directly (fixture); the notification rows and the
 *   restored status are read only from what the invite call / job / reverify call
 *   itself produced.
 * - **Pins sourced.** See PINS.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

class FakeClock implements Clock {
  private at: Date
  constructor(at: string) {
    this.at = new Date(at)
  }
  now(): Date {
    return new Date(this.at.getTime())
  }
  advanceDays(days: number): void {
    this.at = new Date(this.at.getTime() + days * 86_400_000)
  }
}

describe('M6 (authored) — the external re-verification lapse, phase 6’s half only (PD-450/PD-451, spec §2.9)', () => {
  it('excludes a past-due rep from approval recipients before the daily suspension job runs', async () => {
    const org = await seedOrgFixture({ n: 1 })
    const due = await seedExternalRepFixture({ n: 71, clientId: org.clientId })
    const current = await seedExternalRepFixture({ n: 72, clientId: org.clientId })
    await ownerPool().query(
      `UPDATE external_user_link SET reverify_due_at = CASE user_account_id
         WHEN $1 THEN now() - interval '2 days' ELSE now() + interval '2 days' END
       WHERE user_account_id IN ($1, $2)`,
      [due.userAccountId, current.userAccountId],
    )
    const { rows: accounts } = await ownerPool().query<{ id: string; status: string }>(
      'SELECT id, status FROM user_account WHERE id IN ($1, $2)',
      [due.userAccountId, current.userAccountId],
    )
    expect(accounts).toHaveLength(2)
    expect(accounts.every((row) => row.status === 'active')).toBe(true)

    const recipients = await withTransaction((tx) => recipientsForRoleWithinScope(tx, due.roleId, {
      departmentId: null,
      siteId: org.openSiteId,
      clientId: org.clientId,
      legalEntityId: org.legalEntityId,
    }))
    expect(recipients).toContain(current.userAccountId)
    expect(recipients).not.toContain(due.userAccountId)

    const staff = await seedCommercialOwner(app, { clientId: org.clientId, login: 'reverify-staff-control' })
    const staffRecipients = await withTransaction((tx) => recipientsForRoleWithinScope(tx, staff.roleId, {
      departmentId: null,
      siteId: org.openSiteId,
      clientId: org.clientId,
      legalEntityId: org.legalEntityId,
    }))
    expect(staffRecipients).toContain(staff.userAccountId)
  })
  it('case 1 — invite writes notification(kind=invitation) to sponsor_user_id; the field is a phase-6 addition to inviteUserSchema (RED); the 72h TTL already holds (green anchor, PD-451)', async () => {
    const org = await seedOrgFixture({ n: 171 })
    const sponsor = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm6-1-sponsor' })
    const { agent: admin } = await app.asStaff()

    const before = Date.now()
    const res = await admin
      .post('/api/users/invite')
      .set('Idempotency-Key', 'm6-1-invite')
      .send({
        realm: 'external',
        client_id: org.clientId,
        login: 'm6-1-invitee',
        display_name: 'مدعو جديد',
        contact_email: 'invitee@client.example',
        roles: [],
        scopes: [],
        // Not in inviteUserSchema today (z.object, not strict) — silently stripped.
        sponsor_user_id: sponsor.userAccountId,
      })
    expect(res.status, res.text).toBe(201)
    const body = res.body as { user: { id: string }; expiresAt: string }

    // Green anchor (PD-451): the 72-hour TTL already ships.
    const deltaMinutes = (new Date(body.expiresAt).getTime() - before) / 60_000
    expect(Math.abs(deltaMinutes - 72 * 60), 'invitation_expires_at ≈ now + 72h, ±1 min').toBeLessThan(1)

    // RED: sponsor_user_id is not on the contract, so nothing wrote the column.
    const { rows } = await ownerPool().query<{ sponsor_user_id: string | null }>(
      'SELECT sponsor_user_id FROM external_user_link WHERE user_account_id = $1',
      [body.user.id],
    )
    expect(
      rows[0]?.sponsor_user_id,
      'inviteUserSchema carries no sponsor_user_id field today — phase-6 contract addition',
    ).toBe(sponsor.userAccountId)

    // RED: the invitation notification.
    const { rows: notif } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'invitation' AND recipient_user_id = $1`,
      [sponsor.userAccountId],
    )
    expect(notif, 'NotificationRouter is owedBy — no invitation notification exists yet').toHaveLength(1)
  })

  it('case 2 — due−7d writes reverification_due to the sponsor (deduped on a same-day rerun); due+1d suspends (phase 1, cite gates/p1/external-lifecycle.spec.ts:532) AND writes reverification_lapsed to the sponsor and every project_manager scoped to the client (RED)', async () => {
    const org = await seedOrgFixture({ n: 172 })
    const sponsor = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm6-2-sponsor' })
    const owner2 = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm6-2-owner2' })
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 172 })

    const dueAt = '2026-09-01T09:00:00+03:00'
    await ownerPool().query(
      `UPDATE external_user_link SET sponsor_user_id = $2, reverify_due_at = $3::timestamptz
        WHERE user_account_id = $1`,
      [rep.userAccountId, sponsor.userAccountId, dueAt],
    )

    const dueMinus7 = new FakeClock(dueAt)
    dueMinus7.advanceDays(-7)
    await runExternalReverifyLapse({ clock: dueMinus7 })
    await runExternalReverifyLapse({ clock: dueMinus7 }) // same-day rerun

    const { rows: due } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'reverification_due' AND recipient_user_id = $1`,
      [sponsor.userAccountId],
    )
    expect(due, 'due−7d, deduped across two same-day runs — 0 today, no writer yet').toHaveLength(1)

    const duePlus1 = new FakeClock(dueAt)
    duePlus1.advanceDays(1)
    await runExternalReverifyLapse({ clock: duePlus1 })
    await runExternalReverifyLapse({ clock: duePlus1 }) // same-day rerun — idempotent (phase 1, cite)

    const { rows: account } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM user_account WHERE id = $1',
      [rep.userAccountId],
    )
    // Green anchor: the suspend half is phase 1's, already landed.
    expect(account[0]?.status, 'gates/p1/external-lifecycle.spec.ts:532').toBe('suspended')

    const { rows: lapsed } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'reverification_lapsed'`,
    )
    const recipients = new Set(lapsed.map((r) => r.recipient_user_id))
    expect(recipients, 'the sponsor and every project_manager scoped to the client — 0 today').toEqual(
      new Set([sponsor.userAccountId, owner2.userAccountId]),
    )
  })

  it('case 3 — re-verify after a lapse restores status=active (RED — reverify() only advances the clock columns, never user_account.status)', async () => {
    const org = await seedOrgFixture({ n: 173 })
    const sponsor = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm6-3-sponsor' })
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 173 })

    // Precondition: an already-suspended account (the lapse's own outcome — not this case's subject).
    await ownerPool().query("UPDATE user_account SET status = 'suspended' WHERE id = $1", [
      rep.userAccountId,
    ])

    const res = await sponsor.agent
      .post(`/api/users/${rep.userAccountId}/reverify`)
      .send({ sponsor_contact: null })
    expect(res.status, res.text).toBe(201)

    const { rows } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM user_account WHERE id = $1',
      [rep.userAccountId],
    )
    expect(
      rows[0]?.status,
      'external.service.ts reverify(): the SQL UPDATE touches external_user_link only, never user_account.status',
    ).toBe('active')
  })
})
