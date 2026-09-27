import { describe, expect, it } from 'vitest'
import { fixedReportResultSchema } from '@tajwal/contracts'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { reportingContext, seedReportingWorld } from '../../fixtures/p8/reporting-world.js'
import { createTestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * Gate `docs/phases/phase-8-reporting-migration/gate.md:23`; spec §§2.4/2.8 (203,
 * exceptions-ledger route); P8-RULINGS R-11/A-10/A-11/A-20 and round-1 review item 39.
 * Three default-entity ledger rows yield `reasoned_percent = '66.67'` (2/3); MIG-UNEXPLAINED remains unreasoned even with a
 * note. The second-entity row is excluded from rows and KPIs; the GET sync route is live,
 * and no mutating route exists. Owed by P8-T11.
 */

describe('P8 exceptions ledger fixed report (RP-3 data)', () => {
  it('returns scoped applied and reversal rows, counts MIG-UNEXPLAINED as unreasoned, and exposes full-set KPIs', async () => {
    const world = await seedReportingWorld()
    try {
      const result = fixedReportResultSchema.parse(await createFixedReportRegistry().run(
        // W2-17: RP-3 amounts fail closed under person.ss_registered_wage — read raw with it visible.
        'exceptions_ledger', { period: '2026-08' }, reportingContext(world.actorId, world.org.legalEntityId, undefined, 'visible'),
      ))
      expect(result.total_row_count).toBe(3)
      expect(result.rows).toHaveLength(3)
      expect(result.rows.map((row) => row.kind).toSorted()).toEqual(['applied', 'applied', 'reversal'])
      expect(result.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'applied', actor_id: world.actorId, delta: '-142.7400' }),
        expect.objectContaining({ kind: 'reversal', actor_id: world.actorId, delta: '142.7400' }),
        expect.objectContaining({ kind: 'applied', actor_id: world.actorId, delta: '-100.0000', note: 'متابعة مطلوبة' }),
      ]))
      expect(JSON.stringify(result.rows)).not.toContain(world.secondEntityPersonId)
      for (const row of result.rows) {
        expect(row).toHaveProperty('reason_code_id')
        expect(row).toHaveProperty('computed_value')
        expect(row).toHaveProperty('applied_value')
        expect(row).toHaveProperty('subject_ref')
        expect(row).toHaveProperty('delta')
      }
      const reasonIds = result.rows.map((row) => String(row.reason_code_id))
      const { rows: reasonCodes } = await ownerPool().query<{ id: string; code: string }>(
        'SELECT id, code FROM reason_code WHERE id = ANY($1::text[])', [reasonIds],
      )
      const codeById = new Map(reasonCodes.map((row) => [row.id, row.code]))
      const unexplained = result.rows.find((row) => codeById.get(String(row.reason_code_id)) === 'MIG-UNEXPLAINED')
      expect(unexplained?.note).toBe('متابعة مطلوبة')
      expect(result.kpis).toMatchObject({
        total_row_count: '3', reasoned_count: '2', unreasoned_count: '1', reasoned_percent: '66.67',
      })
      // W2-15: `delta` mixes units across domains, so the ledger sums nothing; the row count is the KPI.
      expect(result.totals).toEqual({})
      const masked = fixedReportResultSchema.parse(await createFixedReportRegistry().run(
        'exceptions_ledger', { period: '2026-08' }, reportingContext(world.actorId, world.org.legalEntityId),
      ))
      expect(masked.rows.every((row) => row.delta !== '-142.7400' && row.delta !== '142.7400' && row.delta !== '-100.0000')).toBe(true)

      const app = await createTestApp()
      try {
        const { agent } = await app.asStaff()
        const readable = await agent.get('/api/reports/exceptions-ledger/run?period=2026-08')
        expect(readable.status).toBe(200)
        fixedReportResultSchema.parse(readable.body)
        const attempts = await Promise.all([
          agent.post('/api/reports/exceptions-ledger'),
          agent.put('/api/reports/exceptions-ledger'),
          agent.patch('/api/reports/exceptions-ledger'),
          agent.delete('/api/reports/exceptions-ledger'),
        ])
        expect(attempts.map((response) => response.status).every((status) => status === 404 || status === 405)).toBe(true)
      } finally {
        await app.close()
      }
    } finally {
      await world.cleanup()
    }
  })
})
