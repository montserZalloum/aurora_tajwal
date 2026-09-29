/** Gate row gate.md:18; spec.md §2.9 L8; docs/requirements.md:616; P8-T06. Synthetic XLSX only. */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { parsePasteCell } from '../../../src/surfaces/migration/paste/parsers.js'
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

it.each(['\u200f', '\u200e', '\u200b', '\u200d', '\ufeff'])(
  'rejects Unicode format control %s from identifier text', (control) => {
    expect(() => parsePasteCell('voucher_no', 'text', `V${control}١٢`, 'advance_plan')).toThrow(/format-control/)
  },
)

it('normalizes Arabic digits in identifier references and warns while cleaning informational text', () => {
  for (const field of ['job_number', 'voucher_no', 'ss_number', 'hold_reason_code_id', 'leave_type_id', 'employment_contract_id', 'source_ref']) {
    const unit = field === 'job_number' ? 'identifier' : field === 'voucher_no' || field === 'ss_number' || field === 'source_ref' ? 'text' : 'identifier'
    expect(parsePasteCell(field, unit, 'رقم١٢٣', 'advance_plan')?.value).toBe('رقم123')
  }
  const cleaned = parsePasteCell('person_name', 'text', 'اسم\u200f\u00a0الموظف', 'hire_date')
  expect(cleaned?.value).toBe('اسم الموظف')
  expect(cleaned?.warnings).toHaveLength(2)
})
