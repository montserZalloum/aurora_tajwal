/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:18 (Group L10).
 * Pins spec.md §1.1 and P8-RULINGS.md R-9/A-6. Each synthetic control total names its
 * supplier and source document; an unknown key is 422. Owed by P8-T05.
 */
import { expect, it } from 'vitest'
import { createMigrationControlTotalService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('requires provenance for every supplied control total and rejects an unknown key', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const controls = createMigrationControlTotalService()
  const valid = await controls.supply(batchId, world.controlTotals, migrationWriteContext(actors.entererId))
  expect(valid).toHaveLength(11)
  expect(valid.every((row) => row.supplied_by.length > 0 && row.source_document_key?.length)).toBe(true)
  const unknown = await expectServiceError(
    () => controls.supply(batchId, [{ key: 'anchor_that_is_not_defined', label_ar: 'مرساة اصطناعية', unit: 'count', control_value: '1.0000', supplied_by: 'Synthetic migration workbook', source_document_key: 'synthetic/unknown-anchor.xlsx' }], migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect(JSON.stringify((unknown as { details?: unknown }).details)).toContain('anchor_that_is_not_defined')
})
