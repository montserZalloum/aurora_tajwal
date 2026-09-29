/** Gate row gate.md:18; spec.md §2.9 L10; docs/requirements.md:618; P8-T05 (A-6). Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createMigrationControlTotalService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors, seedOpenBatchSubject } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'

it('L10 refuses a control anchor without supplier/document and rejects an unknown key', async () => {
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l10')
  const controls = createMigrationControlTotalService()
  const key = sheet.rows[1]?.[0]
  const value = sheet.rows[1]?.[1]
  if (!key || !value) throw new Error('synthetic L10 control row is missing')
  await expectServiceError(
    () => controls.supply(batchId, [{ key, label_ar: 'إجمالي رصيد السلف', unit: 'money', control_value: value } as never], migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  const valid = await controls.supply(batchId, [{
    key,
    label_ar: 'إجمالي رصيد السلف',
    unit: 'money',
    control_value: value,
    supplied_by: 'Synthetic L10 customer controller',
    source_document_key: 'synthetic/l10/control-sheet.xlsx',
  }], migrationWriteContext(actors.entererId))
  expect(valid).toHaveLength(1)
  expect(valid[0]).toMatchObject({ key, supplied_by: 'Synthetic L10 customer controller', source_document_key: 'synthetic/l10/control-sheet.xlsx' })
  const unknownKeyError = await expectServiceError(
    () => controls.supply(batchId, [{ key: 'unknown_anchor', label_ar: 'مرساة اصطناعية', unit: 'count', control_value: '1.0000', supplied_by: 'Synthetic workbook', source_document_key: 'synthetic/l10.xlsx' }], migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect(JSON.stringify((unknownKeyError as { details?: unknown }).details)).toContain('unknown_anchor')
})
