/** Gate row gate.md:18; spec.md §2.9 L1; docs/requirements.md:609; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject, tableCount } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L1 maps a misleading leave header only through the explicit column map', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l01')
  expect(sheet.rows[0]?.[1]).toBe('ساعات الاجازة الرسمية')
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(sheet.request.mapping.B).toEqual({ field: 'days', unit: 'days' })
  expect(diff.rows[0]?.values.days).toEqual({ value: '8.00', unit: 'days' })
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
})
