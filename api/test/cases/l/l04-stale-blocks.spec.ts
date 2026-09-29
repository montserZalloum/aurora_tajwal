/** Gate row gate.md:18; spec.md §2.9 L4; docs/requirements.md:612; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L4 flags a source block dated before the batch cutover', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId, '2026-09-01')
  const sheet = await readMigrationLSheet('l04')
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.rows[0]?.errors.join(' ')).toContain('G2')
  expect(diff.rows[0]?.errors.join(' ')).toMatch(/stale|قديم|تاريخ/i)
  expect(diff.rows[0]?.errors.join(' ')).not.toContain('F2')
})
