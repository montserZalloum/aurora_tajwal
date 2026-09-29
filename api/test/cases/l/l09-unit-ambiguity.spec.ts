/** Gate row gate.md:18; spec.md §2.9 L9; docs/requirements.md:617; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('L9 refuses a missing unit and hours for a money kind, and prints the unit beside each diff value', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l09')
  expect(sheet.rows[0]).toEqual(['رقم الوظيفة', 'القيمة'])
  expect(sheet.request.mapping.B?.unit).toBe('hours')
  const paste = createOpeningBalancePasteService()
  const missingUnit = await expectServiceError(
    () => paste.diff(batchId, { ...sheet.request, mapping: { ...sheet.request.mapping, B: { field: 'amount', unit: '' } } }, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((missingUnit as Error).message).toMatch(/B.*(unit|amount)|(unit|amount).*B/i)
  const invalidMoneyUnit = await expectServiceError(
    () => paste.diff(batchId, sheet.request, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((invalidMoneyUnit as Error).message).toMatch(/B.*amount|amount.*B/i)
  expect((invalidMoneyUnit as Error).message).toMatch(/hours|money/i)
  const valid = await paste.diff(batchId, {
    ...sheet.request,
    mapping: { ...sheet.request.mapping, B: { field: 'amount', unit: 'JOD' } },
  }, migrationWriteContext(actors.entererId))
  expect(valid.rows[0]?.values.amount).toEqual({ value: '24.00', unit: 'JOD' })
})
