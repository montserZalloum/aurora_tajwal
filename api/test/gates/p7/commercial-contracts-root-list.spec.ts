import type { CommercialContractRow } from '@tajwal/contracts'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * R-31: the root contract list is the cross-client read used by billing pickers. Its
 * default view stays inside the caller's legal entity, and a client filter narrows that
 * view when a picker or a screen already knows the client.
 */
describe('GET /api/commercial-contracts · root billing picker list (R-31)', () => {
  let app: TestApp
  let firstOrg: Awaited<ReturnType<typeof seedOrgFixture>>
  let secondOrg: Awaited<ReturnType<typeof seedOrgFixture>>

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    firstOrg = await seedOrgFixture()
    secondOrg = await seedOrgFixture({ n: 2 })
  })

  it('lists the caller’s contracts across clients and excludes another legal entity', async () => {
    const secondEntity = await seedSecondLegalEntity()
    const foreignClientId = fixtureId('CSTSEC', 1)
    const foreignContractId = fixtureId('CMCSEC', 1)

    try {
      await ownerPool().query(
        `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
         VALUES ($1, $2, 'SEC-1', 'عميل الكيان الثاني', 'Second entity client', 'active', $3)`,
        [foreignClientId, secondEntity.id, fixtureId('USER', 1)],
      )
      await ownerPool().query(
        `INSERT INTO commercial_contract
           (id, legal_entity_id, client_id, code, valid_from, valid_to,
            special_month_billing_face, billable_default, client_approval_enabled,
            external_reverify_days, status, created_by)
         VALUES ($1, $2, $3, 'SEC-C-1', '2025-01-01', NULL,
                 'value', true, false, 90, 'active', $4)`,
        [foreignContractId, secondEntity.id, foreignClientId, fixtureId('USER', 1)],
      )

      const { agent } = await app.asStaff()
      const response = await agent.get('/api/commercial-contracts')

      expect(response.status, response.text).toBe(200)
      const rows = response.body.rows as CommercialContractRow[]
      expect(new Set(rows.map((row) => row.client_id))).toEqual(
        new Set([firstOrg.clientId, secondOrg.clientId]),
      )
      expect(rows.map((row) => row.id)).not.toContain(foreignContractId)
      expect(response.body.total_row_count).toBe(2)
    } finally {
      await ownerPool().query('DELETE FROM commercial_contract WHERE id = $1', [foreignContractId])
      await secondEntity.cleanup()
    }
  })

  it('narrows the list when client is supplied', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/commercial-contracts?client=${secondOrg.clientId}`)

    expect(response.status, response.text).toBe(200)
    expect((response.body.rows as CommercialContractRow[]).map((row) => row.id)).toEqual([
      secondOrg.commercialContractId,
    ])
    expect(response.body.total_row_count).toBe(1)
  })

  it('reports the full server count when the requested page is smaller than the set', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/commercial-contracts?page=1&limit=1')

    expect(response.status, response.text).toBe(200)
    expect((response.body.rows as CommercialContractRow[])).toHaveLength(1)
    expect(response.body.total_row_count).toBe(2)
  })

  it('allows a billing-line reader and refuses a caller with none of the three read codes', async () => {
    const billingReader = await app.asStaffWith(['billing.billing_line.read'])
    expect((await billingReader.agent.get('/api/commercial-contracts')).status).toBe(200)

    const unrelatedReader = await app.asStaffWith(['org.client.read'])
    expect((await unrelatedReader.agent.get('/api/commercial-contracts')).status).toBe(403)
  })

  it('rejects unknown query keys under the strict list schema', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/commercial-contracts?unexpected=true')

    expect(response.status, response.text).toBe(422)
  })
})
