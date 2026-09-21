import { DOMAIN_ERROR_CODES, type ErrorEnvelope, type OnboardingDraft } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createOnboardingService,
  createStubOcrAssist,
  type ObjectStore,
} from '../../../src/kernel/identity/onboarding/index.js'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedStationActor, type StationActorFixture } from '../../fixtures/p6/actors.js'
import { readNotifications } from '../../fixtures/p6/notifications.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E-7 · submitting a draft notifies HR — the notification centre's onboarding
 * subscription, end to end.
 *
 * `POST /onboarding/{id}/submit` is the handover's turning point: the site
 * engineer stops holding a tablet next to a man and the draft enters HR's queue.
 * Until now nothing told HR it had arrived. This spec pins the subscription that
 * does, and the three boundaries around it:
 *
 *   · HR — and only HR — gets it. The recipient resolver climbs site → client →
 *     legal_entity (`notifications/router.ts`), so an `hr` account scoped at the
 *     entity, the client or the site is reached, while a `site_supervisor` or
 *     `payroll_accountant` account on the same site is not.
 *   · The dedupe key carries `submitted_at`. A draft HR rejected and the engineer
 *     RE-submits must notify HR AGAIN; the same submission must not notify twice.
 *   · HR alone may approve or reject it over HTTP (`identity.onboarding.approve`
 *     / `reject` in `authz/matrix.ts` are `hr`: A, every other role D), and once
 *     approved or rejected the draft leaves `GET /onboarding?status=submitted`.
 *
 * The consumer is registered by `WorkflowModule.onModuleInit`, which is why this
 * file stands the real app up (`createTestApp`) even for the service-level cases:
 * `onboardingSubmittedHooks` is process-level, and a spec that called the service
 * without a bootstrapped `AppModule` would run with none of its consumers.
 */

const ACTOR = 'e7-submit-notifies-engineer'
const PERSON_NAME = 'أنس محمود الطراونة'
const REJECTION_REASON = 'صورة الهوية غير واضحة، أعد التصوير بإضاءة أفضل'

/** The ObjectStore port is not on this path (`create`/`submit` write no document);
 *  a call here would be the test's own defect, so it says so rather than stubbing. */
const unusedObjectStore: ObjectStore = {
  async put() {
    throw new Error('onboarding-submit-notifies: the ObjectStore is not exercised by this spec')
  },
  async get() {
    throw new Error('onboarding-submit-notifies: the ObjectStore is not exercised by this spec')
  },
}

function onboarding() {
  return createOnboardingService({ objects: unusedObjectStore, ocr: createStubOcrAssist() })
}

function newDraftInput(org: OrgFixture) {
  return {
    site_id: org.siteId,
    name_ar: PERSON_NAME,
    name_en: null,
    national_id: null,
    passport_no: null,
    nationality_id: null,
    birth_date: null,
    hire_date: '2026-05-10',
    phone: null,
  }
}

async function siteNameAr(siteId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ name_ar: string }>(
    'SELECT name_ar FROM site WHERE id = $1',
    [siteId],
  )
  return rows[0]?.name_ar ?? ''
}

function envelopeOf(response: { body: unknown; text: string }): ErrorEnvelope {
  return response.body as ErrorEnvelope
}

