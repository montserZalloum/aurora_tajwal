import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedStationActor, type StationActorFixture } from '../../fixtures/p6/actors.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * Gap #004 — A-13 must be able to invite an `employee_self_service` login and bind it to
 * exactly one person (spec §2.10, §3.2.9; FR-EMP-12). The role option was already in
 * A-13's picker, but the invitation carried no `person_id` at all, and the ESS read at
 * S-1 is scoped ONLY by `user_account.person_id` (`employeePersonOf`, portal-scope.ts) —
 * so the option created a login with nothing to show.
 *
 * The law this file pins, in one sentence: **an ESS account belongs to exactly one
 * person; that person must be in the caller's legal entity, and may have only one live
 * ESS login.** The duplicate rule is an invariant of the ESS lifecycle and cannot be an
 * index — it is scoped by the role, which lives in `user_role`, not in a column on
 * `user_account` — so the service checks it inside the caller's transaction.
 */

const ESS_ROLE = 'employee_self_service'
const PASSWORD = 'ess-password-2026'

type InviteBody = {
  user: {
    id: string
    login: string
    person_id: string | null
    person_name_ar?: string | null
    person_master_job_number?: string | null
  }
  token: string
  expiresAt: string
}

async function defaultEntityId(): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('no default legal_entity — has migration 0003 run?')
  return id
}

