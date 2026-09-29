/** Gate row gate.md:18; spec.md §2.9 L5; docs/requirements.md:613; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L5 parses the day-31 value as a date, not as the month-boundary column position', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId, '2026-05-31')
  const sheet = await readMigrationLSheet('l05')
  expect(sheet.rows[0]?.[1]).toBe('2026-05-01')
  expect(sheet.rows[1]?.[1]).toBe('2026-05-31')
  expect(sheet.dateCells).toEqual(['B2', 'C2'])
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.rows[0]?.values.hire_date).toEqual({ value: '2026-05-31', unit: 'date' })
  expect(diff.rows[0]?.values.as_of_date).toEqual({ value: '2026-05-31', unit: 'date' })
  expect(diff.rows[0]?.errors.join(' ')).not.toMatch(/inclusive|after as.of|outside.*as.of/i)
  expect(diff.rows[0]?.errors).toEqual([])
})
