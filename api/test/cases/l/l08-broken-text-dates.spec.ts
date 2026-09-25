/** Gate row gate.md:18; spec.md §2.9 L8; docs/requirements.md:616; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject, tableCount } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L8 rejects malformed date, NBSP code, compound work type, and a person name in a type field with cell references', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l08')
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.rows[0]?.errors.join(' ')).toContain('B2')
  expect(diff.rows[0]?.errors.join(' ')).toContain('C2')
  expect(diff.rows[0]?.errors.join(' ')).toContain('D2')
  expect(diff.rows[0]?.errors.join(' ')).toContain('E2')
  await createOpeningBalancePasteService().apply(diff.diff_id, {}, migrationWriteContext(actors.entererId))
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
})
