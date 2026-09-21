import type { Agent } from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P1 reference endpoint gate for §8. The five pinned packages below are deliberately
 * split across two clients: budgets 100+300+500 = 900.0000 for client 1 and
 * 200+400 = 600.0000 for client 2, so the full total is 1,500.0000. Every number in
 * the assertions comes from those five INSERT/UPDATE values, not from the service.
 */
describe('work packages · canonical paging and full-set totals', () => {
  let app!: TestApp
  let agent!: Agent
  let first!: OrgFixture
  let second!: OrgFixture

  beforeEach(async () => {
    first = await seedOrgFixture({ n: 1, clientCode: 'PAG-CLIENT-1' })
    second = await seedOrgFixture({ n: 2, clientCode: 'PAG-CLIENT-2' })

    const packages = [
      { id: first.workPackageId, clientId: first.clientId, contractId: first.commercialContractId, budget: '100.0000', createdAt: '2026-01-05T00:00:00Z' },
      { id: second.workPackageId, clientId: second.clientId, contractId: second.commercialContractId, budget: '200.0000', createdAt: '2026-01-04T00:00:00Z' },
      { id: fixtureId('WPKG', 3), clientId: first.clientId, contractId: first.commercialContractId, budget: '300.0000', createdAt: '2026-01-03T00:00:00Z' },
      { id: fixtureId('WPKG', 4), clientId: second.clientId, contractId: second.commercialContractId, budget: '400.0000', createdAt: '2026-01-02T00:00:00Z' },
      { id: fixtureId('WPKG', 5), clientId: first.clientId, contractId: first.commercialContractId, budget: '500.0000', createdAt: '2026-01-01T00:00:00Z' },
    ]

    await ownerPool().query(
      `INSERT INTO work_package
         (id, legal_entity_id, client_id, commercial_contract_id, po_number, name,
          valid_from, status, budget, created_by, created_at)
       VALUES
         ${packages.map((_row, index) => `($${index * 10 + 1}, $${index * 10 + 2}, $${index * 10 + 3}, $${index * 10 + 4}, $${index * 10 + 5}, $${index * 10 + 6}, $${index * 10 + 7}::date, 'active', $${index * 10 + 8}::numeric, $${index * 10 + 9}, $${index * 10 + 10}::timestamptz)`).join(',\n         ')}
       ON CONFLICT (id) DO NOTHING`,
      packages.flatMap((row, index) => [
        row.id,
        index < 2 ? (index === 0 ? first.legalEntityId : second.legalEntityId) : first.legalEntityId,
        row.clientId,
        row.contractId,
        `PAG-PO-${index + 1}`,
        `حزمة ترقيم ${index + 1}`,
        '2026-01-01',
        row.budget,
        'paging-gate',
        row.createdAt,
      ]),
    )

    // The fixture builder creates the first two rows at 50,000.0000. These updates
    // pin the complete five-row set to the numbers explained in the header.
    await ownerPool().query(
      `UPDATE work_package AS wp
          SET budget = values.budget::numeric,
              created_at = values.created_at::timestamptz
         FROM (VALUES
           ($1::text, $2::text, $3::text),
           ($4::text, $5::text, $6::text)
         ) AS values(id, budget, created_at)
        WHERE wp.id = values.id`,
      [first.workPackageId, '100.0000', '2026-01-05T00:00:00Z', second.workPackageId, '200.0000', '2026-01-04T00:00:00Z'],
    )

    app = await createTestApp()
    agent = (await app.asStaff()).agent
  })

  afterEach(async () => {
    await app?.close()
  })

  it('keeps pages disjoint, ordered, and totals-stable', async () => {
    const result = await expectPagedList(agent, '/api/work-packages', {
      query: {},
      limit: 2,
      orderKey: 'id',
      totalsKeys: ['budget_total', 'consumed_total', 'remaining_total', 'by_client'],
    })

    expect(result.all.total_row_count).toBe(5)
    expect(result.all.totals).toMatchObject({
      budget_total: '1500.0000',
      consumed_total: '0.0000',
      remaining_total: '1500.0000',
    })
    expect(result.all.totals.by_client).toEqual({
      [first.clientId]: { count: 3, budget_total: '900.0000', consumed_total: '0.0000' },
      [second.clientId]: { count: 2, budget_total: '600.0000', consumed_total: '0.0000' },
    })
  })

  it('moves the search predicate to the server and totals the filtered set', async () => {
    const result = await expectPagedList(agent, '/api/work-packages', {
      query: { q: 'حزمة ترقيم 3' },
      limit: 2,
      orderKey: 'id',
      totalsKeys: ['budget_total', 'consumed_total', 'remaining_total', 'by_client'],
    })

    expect(result.all.total_row_count).toBe(1)
    expect(result.all.totals).toMatchObject({
      budget_total: '300.0000',
      consumed_total: '0.0000',
      remaining_total: '300.0000',
    })
  })
})
