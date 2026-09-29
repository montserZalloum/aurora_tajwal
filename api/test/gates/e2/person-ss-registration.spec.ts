import { updateOnboardingSchema } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { ulid } from 'ulid'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createOnboardingService,
  createStubOcrAssist,
  type ObjectStore,
} from '../../../src/kernel/identity/onboarding/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * E2E-007 and QA-157: the two person fields SS payroll keys on, written through the
 * same `PUT /persons/{id}` E-2 saves with.
 *
 *   **`ss_registered_wage`** is the pot (BR-9d). A covered person with a NULL pot halts
 *   every payroll run (`ss_pot_missing`, 0516), and with no completed payment run the
 *   month cannot close. E-2 showed the pot read-only, so a person onboarded through the
 *   UI could never be paid.
 *
 *   **`ss_enrolled_from`** is the enrolment date the EOS split keys on (0513, PD-372).
 *   No contract field carried it, so only the walk seed ever wrote one.
 *
 * And the three guards that came with making them writable: a partial PUT writes only
 * what it names (Zod 4's `.partial()` kept the defaults and wiped the rest), a change to
 * a pay-affecting field carries a reason (QA-165, BR-16), and a field the caller sees
 * masked is not one the caller may write (PD-26).
 */

const REASON = 'كشف الضمان الاجتماعي لشهر تموز'

type SsColumns = { ss_enrolled: boolean; ss_registered_wage: string | null; ss_enrolled_from: string | null }

async function ssColumns(personId: string): Promise<SsColumns | undefined> {
  const { rows } = await ownerPool().query<SsColumns>(
    `SELECT ss_enrolled, ss_registered_wage::text AS ss_registered_wage,
            ss_enrolled_from::text AS ss_enrolled_from
       FROM person WHERE id = $1`,
    [personId],
  )
  return rows[0]
}

describe('E-2 · the SS registration on a person’s file (E2E-007, QA-157)', () => {
  let app: TestApp
  let personId: string
  let hr: Agent

  beforeEach(async () => {
    personId = (await seedPersonFixture({ n: 1 })).id
    app = await createTestApp()
    hr = (await app.asStaffWith(['identity.person.read', 'identity.person.update', 'identity.person.create'])).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('records the registered wage and the enrolment date, and reads them back', async () => {
    const put = await hr
      .put(`/api/persons/${personId}`)
      .send({ ss_enrolled: true, ss_registered_wage: '763.0000', ss_enrolled_from: '2026-05-01', reason: REASON })
    expect(put.status, put.text).toBe(200)
    expect(put.body.ss_registered_wage).toBe('763.0000')
    expect(put.body.ss_enrolled_from).toBe('2026-05-01')

    expect(await ssColumns(personId)).toEqual({
      ss_enrolled: true,
      ss_registered_wage: '763.0000',
      ss_enrolled_from: '2026-05-01',
    })

    const get = await hr.get(`/api/persons/${personId}`)
    expect(get.status, get.text).toBe(200)
    expect(get.body.ss_enrolled_from).toBe('2026-05-01')
  })

  it('BD-B16: direct HR creation stores the caller legal entity', async () => {
    const second = await seedSecondLegalEntity()
    const { agent } = await app.asStaffOf(second.id)
    const post = await agent.post('/api/persons').send({
      name_ar: 'موظف الشركة الثانية', hire_date: '2026-05-01',
    })
    expect(post.status, post.text).toBe(201)
    expect(post.body.legal_entity_id).toBe(second.id)
    const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM person WHERE id = $1', [post.body.id],
    )
    expect(rows[0]?.legal_entity_id).toBe(second.id)
  })

  it('clears the enrolment date with null and leaves unnamed fields alone', async () => {
    await hr
      .put(`/api/persons/${personId}`)
      .send({ ss_enrolled: true, ss_registered_wage: '500', ss_enrolled_from: '2026-05-01', reason: REASON })
    const put = await hr.put(`/api/persons/${personId}`).send({ ss_enrolled_from: null, reason: REASON })
    expect(put.status, put.text).toBe(200)

    // The regression: `{ ss_enrolled_from: null }` used to parse into a body that also
    // wrote `ss_registered_wage = NULL` and `ss_enrolled = false`.
    expect(await ssColumns(personId)).toEqual({
      ss_enrolled: true,
      ss_registered_wage: '500.0000',
      ss_enrolled_from: null,
    })
  })

  it('refuses a pay-affecting change without a reason, and audits the reason it was given (QA-165)', async () => {
    const refused = await hr.put(`/api/persons/${personId}`).send({ ss_registered_wage: '763' })
    expect(refused.status, refused.text).toBe(422)
    expect(refused.body.code).toBe('ReasonRequired')
    expect(refused.body.details.fields).toEqual(['ss_registered_wage'])
    expect((await ssColumns(personId))?.ss_registered_wage).toBeNull()

    const accepted = await hr.put(`/api/persons/${personId}`).send({ ss_registered_wage: '763', reason: REASON })
    expect(accepted.status, accepted.text).toBe(200)
    const { rows } = await ownerPool().query<{ reason: string | null }>(
      `SELECT reason FROM audit_event
        WHERE entity_type = 'person' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [personId],
    )
    expect(rows[0]?.reason).toBe(REASON)

    // The same value in another scale is not a change, and a name edit needs no reason.
    const rescaled = await hr.put(`/api/persons/${personId}`).send({ ss_registered_wage: '763.0000', name_en: 'Test' })
    expect(rescaled.status, rescaled.text).toBe(200)
  })

  it('refuses to write a sensitive field the caller sees masked (PD-26)', async () => {
    const legalEntity = await ownerPool().query<{ id: string }>(
      'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
    )
    const code = `ssmask_${ulid().slice(-8).toLowerCase()}`
    const user = await seedUser({
      id: ulid(),
      login: `ss-mask-${ulid()}`,
      realm: 'staff',
      roles: [{ code, permissions: ['identity.person.read', 'identity.person.update'] }],
      scopes: [{ kind: 'legal_entity', ref: legalEntity.rows[0]?.id ?? '' }],
    })
    await ownerPool().query(
      `INSERT INTO field_visibility (role_id, entity, field, visibility)
       VALUES ($1, 'person', 'ss_registered_wage', 'masked')`,
      [user.roleIds[0]],
    )
    const supervisor = await app.as(user.id)

    const refused = await supervisor
      .put(`/api/persons/${personId}`)
      .send({ ss_registered_wage: '999', reason: REASON })
    expect(refused.status, refused.text).toBe(403)
    expect((await ssColumns(personId))?.ss_registered_wage).toBeNull()

    // The rest of the file is still his to edit, and saving it leaves the masked value alone.
    await hr.put(`/api/persons/${personId}`).send({ ss_enrolled: true, ss_registered_wage: '600', reason: REASON })
    const allowed = await supervisor.put(`/api/persons/${personId}`).send({ phone: '0790000000' })
    expect(allowed.status, allowed.text).toBe(200)
    expect(allowed.body.ss_registered_wage).toBe('•••')
    expect(await ssColumns(personId)).toEqual({
      ss_enrolled: true,
      ss_registered_wage: '600.0000',
      ss_enrolled_from: null,
    })
  })

  it('refuses an enrolment date that is not a business date', async () => {
    const put = await hr.put(`/api/persons/${personId}`).send({ ss_enrolled_from: '01/05/2026' })
    expect(put.status).toBe(422)
    expect((await ssColumns(personId))?.ss_enrolled_from).toBeNull()
  })

  it('accepts the enrolment date on direct HR creation', async () => {
    const post = await hr.post('/api/persons').send({
      name_ar: 'موظف اختبار الضمان',
      hire_date: '2026-05-01',
      ss_enrolled: true,
      ss_registered_wage: '600',
      ss_enrolled_from: '2026-05-01',
    })
    expect(post.status, post.text).toBe(201)
    expect(await ssColumns(post.body.id)).toEqual({
      ss_enrolled: true,
      ss_registered_wage: '600.0000',
      ss_enrolled_from: '2026-05-01',
    })
  })
})

describe('E-7 · a draft correction writes only what it names', () => {
  const unusedObjectStore: ObjectStore = {
    async put() {
      throw new Error('person-ss-registration: the ObjectStore is not exercised')
    },
    async get() {
      throw new Error('person-ss-registration: the ObjectStore is not exercised')
    },
  }

  it('moving a draft to another site keeps its national id, passport and phone', async () => {
    const org = await seedOrgFixture({ n: 1 })
    const onboarding = createOnboardingService({ objects: unusedObjectStore, ocr: createStubOcrAssist() })
    const draft = await onboarding.create(
      {
        site_id: org.siteId,
        name_ar: 'موظف مسودة الاختبار',
        name_en: null,
        national_id: '9990001234',
        passport_no: 'N7654321',
        nationality_id: null,
        birth_date: '1990-01-01',
        hire_date: '2026-05-10',
        phone: '0791234567',
      },
      'e7-site-move',
    )

    // What the controller hands the service for E-7's `pushSite` body.
    const body = updateOnboardingSchema.parse({ site_id: org.siteId })
    expect(body).toEqual({ site_id: org.siteId })
    await onboarding.update(draft.id, body, 'e7-site-move')

    const { rows } = await ownerPool().query<Record<string, string | null>>(
      `SELECT p.national_id, p.passport_no, p.phone, p.birth_date::text AS birth_date
         FROM onboarding_draft d JOIN person p ON p.id = d.person_id WHERE d.id = $1`,
      [draft.id],
    )
    expect(rows[0]).toEqual({
      national_id: '9990001234',
      passport_no: 'N7654321',
      phone: '0791234567',
      birth_date: '1990-01-01',
    })
  })
})
