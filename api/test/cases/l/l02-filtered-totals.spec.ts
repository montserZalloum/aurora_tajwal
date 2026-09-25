/** Gate row gate.md:18; spec.md §2.9 L2; docs/requirements.md:610; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject, tableCount } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L2 ignores the claimed 42,368.42 and totals every parsed source row', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l02')
  expect(sheet.rows[3]?.[1]).toBe('42368.42')
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.computed_totals.amount).toBe('30.00')
  expect(diff.sheet_totals_ignored.amount).toBe('42368.42')
  expect(diff.computed_totals.amount).not.toBe(diff.sheet_totals_ignored.amount)
  expect(diff.rows).toHaveLength(2)
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
})
