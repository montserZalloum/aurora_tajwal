/** Gate row gate.md:18; spec.md §2.9 L3; docs/requirements.md:611; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L3 keys by job number and warns when the adjacent name belongs to another person', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l03')
  const jobNumber = sheet.rows[1]?.[0]
  const expected = world.subjects.find((row) => row.jobNumber === jobNumber)
  expect(expected).toBeDefined()
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.rows[0]?.person).toMatchObject({ person_id: expected?.person.id })
  expect(diff.rows[0]?.warnings.join(' ')).toMatch(/name|اسم/i)
  expect(diff.rows[0]?.errors).toEqual([])
})
