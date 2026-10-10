import type { GradeRow, JobTitleRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLookupsFixture, type LookupsFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `POST /job-titles/{id}/archive` and `/unarchive`, and the same pair under
 * `/job-titles/{id}/grades/{gradeId}/…` — A-5's archive button, and its way back.
 *
 * INV-10 cuts both ways. The archive half was already on the wire for titles (the
 * service comment says «تدريب التعبئة» is a job title and stays one — A7), but A-5 never
 * offered it; the grade half existed in the service (`archiveGrade`) and reached no route
 * at all; and neither had a way back. This file pins the four routes: the row stays, the
 * default list drops it, `?include_archived=true` keeps it, `unarchive` brings it back,
 * and the audit trail tells the two moves apart (`archive` out, `activate` back — the same
 * verb A-13's `reactivate` writes for an account). Case h pins the same way back on the
 * six generic A-6 lookups, which had the archive half and nothing else.
 */
async function auditActionsFor(entityId: string): Promise<Array<{ action: string; reason: string | null }>> {
  const { rows } = await ownerPool().query<{ action: string; reason: string | null }>(
    'SELECT action, reason FROM audit_event WHERE entity_id = $1 ORDER BY at, id',
    [entityId],
  )
  return rows
}

describe('P1 gate · job titles and grades archive and unarchive over HTTP (INV-10)', () => {
  let app: TestApp
  let lookups: LookupsFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
  })

  it('creates a title without a code, refuses a live duplicate, and prevents a colliding restore', async () => {
    const { agent } = await app.asStaff()
    const input = { name_ar: 'مسمى فحص L4', name_en: null, is_billing_title: false }
    const created = await agent.post('/api/job-titles').send(input)
    expect(created.status, created.text).toBe(201)
    expect(created.body.name_ar).toBe(input.name_ar)
    expect(created.body).not.toHaveProperty('code')

    const duplicate = await agent.post('/api/job-titles').send(input)
    expect(duplicate.status, duplicate.text).toBe(409)
    expect(duplicate.body.message_ar).toContain(input.name_ar)

    const archived = await agent.post(`/api/job-titles/${created.body.id}/archive`).send({})
    expect(archived.status, archived.text).toBe(201)
    const replacement = await agent.post('/api/job-titles').send(input)
    expect(replacement.status, replacement.text).toBe(201)
    expect(replacement.body.name_ar).toBe(input.name_ar)

    const restore = await agent.post(`/api/job-titles/${created.body.id}/unarchive`).send({})
    expect(restore.status, restore.text).toBe(409)
    expect(restore.body.message_ar).toContain(input.name_ar)
  })

  it('a. archive sets archived_at, keeps the row, and drops it from the DEFAULT list only', async () => {
    const { agent } = await app.asStaff()
    const id = lookups.jobTitleIds[1]

    const archived = await agent.post(`/api/job-titles/${id}/archive`).send({ reason: 'لم يعد يُتعاقد عليه' })
    expect(archived.status, archived.text).toBe(201)
    const row = archived.body as JobTitleRow
    expect(row.id).toBe(id)
    expect(row.archived_at, 'archived is a timestamp, not an absence').not.toBeNull()
    expect(row.name_ar, 'and the row still says everything it said before').toBeTruthy()

    const byDefault = await agent.get('/api/job-titles')
    expect((byDefault.body.rows as JobTitleRow[]).map((r) => r.id), 'PD-43: an archived row leaves the default list').not.toContain(id)

    const widened = await agent.get('/api/job-titles?include_archived=true')
    const kept = (widened.body.rows as JobTitleRow[]).find((r) => r.id === id)
    expect(kept, 'and stays reachable when asked for').toBeDefined()
    expect(kept?.archived_at).not.toBeNull()

    const direct = await agent.get(`/api/job-titles/${id}`)
    expect(direct.status, 'GET by id never hides an archived row — history still resolves it').toBe(200)
  })

  it('b. unarchive clears archived_at and the row is back on the default list', async () => {
    const { agent } = await app.asStaff()
    const id = lookups.jobTitleIds[1]
    await agent.post(`/api/job-titles/${id}/archive`).send({})

    const restored = await agent.post(`/api/job-titles/${id}/unarchive`).send({ reason: 'عاد التعاقد عليه' })
    expect(restored.status, restored.text).toBe(201)
    expect((restored.body as JobTitleRow).archived_at).toBeNull()

    const byDefault = await agent.get('/api/job-titles')
    expect((byDefault.body.rows as JobTitleRow[]).map((r) => r.id)).toContain(id)
  })

  it('c. the trail tells the two moves apart: archive out, activate back, each with its reason', async () => {
    const { agent } = await app.asStaff()
    const id = lookups.jobTitleIds[1]
    await agent.post(`/api/job-titles/${id}/archive`).send({ reason: 'سبب الأرشفة' })
    await agent.post(`/api/job-titles/${id}/unarchive`).send({ reason: 'سبب الاستعادة' })

    const trail = await auditActionsFor(id)
    expect(trail.map((e) => e.action)).toEqual(['archive', 'activate'])
    expect(trail.map((e) => e.reason)).toEqual(['سبب الأرشفة', 'سبب الاستعادة'])
  })

  it('d. a blank reason is stored as null, never as an empty string the audit keeps', async () => {
    const { agent } = await app.asStaff()
    const id = lookups.jobTitleIds[1]
    const response = await agent.post(`/api/job-titles/${id}/archive`).send({})
    expect(response.status, response.text).toBe(201)
    const [event] = await auditActionsFor(id)
    expect(event?.action).toBe('archive')
    expect(event?.reason).toBeNull()
  })

  it('e. a grade is archived under its title, leaves the default grade list, and comes back', async () => {
    const { agent } = await app.asStaff()
    const titleId = lookups.jobTitleIds[0]
    const gradeId = lookups.gradeIds[0]

    const archived = await agent.post(`/api/job-titles/${titleId}/grades/${gradeId}/archive`).send({ reason: 'دُمجت مع درجة أخرى' })
    expect(archived.status, archived.text).toBe(201)
    expect((archived.body as GradeRow).archived_at).not.toBeNull()
    expect((archived.body as GradeRow).job_title_id).toBe(titleId)

    const byDefault = await agent.get(`/api/job-titles/${titleId}/grades`)
    expect((byDefault.body.rows as GradeRow[]).map((r) => r.id)).not.toContain(gradeId)
    const widened = await agent.get(`/api/job-titles/${titleId}/grades?include_archived=true`)
    expect((widened.body.rows as GradeRow[]).map((r) => r.id)).toContain(gradeId)

    // `grade_count` on the title is LIVE grades only — the archived one no longer counts.
    const title = await agent.get(`/api/job-titles/${titleId}`)
    expect((title.body as JobTitleRow).grade_count).toBe(0)

    const restored = await agent.post(`/api/job-titles/${titleId}/grades/${gradeId}/unarchive`).send({})
    expect(restored.status, restored.text).toBe(201)
    expect((restored.body as GradeRow).archived_at).toBeNull()
    expect(((await agent.get(`/api/job-titles/${titleId}`)).body as JobTitleRow).grade_count).toBe(1)

    expect((await auditActionsFor(gradeId)).map((e) => e.action)).toEqual(['archive', 'activate'])
  })

  it('f. a grade under ANOTHER title is this route’s 404, not a write to a row the path never named', async () => {
    const { agent } = await app.asStaff()
    // gradeIds[1] belongs to jobTitleIds[1]; the path claims jobTitleIds[0].
    const wrongTitle = await agent.post(`/api/job-titles/${lookups.jobTitleIds[0]}/grades/${lookups.gradeIds[1]}/archive`).send({})
    expect(wrongTitle.status, wrongTitle.text).toBe(404)

    const stillLive = await agent.get(`/api/job-titles/${lookups.jobTitleIds[1]}/grades`)
    expect((stillLive.body.rows as GradeRow[]).find((r) => r.id === lookups.gradeIds[1])?.archived_at).toBeNull()
  })

  it('g. both directions sit under lookups.job_title.update — the authority that may archive may restore', async () => {
    const readOnly = await app.asStaffWith(['lookups.job_title.read'])
    const id = lookups.jobTitleIds[1]
    expect((await readOnly.agent.post(`/api/job-titles/${id}/archive`).send({})).status).toBe(403)
    expect((await readOnly.agent.post(`/api/job-titles/${id}/unarchive`).send({})).status).toBe(403)
    expect((await readOnly.agent.post(`/api/job-titles/${lookups.jobTitleIds[0]}/grades/${lookups.gradeIds[0]}/archive`).send({})).status).toBe(403)

    const updater = await app.asStaffWith(['lookups.job_title.read', 'lookups.job_title.update'])
    expect((await updater.agent.post(`/api/job-titles/${id}/archive`).send({})).status).toBe(201)
    expect((await updater.agent.post(`/api/job-titles/${id}/unarchive`).send({})).status).toBe(201)
  })

  it('h. the six A-6 lookups have the same way back: POST /lookups/{kind}/{id}/unarchive', async () => {
    const { agent } = await app.asStaff()
    const id = lookups.bankIds[1]
    const archived = await agent.post(`/api/lookups/banks/${id}/archive`).send({ reason: 'أُغلق الفرع' })
    expect(archived.status, archived.text).toBe(201)
    expect((await agent.get('/api/lookups/banks')).body.rows.map((r: { id: string }) => r.id)).not.toContain(id)

    const restored = await agent.post(`/api/lookups/banks/${id}/unarchive`).send({ reason: 'عاد الفرع إلى العمل' })
    expect(restored.status, restored.text).toBe(201)
    expect(restored.body.archived_at).toBeNull()
    expect(restored.body.usage_count, 'the restored row still carries its usage count').toBeTypeOf('number')
    expect((await agent.get('/api/lookups/banks')).body.rows.map((r: { id: string }) => r.id)).toContain(id)

    const trail = await auditActionsFor(id)
    expect(trail.map((e) => e.action)).toEqual(['archive', 'activate'])
    expect(trail.map((e) => e.reason)).toEqual(['أُغلق الفرع', 'عاد الفرع إلى العمل'])

    const readOnly = await app.asStaffWith(['lookups.lookup.read'])
    expect((await readOnly.agent.post(`/api/lookups/banks/${id}/unarchive`).send({})).status, 'same permission as archive').toBe(403)
  })
})