describe('A-13 · employee_self_service invitations are person-bound', () => {
  let app: TestApp
  let hr: StationActorFixture
  let essRoleId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Bootstrap the ESS role, its permissions and its `role_permission` rows by seeding a
    // throwaway account that holds EXACTLY the matrix's ESS grants. The role row is what
    // `invite()` resolves by CODE to know an invitation is an ESS one.
    await seedUser({
      login: 'ess-role-bootstrap',
      realm: 'staff',
      roles: [{ code: ESS_ROLE, permissions: allowedPermissions(ESS_ROLE) }],
      scopes: [],
    })
    const { rows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM role WHERE code = $1',
      [ESS_ROLE],
    )
    const roleId = rows[0]?.id
    if (!roleId) throw new Error('the ESS role was not seeded')
    essRoleId = roleId

    // The caller: HR, which holds `iam.users.invite` in the matrix.
    hr = await seedStationActor(app, { roleCode: 'hr', scopes: [], login: 'hr-g004' })
  })

  function inviteBody(login: string, personId: string | null): Record<string, unknown> {
    return {
      realm: 'staff',
      client_id: null,
      login,
      display_name: `موظف ${login}`,
      contact_email: `${login}@tajwal.example`,
      person_id: personId,
      roles: [essRoleId],
      scopes: [],
    }
  }

  it('refuses an ESS invitation with no person (422, in Arabic)', async () => {
    const response = await hr.agent.post('/api/users/invite').send(inviteBody('ess-no-person', null))

    expect(response.status).toBe(422)
    expect(String(response.body.message_ar)).toContain('الخدمة الذاتية')
    // Nothing was created: a half-invitation is not a smaller problem.
    const { rows } = await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM user_account WHERE login = 'ess-no-person'",
    )
    expect(Number(rows[0]?.count ?? '0')).toBe(0)
  })

  it('creates the account with the person link when the person is given', async () => {
    const person = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })

    const response = await hr.agent
      .post('/api/users/invite')
      .send(inviteBody('ess-linked', person.id))

    expect(response.status).toBe(201)
    const issued = response.body as InviteBody
    expect(issued.user.person_id).toBe(person.id)
    // The A-13 row shows a person by name and job number, not a ULID.
    expect(issued.user.person_name_ar).toBe('إبراهيم السعودي')
    expect(issued.user.person_master_job_number).toBe('80228')

    const { rows } = await ownerPool().query<{ person_id: string | null; legal_entity_id: string }>(
      'SELECT person_id, legal_entity_id FROM user_account WHERE id = $1',
      [issued.user.id],
    )
    expect(rows[0]?.person_id).toBe(person.id)
    // The account takes the PERSON's legal entity: S-1's attendance read filters on it,
    // so a login on another entity would open to an empty portal.
    expect(rows[0]?.legal_entity_id).toBe(await defaultEntityId())
  })

  it('refuses a second live ESS account for the same person (409, naming the login)', async () => {
    const person = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })
    const first = await hr.agent.post('/api/users/invite').send(inviteBody('ess-first', person.id))
    expect(first.status).toBe(201)

    const second = await hr.agent.post('/api/users/invite').send(inviteBody('ess-second', person.id))
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('EssPersonAlreadyLinked')
    expect(String(second.body.message_ar)).toContain('حساب خدمة ذاتية')
    // The message names the account already there, so the admin opens IT.
    expect(String(second.body.message_ar)).toContain('ess-first')
  })

  it('PD-192: invite and link-person answer the SAME 422 for an unknown person and a foreign one', async () => {
    // A valid, same-entity person so there is an ESS account to relink.
    const valid = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })
    const account = await hr.agent.post('/api/users/invite').send(inviteBody('ess-pd192', valid.id))
    expect(account.status).toBe(201)
    const accountId = (account.body as InviteBody).user.id

    const foreign = await seedPersonFixture({ n: 2, nameAr: 'عامل خارج الكيان', masterJobNumber: '90002' })
    const second = await seedSecondLegalEntity()
    const ghost = '01PERSONDOESNOTEXIST000000'
    try {
      await ownerPool().query('UPDATE person SET legal_entity_id = $2 WHERE id = $1', [foreign.id, second.id])

      const inviteMissing = await hr.agent.post('/api/users/invite').send(inviteBody('ess-ghost', ghost))
      const inviteOutside = await hr.agent
        .post('/api/users/invite')
        .send(inviteBody('ess-foreign', foreign.id))
      const linkMissing = await hr.agent
        .post(`/api/users/${accountId}/link-person`)
        .send({ person_id: ghost, reason: 'محاولة ربط موظف غير موجود' })
      const linkOutside = await hr.agent
        .post(`/api/users/${accountId}/link-person`)
        .send({ person_id: foreign.id, reason: 'محاولة ربط موظف كيان آخر' })

      // PD-192: a body reference that does not resolve FOR THIS CALLER is one 422
      // `ValidationFailed`, the same whether the id is unknown or belongs to an entity
      // the caller cannot see. Distinguishing them would leak that the id exists.
      const refusal = (body: Record<string, unknown>) => ({
        code: body.code,
        message_ar: body.message_ar,
        details: body.details,
      })
      for (const [missing, outside] of [
        [inviteMissing, inviteOutside],
        [linkMissing, linkOutside],
      ] as const) {
        expect(missing.status).toBe(422)
        expect(outside.status).toBe(422)
        expect(refusal(outside.body)).toEqual(refusal(missing.body))
      }
      // …and the same refusal across BOTH endpoints.
      expect(refusal(linkMissing.body)).toEqual(refusal(inviteMissing.body))
      expect(inviteMissing.body.code).toBe('ValidationFailed')
      expect(inviteMissing.body.message_ar).toBe('الموظف غير موجود ضمن الكيان')

      // Neither refusal wrote an account.
      const { rows } = await ownerPool().query<{ count: string }>(
        "SELECT count(*)::text AS count FROM user_account WHERE login IN ('ess-ghost','ess-foreign')",
      )
      expect(Number(rows[0]?.count ?? '0')).toBe(0)
    } finally {
      // Tear the foreign person down before the second entity — `legal_entity` is
      // PRESERVED across tests, so cleanup's own `DELETE FROM legal_entity` would hit
      // `person_legal_entity_id_fkey` otherwise.
      await ownerPool().query('DELETE FROM person_identifier WHERE person_id = $1', [foreign.id])
      await ownerPool().query('DELETE FROM person WHERE id = $1', [foreign.id])
      await second.cleanup()
    }
  })

  it('S-1: the invited login sees only its own person', async () => {
    const mine = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })
    const other = await seedPersonFixture({ n: 2, nameAr: 'شخص آخر', masterJobNumber: '90002' })

    const invite = await hr.agent
      .post('/api/users/invite')
      .send(inviteBody('ess-s1', mine.id))
    expect(invite.status).toBe(201)
    const issued = invite.body as InviteBody

    // Accept the invitation (PUBLIC — the token is the whole authentication), then log in
    // the ordinary way. This is the path a real employee takes.
    const accepted = await app.anonymous().post(`/api/users/${issued.user.id}/accept-invitation`).send({
      token: issued.token,
      password: PASSWORD,
    })
    expect(accepted.status).toBe(201)

    const agent = app.anonymous()
    const login = await agent.post('/api/auth/login').send({
      realm: 'staff',
      login: 'ess-s1',
      password: PASSWORD,
    })
    expect(login.status).toBe(201)

    const me = await agent.get('/api/portal/me')
    expect(me.status).toBe(200)
    expect(me.body.person_id).toBe(mine.id)
    expect(me.body.display_name).toBe('إبراهيم السعودي')
    // And never the other person's.
    expect(me.body.person_id).not.toBe(other.id)
    expect(me.body.display_name).not.toBe('شخص آخر')
  })

  it('relinks an existing ESS account to another person, with a reason and an audit event', async () => {
    const from = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })
    const to = await seedPersonFixture({ n: 2, nameAr: 'محمود القاضي', masterJobNumber: '90002' })

    const invite = await hr.agent.post('/api/users/invite').send(inviteBody('ess-relink', from.id))
    expect(invite.status).toBe(201)
    const accountId = (invite.body as InviteBody).user.id

    const reason = 'نُقل الموظف إلى قسم آخر وبُدّل حساب الخدمة الذاتية'
    const relink = await hr.agent.post(`/api/users/${accountId}/link-person`).send({
      person_id: to.id,
      reason,
    })
    expect(relink.status).toBe(200)
    expect(relink.body.person_id).toBe(to.id)
    expect(relink.body.person_name_ar).toBe('محمود القاضي')

    const { rows } = await ownerPool().query<{
      reason: string | null
      before: Record<string, unknown> | null
      after: Record<string, unknown> | null
    }>(
      `SELECT reason, before, after FROM audit_event
        WHERE entity_id = $1 AND action = 'update'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [accountId],
    )
    expect(rows[0]?.reason).toBe(reason)
    expect((rows[0]?.before as { person_id?: string } | null)?.person_id).toBe(from.id)
    expect((rows[0]?.after as { person_id?: string } | null)?.person_id).toBe(to.id)
  })

  it('requires a reason to relink, and refuses a non-ESS account', async () => {
    const from = await seedPersonFixture({ n: 1, nameAr: 'إبراهيم السعودي', masterJobNumber: '80228' })
    const target = await seedPersonFixture({ n: 2, nameAr: 'محمود القاضي', masterJobNumber: '90002' })
    const invite = await hr.agent.post('/api/users/invite').send(inviteBody('ess-reason', from.id))
    const accountId = (invite.body as InviteBody).user.id

    const noReason = await hr.agent
      .post(`/api/users/${accountId}/link-person`)
      .send({ person_id: target.id, reason: '' })
    expect(noReason.status).toBe(422)
    // `reasonText` (min 3) refuses it at the edge; the service's own `requireReason` is
    // the backstop for an internal caller. Either code is the same refusal: nothing ran.
    expect(['ReasonRequired', 'ValidationFailed']).toContain(noReason.body.code)

    // HR's own account holds no ESS role: a person link there would be a binding nothing
    // scopes to.
    const notEss = await hr.agent
      .post(`/api/users/${hr.userAccountId}/link-person`)
      .send({ person_id: target.id, reason: 'محاولة ربط حساب غير خدمة ذاتية' })
    expect(notEss.status).toBe(422)
    expect(String(notEss.body.message_ar)).toContain('الخدمة الذاتية')
  })
})
