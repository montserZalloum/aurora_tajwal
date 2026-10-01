import { closeBlockersResponseSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

describe('P-11 close blockers before an accounting period exists', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('shows a no-chain department day by year_month without creating an accounting_period', async () => {
    const world = await seedRoutingWorld(app, ['2026-08-03'])
    await ownerPool().query('DELETE FROM approval_station WHERE chain_id = $1', [world.chain.chainId])
    await ownerPool().query('DELETE FROM approval_chain WHERE id = $1', [world.chain.chainId])

    const refusedSign = await world.preparer.agent.post(`/api/daily-sheets/${world.sheets[0]!.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(refusedSign.status).toBeGreaterThanOrEqual(400)

    const periodBefore = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM accounting_period WHERE department_id = $1 AND year_month = $2',
      [world.org.openDepartmentId, '2026-08'],
    )
    expect(periodBefore.rows[0]?.count).toBe('0')

    const payrollReader = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      permissions: ['payroll.period.read'],
    })
    const response = await payrollReader.agent.get(
      `/api/payroll/periods/2026-08/close-blockers?department_id=${world.org.openDepartmentId}`,
    )
    expect(response.status, response.text).toBe(200)
    const blockers = closeBlockersResponseSchema.parse(response.body).items
    const approvalBlocker = blockers.find((item) => item.kind === 'unapproved_days')
    expect(approvalBlocker).toMatchObject({
      kind: 'unapproved_days',
      day_count: 1,
      reason_counts: { no_chain: 1 },
      days: [expect.objectContaining({ entry_date: '2026-08-03', reason: 'no_chain' })],
    })
    expect(approvalBlocker?.subject).toContain('بلا سلسلة اعتماد سارية: 1')

    const periodAfter = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM accounting_period WHERE department_id = $1 AND year_month = $2',
      [world.org.openDepartmentId, '2026-08'],
    )
    expect(periodAfter.rows[0]?.count, 'GET close-blockers is read-only').toBe('0')
  })
})
