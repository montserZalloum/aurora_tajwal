/** Gate row gate.md:18; spec.md §2.9 L2; docs/requirements.md:610; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { isSheetTotalLabel } from '../../../src/surfaces/migration/paste/parsers.js'
import { migrationWriteContext, seedMigrationActors, seedOpenBatchSubject, tableCount } from '../../fixtures/p8/migration-fixtures.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it.each(['الإجمالي', 'إجمالي', 'اجمالي', 'مجموع', 'المجموع الكلي', 'الإجمالي العام'])(
  'recognizes Arabic total label %s after alef folding', (label) => {
    expect(isSheetTotalLabel(label)).toBe(true)
  },
)

it('L2 ignores and records subtotal and grand-total rows, separating unresolved source values', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('l02')
  expect(sheet.rows[3]?.[2]).toBe('7.50')
  const diff = await createOpeningBalancePasteService().diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(diff.computed_totals.amount).toEqual({ value: '30.00', unit: 'JOD' })
  expect(diff.unattributed_totals.amount).toEqual({ value: '7.50', unit: 'JOD' })
  expect(diff.sheet_totals_ignored).toEqual([
    expect.objectContaining({ row_number: 5, label_columns: ['B'], raw_text: 'مجموع فرعي', totals: { amount: { value: '30.00', unit: 'JOD' } }, errors: [] }),
    expect.objectContaining({ row_number: 6, label_columns: ['A'], raw_text: 'الإجمالي العام', totals: { amount: { value: '42368.42', unit: 'JOD' } }, errors: [] }),
  ])
  expect(diff.rows).toHaveLength(3)
  expect(diff.rows[2]?.values.job_number).toEqual({ value: 'SYNTH-NOT-FOUND', unit: 'identifier' })
  expect(diff.rows[2]?.errors.join(' ')).toContain('active person')
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
})