describe('E-7 · submitting a draft notifies HR (spec §2.4/§2.11)', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    // The app is what registers `workflow_notifications_onboarding`
    // (`WorkflowModule.onModuleInit` → `registerNotificationSubscriptions`).
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Seeded per TEST — `setup.ts` truncates in a `beforeEach`.
    org = await seedOrgFixture({ n: 1 })
  })

  async function seedHr(scope: { kind: string; ref: string }): Promise<StationActorFixture> {
    return seedStationActor(app, { roleCode: 'hr', scopes: [scope] })
  }

  it('a. an hr account scoped to the legal entity receives exactly one assignment notification, addressed to the draft', async () => {
    const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
    const draft = await onboarding().create(newDraftInput(org), ACTOR)
    await onboarding().submit(draft.id, ACTOR)

    const rows = await readNotifications(hr.userAccountId)
    expect(rows, 'HR must be told a draft is waiting').toHaveLength(1)

    const row = rows[0]!
    expect(row.kind, 'a submission is an assignment into the review queue').toBe('assignment')
    expect(row.severity).toBe('info')
    expect(row.entity_type).toBe('onboarding_draft')
    expect(row.entity_id).toBe(draft.id)
    expect(row.link, 'the app opens the draft from this link').toBe(
      `/employee/field-onboarding?draft=${draft.id}`,
    )
    // The body has to name BOTH the man and the place, or HR has to open the
    // draft to know who or where.
    expect(row.body_ar).toContain(PERSON_NAME)
    expect(row.body_ar).toContain(await siteNameAr(org.siteId))
  })

  it('b. a site_supervisor and a payroll_accountant on the same site receive none', async () => {
    // The hr account is seeded too, so "none" is a real exclusion rather than a
    // vacuous "nothing was produced at all".
    const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
    const supervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'site', ref: org.siteId }],
    })
    const accountant = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'site', ref: org.siteId }],
    })

    const draft = await onboarding().create(newDraftInput(org), ACTOR)
    await onboarding().submit(draft.id, ACTOR)

    expect(await readNotifications(hr.userAccountId), 'the alert was produced').toHaveLength(1)
    expect(
      await readNotifications(supervisor.userAccountId),
      'site_supervisor is not the review role — no notification',
    ).toHaveLength(0)
    expect(
      await readNotifications(accountant.userAccountId),
      'payroll_accountant is not the review role — no notification',
    ).toHaveLength(0)
  })

  it('c. reject then resubmit notifies HR a SECOND time (the key carries submitted_at)', async () => {
    const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
    const service = onboarding()
    const draft = await service.create(newDraftInput(org), ACTOR)

    await service.submit(draft.id, ACTOR)
    await service.reject(draft.id, { reason: REJECTION_REASON }, hr.userAccountId)
    await service.submit(draft.id, ACTOR)

    const rows = await readNotifications(hr.userAccountId)
    expect(rows, 'each submission is its own assignment — the resubmission must notify again').toHaveLength(2)
    const keys = rows.map((r) => r.dedupe_key)
    expect(new Set(keys).size, 'the two rows carry different dedupe keys').toBe(2)
    for (const key of keys) {
      expect(key, 'the key names the draft and the submission instant').toContain(
        `assignment:onboarding_draft:${draft.id}:`,
      )
    }
  })

  describe('d. approve / reject over HTTP is hr-only', () => {
    it('site_supervisor is refused 403 PermissionDenied on both; hr succeeds on both', async () => {
      const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
      const supervisor = await seedStationActor(app, {
        roleCode: 'site_supervisor',
        scopes: [{ kind: 'site', ref: org.siteId }],
      })

      const service = onboarding()
      const toApprove = await service.create(newDraftInput(org), ACTOR)
      const toReject = await service.create(newDraftInput(org), ACTOR)
      await service.submit(toApprove.id, ACTOR)
      await service.submit(toReject.id, ACTOR)

      const refusedApprove = await supervisor.agent.post(`/api/onboarding/${toApprove.id}/approve`)
      expect(refusedApprove.status, refusedApprove.text).toBe(403)
      expect(envelopeOf(refusedApprove).code).toBe(DOMAIN_ERROR_CODES.PermissionDenied)

      const refusedReject = await supervisor.agent
        .post(`/api/onboarding/${toReject.id}/reject`)
        .send({ reason: REJECTION_REASON })
      expect(refusedReject.status, refusedReject.text).toBe(403)
      expect(envelopeOf(refusedReject).code).toBe(DOMAIN_ERROR_CODES.PermissionDenied)

      const approved = await hr.agent.post(`/api/onboarding/${toApprove.id}/approve`)
      expect(approved.status, approved.text).toBeGreaterThanOrEqual(200)
      expect(approved.status, approved.text).toBeLessThan(300)

      const rejected = await hr.agent
        .post(`/api/onboarding/${toReject.id}/reject`)
        .send({ reason: REJECTION_REASON })
      expect(rejected.status, rejected.text).toBeGreaterThanOrEqual(200)
      expect(rejected.status, rejected.text).toBeLessThan(300)

      const { rows } = await ownerPool().query<{ id: string; status: string }>(
        'SELECT id, status FROM onboarding_draft WHERE id = ANY($1::text[]) ORDER BY id',
        [[toApprove.id, toReject.id]],
      )
      const statusById = new Map(rows.map((r) => [r.id, r.status]))
      expect(statusById.get(toApprove.id)).toBe('approved')
      expect(statusById.get(toReject.id)).toBe('rejected')
    })
  })

  describe('e. GET /onboarding?status=submitted lists a submitted draft and drops it once decided', () => {
    async function submittedIds(agent: import('supertest').Agent): Promise<string[]> {
      const response = await agent.get('/api/onboarding?status=submitted')
      expect(response.status, response.text).toBe(200)
      return (response.body.rows as OnboardingDraft[]).map((r) => r.id)
    }

    it('after approve the draft is no longer listed as submitted', async () => {
      const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
      const service = onboarding()
      const draft = await service.create(newDraftInput(org), ACTOR)
      await service.submit(draft.id, ACTOR)

      expect(await submittedIds(hr.agent), 'the submitted draft is in the queue').toContain(draft.id)

      const approved = await hr.agent.post(`/api/onboarding/${draft.id}/approve`)
      expect(approved.status, approved.text).toBeGreaterThanOrEqual(200)
      expect(approved.status, approved.text).toBeLessThan(300)

      expect(await submittedIds(hr.agent), 'approved drafts leave the submitted queue').not.toContain(
        draft.id,
      )
    })

    it('after reject the draft is no longer listed as submitted', async () => {
      const hr = await seedHr({ kind: 'legal_entity', ref: org.legalEntityId })
      const service = onboarding()
      const draft = await service.create(newDraftInput(org), ACTOR)
      await service.submit(draft.id, ACTOR)

      const rejected = await hr.agent
        .post(`/api/onboarding/${draft.id}/reject`)
        .send({ reason: REJECTION_REASON })
      expect(rejected.status, rejected.text).toBeGreaterThanOrEqual(200)
      expect(rejected.status, rejected.text).toBeLessThan(300)

      expect(await submittedIds(hr.agent), 'rejected drafts leave the submitted queue').not.toContain(
        draft.id,
      )
    })
  })
})
