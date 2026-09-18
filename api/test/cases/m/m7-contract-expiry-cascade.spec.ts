import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runContractExpiryCascade } from '../../../src/kernel/iam/phase1.js'
import { today } from '../../../src/platform/time.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  seedCommercialOwner,
  seedDelegationFixture,
  seedExternalAdminFixture,
  seedExternalRepOf,
} from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2 row `m7-contract-expiry-cascade.spec.ts` (docs/phases/
 * phase-6-workflow-portals/gate.md:21):
 *
 *   > `commercial_contract.valid_to < today` → every external account scoped inside
 *   > that client with no other live contract → `suspended` + notification to the
 *   > commercial owner; an account whose client has a second live contract is
 *   > untouched; offboarding by the client side (`side = client`) and by Tajwal
 *   > both deactivate, revoke sessions, end delegations and close scopes.
 *
 * PD-450: the suspend half of the cascade (`ExternalUserService.
 * cascadeContractExpiry`, `runContractExpiryCascade`) and the "second live
 * contract keeps its reps" rule are landed phase 1
 * (`gates/p1/external-lifecycle.spec.ts:616-701`) — cited, not re-asserted. This
 * file's own subject is what phase 6 ADDS: the notification to the commercial
 * owner (no `NOTIFICATION_KINDS` value is allocated for a contract-expiry event —
 * reported below, not guessed), and offboard's three NEW facts — `offboarded_side`,
 * ending every live delegation the account touches, and closing every
 * `data_scope` row — none of which `external.service.ts`'s landed `offboard()`
 * does today (read in full: it sets `offboarded_at`/`offboarded_reason`/
 * `offboarded_by`, deactivates, revokes sessions — and stops there).
 *
 * PINS:
 *   · spec.md §2.9 pseudocode, `offboard` line: "ends delegations and closes scopes
 *     (valid_to = today)".
 *   · `0005_iam.sql:146` — `data_scope.valid_to DATE`, half-open, the same dating
 *     column every other scoped table in this schema uses (CONVENTIONS §3).
 *   · `0105_iam_completion.sql:105` — `delegation.revoked_at`/`revoked_by`/
 *     `revoked_reason`.
 *   · matrix.ts: `project_manager` holds `iam.external.offboard`
 *     (staff-realm) — the ONLY route to the SERVICE's own logic today, since
 *     `portals.external_admin.offboard` is not OR'd on the controller (M5 case 5).
 *
 * ## §2.5 A
 *
 * - **Red for the right reason.** Case 1's notification and case 2b's three facts
 *   are DB observations after a call that SUCCEEDS (the job runs to completion;
 *   the `side:'tajwal'` offboard reaches 200) — never a 404/owedBy. Case 2a is a
 *   403 at the permission guard (checked against `users-admin.controller.ts`, same
 *   gap M5 case 5 pins).
 * - **Reaches the writer.** The delegations/scopes asserted in case 2b are seeded
 *   as PRECONDITIONS (live, unrevoked, open-ended) before the offboard call; only
 *   the call's own effect on them is read back.
 * - **Pins sourced.** See PINS.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('M7 (authored) — contract expiry cascade and offboard’s phase-6 additions (PD-450, spec §2.9)', () => {
  it('case 1 — the daily cascade notifies the commercial owner (RED — no NOTIFICATION_KINDS value is even allocated for this event; the suspend half is phase 1, cite gates/p1/external-lifecycle.spec.ts:625)', async () => {
    const org = await seedOrgFixture({ n: 181, validTo: '2026-02-01' })
    const owner = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm7-1-owner' })
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 181 })

    const run = await runContractExpiryCascade({ clock: { now: () => new Date() } })
    const cascade = run.cascades.find((c) => c.clientId === org.clientId)
    expect(
      cascade?.suspended,
      'phase 1, cite gates/p1/external-lifecycle.spec.ts:625 — the suspend itself is landed',
    ).toContain(rep.userAccountId)

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE recipient_user_id = $1`,
      [owner.userAccountId],
    )
    expect(
      Number(rows[0]?.n ?? '0'),
      'a notification to the commercial owner naming the client and the count — 0 today, no writer and no NOTIFICATION_KINDS value',
    ).toBeGreaterThan(0)
  })

  it('case 2a — POST /users/{id}/offboard {side: "client"} by the client’s own admin (RED — iam.external.offboard is staff-realm-only at the controller, same gap M5 case 5 pins)', async () => {
    const org = await seedOrgFixture({ n: 182 })
    const admin = await seedExternalAdminFixture(app, { clientId: org.clientId, n: 182 })
    const rep = await seedExternalRepOf(app, { clientId: org.clientId, n: 182 })

    const res = await admin.agent
      .post(`/api/users/${rep.userAccountId}/offboard`)
      .send({ reason: 'انتهت علاقته بالعميل', side: 'client' })
    expect(res.status, res.text).toBe(201)
  })

  it('case 2b — POST /users/{id}/offboard {side: "tajwal"} by the project manager: offboarded_side stored, every live delegation FROM/TO the account revoked, every data_scope closed (valid_to = today) (RED — offboardUserSchema has no side field; offboard() never touches delegation or data_scope)', async () => {
    const org = await seedOrgFixture({ n: 183 })
    const owner = await seedCommercialOwner(app, { clientId: org.clientId, login: 'm7-2b-owner' })
    const rep = await seedExternalRepOf(app, {
      clientId: org.clientId,
      n: 183,
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const colleague = await seedExternalRepOf(app, { clientId: org.clientId, n: 184 })

    const dlgFrom = await seedDelegationFixture({
      n: 1,
      from: rep.userAccountId,
      to: colleague.userAccountId,
      scopeRef: org.openDepartmentId,
      fromDate: '2026-05-01',
      toDate: '2026-12-31',
    })
    const dlgTo = await seedDelegationFixture({
      n: 2,
      from: colleague.userAccountId,
      to: rep.userAccountId,
      scopeRef: org.openDepartmentId,
      fromDate: '2026-05-01',
      toDate: '2026-12-31',
    })

    const res = await owner.agent
      .post(`/api/users/${rep.userAccountId}/offboard`)
      .send({ reason: 'إنهاء من طرف تجوال', side: 'tajwal' })
    expect(res.status, res.text).toBe(201)

    const { rows: link } = await ownerPool().query<{ offboarded_side: string | null }>(
      'SELECT offboarded_side FROM external_user_link WHERE user_account_id = $1',
      [rep.userAccountId],
    )
    expect(link[0]?.offboarded_side, 'offboardUserSchema carries no side field today').toBe('tajwal')

    const { rows: delegations } = await ownerPool().query<{
      id: string
      revoked_at: string | null
      revoked_reason: string | null
    }>('SELECT id, revoked_at, revoked_reason FROM delegation WHERE id = ANY($1::text[])', [
      [dlgFrom.id, dlgTo.id],
    ])
    for (const delegation of delegations) {
      expect(delegation.revoked_at, `delegation ${delegation.id} must end on offboard (spec §2.9)`).not.toBeNull()
      expect(delegation.revoked_reason).not.toBeNull()
    }

    const { rows: scopes } = await ownerPool().query<{ valid_to: string | null }>(
      'SELECT valid_to::text AS valid_to FROM data_scope WHERE user_account_id = $1',
      [rep.userAccountId],
    )
    expect(scopes.length, 'the rep was seeded with at least one data_scope row').toBeGreaterThan(0)
    for (const scope of scopes) {
      expect(scope.valid_to, 'every data_scope closes valid_to = today (0005_iam.sql)').toBe(today())
    }
  })
})
