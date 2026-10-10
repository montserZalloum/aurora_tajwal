import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture, seedTagFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { readReadinessTagIds } from '../../../src/kernel/identity/onboarding/mobilization.repository.js'

const migrationUrl = new URL('../../../db/migrations/1220_tag_ids_and_readiness.sql', import.meta.url)

async function runRuleTagPreflight(client: PoolClient): Promise<void> {
  const migration = await readFile(migrationUrl, 'utf8')
  const preflight = migration.match(/DO \$\$(.*?)\$\$;/s)?.[0]
  if (!preflight) throw new Error('migration 1220 has no rule tag preflight')
  await client.query(preflight)
}

describe('L3 tag ids and readiness', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('rejects any nested tag condition before the code drop', async () => {
    const client = await ownerPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = pg_temp, public')
      await client.query('CREATE TEMP TABLE rule (targeting jsonb NOT NULL)')
      await expect(runRuleTagPreflight(client)).resolves.toBeUndefined()
      await client.query(`INSERT INTO rule VALUES ('{"all":[{"not":{"any":[{"attr":"tag","op":"has","value":"old-code"}]}}]}'::jsonb)`)
      await expect(runRuleTagPreflight(client)).rejects.toThrow(/rule\.targeting contains tag conditions/i)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  })

  it('keeps rm_person.tags as a name list after replacing code aggregation', async () => {
    const person = await seedPersonFixture({ n: 831 })
    const tag = await seedTagFixture({ n: 831, nameAr: 'جاهزية تقريرية', appliesTo: ['person'], subjectKind: 'person', subjectRef: person.id })
    const { rows } = await ownerPool().query<{ tags: string }>(
      'SELECT tags FROM rm_person WHERE person_id = $1', [person.id],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.tags.split(',')).toContain(tag.nameAr)
    expect(rows[0]?.tags).not.toContain(tag.tagId)
  })

  it('filters E-1 persons by the tag id stored in tag_membership', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 834 })
    const contract = await seedContractFixture({ n: 834, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    const tag = await seedTagFixture({ n: 834, nameAr: 'تاغ فلترة الموظفين', appliesTo: ['contract'], subjectKind: 'contract', subjectRef: contract.id })
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/persons?tag=${tag.tagId}`)
    expect(response.status).toBe(200)
    expect(response.body.rows.map((row: { id: string }) => row.id)).toContain(person.id)
  })

  it('creates an A-16 tag without code and refuses duplicate readiness marks', async () => {
    const { agent } = await app.asStaff()
    const created = await agent.post('/api/tags').send({
      name_ar: 'تاغ تجربة الإنشاء',
      description: null,
      applies_to: ['contract'],
    })
    expect(created.status).toBe(201)
    expect(created.body.name_ar).toBe('تاغ تجربة الإنشاء')
    expect(created.body).not.toHaveProperty('code')

    const first = await seedTagFixture({ n: 832, nameAr: 'جاهزية طبية اختبارية', appliesTo: ['contract'] })
    const second = await seedTagFixture({ n: 833, nameAr: 'جاهزية طبية بديلة', appliesTo: ['contract'] })
    const mark = await agent.patch(`/api/tags/${first.tagId}/system-kind`).send({ system_kind: 'ready_medical' })
    expect(mark.status).toBe(200)
    const duplicate = await agent.patch(`/api/tags/${second.tagId}/system-kind`).send({ system_kind: 'ready_medical' })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.message_ar).toContain('يوجد تاغ آخر')
  })

  it('only reads readiness tags owned by the commit legal entity', async () => {
    const { rows: entities } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM legal_entity WHERE is_default = true',
    )
    const primary = entities[0]!.id
    const suffix = Date.now().toString()
    const other = `LE-RDY-${suffix}`
    await ownerPool().query(
      `INSERT INTO legal_entity (id, code, name_ar, status) VALUES ($1, $2, 'جهة اختبار الجاهزية', 'active')`,
      [other, `RDY-${suffix}`],
    )
    const otherTagId = `ready-other-${Date.now()}`
    await ownerPool().query(
      `INSERT INTO tag (id, legal_entity_id, name_ar, applies_to, system_kind)
       VALUES ($1, $2, 'جاهزية جهة أخرى', ARRAY['contract'], 'ready_medical')`,
      [otherTagId, other],
    )
    try {
      const own = await readReadinessTagIds(ownerPool(), primary)
      const foreign = await readReadinessTagIds(ownerPool(), other)
      expect(own.get('medical')).not.toBe(otherTagId)
      expect(foreign.get('medical')).toBe(otherTagId)
    } finally {
      await ownerPool().query('DELETE FROM tag WHERE id = $1', [otherTagId])
    }
  })

  it('does not let another legal entity mark a tag as a readiness tag', async () => {
    const tag = await seedTagFixture({ n: 835, nameAr: 'تاغ ضمن جهة الاختبار', appliesTo: ['contract'] })
    const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM tag WHERE id = $1', [tag.tagId],
    )
    expect(rows).toHaveLength(1)
    const suffix = Date.now().toString()
    const otherEntity = `LE-SCOPE-${suffix}`
    await ownerPool().query(
      `INSERT INTO legal_entity (id, code, name_ar, status) VALUES ($1, $2, 'جهة اختبار الصلاحية', 'active')`,
      [otherEntity, `SCOPE-${suffix}`],
    )
    const { agent } = await app.asStaffOf(otherEntity)
    const response = await agent.patch(`/api/tags/${tag.tagId}/system-kind`).send({ system_kind: 'ready_medical' })
    expect(response.status).toBe(404)
    const stored = await ownerPool().query<{ system_kind: string | null }>(
      'SELECT system_kind FROM tag WHERE id = $1', [tag.tagId],
    )
    expect(stored.rows[0]?.system_kind).toBeNull()
  })

  it('returns an Arabic conflict message for a duplicate tag name', async () => {
    const { agent } = await app.asStaff()
    await seedTagFixture({ n: 836, nameAr: 'اسم تاغ مكرر', appliesTo: ['person'] })
    const response = await agent.post('/api/tags').send({ name_ar: 'اسم تاغ مكرر', applies_to: ['person'] })
    expect(response.status).toBe(409)
    expect(response.body.message_ar).toContain('يوجد تاغ بهذا الاسم')
  })

  it('serves staff role options to a rule editor without IAM user-read permission', async () => {
    const { agent } = await app.asStaffWith(['rules.rule.create'])
    const response = await agent.get('/api/rule-sets/staff-role-options')
    expect(response.status).toBe(200)
    expect(response.body.length).toBeGreaterThan(0)
    expect(response.body.every((role: { code: string }) => Boolean(role.code))).toBe(true)
  })
})
