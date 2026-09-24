import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-CLASSCOV — classification request reads and manual enqueue use the normal request
 * scope and the same `classification.run.execute` permission as a direct classification run.
 */

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('GET and POST /api/classification/requests', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('lists scoped requests by department and batch, and manually queues department and contract work', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل طلب يدوي' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const { agent } = await app.asStaff()

    const departmentPost = await agent
      .post('/api/classification/requests?scope=department&ref=' + org.openDepartmentId + '&period=2026-08')
      .send({})
    expect(departmentPost.status, departmentPost.text).toBe(200)
    expect(departmentPost.body).toMatchObject({
      scope_kind: 'department',
      scope_ref: org.openDepartmentId,
      period: '2026-08',
      status: 'pending',
      source_kind: 'manual',
      source_ref: null,
      attempts: 0,
    })

    const departmentList = await agent
      .get('/api/classification/requests')
      .query({ department: org.openDepartmentId, period: '2026-08' })
    expect(departmentList.status, departmentList.text).toBe(200)
    expect(departmentList.body.rows).toHaveLength(1)
    expect(departmentList.body.rows[0]?.id).toBe(departmentPost.body.id)

    const { rows: entities } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
    )
    const legalEntityId = entities[0]?.id
    if (!legalEntityId) throw new Error('test fixture has no default legal entity')
    const batchId = `BATCH-REQUEST-READ-${ulid()}`
    await ownerPool().query(
      `INSERT INTO classification_request
         (id, legal_entity_id, scope_kind, scope_ref, period, source_kind,
          source_ref, source_refs, requested_by)
       VALUES ($1, $2, 'contract', $3, '2026-08', 'import', $4, ARRAY[$4]::text[], NULL)`,
      [ulid(), legalEntityId, contract.id, batchId],
    )
    const batchList = await agent.get('/api/classification/requests').query({ batch: batchId })
    expect(batchList.status, batchList.text).toBe(200)
    expect(batchList.body.rows).toHaveLength(1)
    expect(batchList.body.rows[0]).toMatchObject({ scope_kind: 'contract', scope_ref: contract.id, source_ref: batchId })

    const contractPost = await agent
      .post(`/api/classification/requests?scope=contract&ref=${contract.id}&period=2026-09`)
      .send({})
    expect(contractPost.status, contractPost.text).toBe(200)
    expect(contractPost.body).toMatchObject({
      scope_kind: 'contract',
      scope_ref: contract.id,
      period: '2026-09',
      source_kind: 'manual',
      status: 'pending',
    })

    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'complete', started_at = now(), finished_at = now()
        WHERE id = $1`,
      [departmentPost.body.id],
    )
    const completedList = await agent
      .get('/api/classification/requests')
      .query({ department: org.openDepartmentId, period: '2026-08' })
    expect(completedList.status, completedList.text).toBe(200)
    const completed = completedList.body.rows[0]
    expect(completed.requested_at).toMatch(ISO_INSTANT)
    expect(completed.started_at).toMatch(ISO_INSTANT)
    expect(completed.finished_at).toMatch(ISO_INSTANT)
  })

  it('returns 403 for both request routes without classification.run.execute', async () => {
    const { agent } = await app.asStaffWith([])

    const read = await agent.get('/api/classification/requests')
    expect(read.status).toBe(403)
    const write = await agent
      .post('/api/classification/requests?scope=department&ref=NO-SCOPE&period=2026-08')
      .send({})
    expect(write.status).toBe(403)
  })
})
