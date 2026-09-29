/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:21 and manual workflow at :38.
 * Pins spec.md §2.9 and P8-RULINGS.md A-6/A-7; PD-163 Group L. The synthetic workbook
 * carries a reported total that must be surfaced as ignored metadata. Owed by P8-T06.
 */
import { expect, it } from 'vitest'
import { createOpeningBalancePasteService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors, seedOpenBatchSubject, tableCount } from '../../fixtures/p8/migration-fixtures.js'
import { ownerPool } from '../../setup.js'
import { readMigrationLSheet } from '../../fixtures/p8/migration-l-sheets.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('diff stores errors and ignored sheet totals, creates no plans, and apply skips errors exactly once', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('e09-advance')
  const paste = createOpeningBalancePasteService()
  const diff = await paste.diff(batchId, sheet.request, migrationWriteContext(actors.entererId))
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
  expect(diff.rows).toHaveLength(2)
  expect(diff.rows.filter((row) => row.errors.length > 0)).toHaveLength(1)
  expect(diff.rows.filter((row) => row.warnings.length > 0)).toHaveLength(1)
  expect(diff.rows.flatMap((row) => row.errors).join(' ')).toContain('G3')
  // W3-10 — every finding also carries a stable code (aligned with the prose arrays).
  expect(diff.rows.flatMap((row) => row.error_codes ?? []).map((finding) => finding.code)).toContain('PASTE_PARSE_ERROR')
  expect(diff.rows.flatMap((row) => row.warning_codes ?? []).map((finding) => finding.code)).toContain('PASTE_NAME_MISMATCH')
  expect(diff.computed_totals.amount).toEqual({ value: '1200.0000', unit: 'JOD' })
  expect(diff.sheet_totals_ignored).toEqual([
    expect.objectContaining({
      row_number: 4,
      label_columns: ['A'],
      totals: { amount: { value: '1150.0000', unit: 'JOD' } },
      errors: [],
    }),
  ])
  expect(await tableCount('SELECT count(*) FROM opening_balance_paste_diff WHERE id = $1 AND rows IS NOT NULL', [diff.diff_id])).toBe(1)
  const applied = await paste.apply(diff.diff_id, {}, migrationWriteContext(actors.verifierId))
  expect(applied.applied_plan_count).toBe(1)
  expect(applied.skipped).toHaveLength(1)
  expect(applied.skipped[0]).toEqual(expect.objectContaining({ row_number: 3, errors: expect.arrayContaining([expect.stringContaining('G3')]) }))
  const applyAudit = await ownerPool().query<{ after: Record<string, unknown> }>(
    `SELECT after FROM audit_event
      WHERE entity_type = 'opening_balance_paste_diff' AND entity_id = $1 AND action = 'apply'
      ORDER BY at DESC LIMIT 1`,
    [diff.diff_id],
  )
  expect(applyAudit.rows[0]?.after['skipped']).toEqual(applied.skipped)
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(1)
  expect(await tableCount(
    'SELECT count(*) FROM opening_balance_paste_diff WHERE id = $1 AND applied_by = $2 AND applied_at IS NOT NULL',
    [diff.diff_id, actors.verifierId],
  )).toBe(1)
  await expectServiceError(() => paste.apply(diff.diff_id, {}, migrationWriteContext(actors.entererId)), { status: 409, code: 'PasteDiffAlreadyApplied' })
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(1)
  expect(world.planInputs.filter((row) => row.kind === 'advance_plan')).toHaveLength(12)
})

it('marks every repeated A-16/voucher row as a skipped paste row', async () => {
  await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchId = await seedOpenBatchSubject(actors.entererId)
  const sheet = await readMigrationLSheet('e09-advance')
  const sourceRow = sheet.rows[1]
  expect(sourceRow).toBeDefined()
  const paste = createOpeningBalancePasteService()
  const diff = await paste.diff(batchId, {
    ...sheet.request,
    rows: [sourceRow ?? [], sourceRow ?? []],
  }, migrationWriteContext(actors.entererId))
  expect(diff.rows).toHaveLength(2)
  expect(diff.rows.every((row) => row.errors.some((error) => /voucher_no.*more than once/.test(error)))).toBe(true)
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1', [batchId])).toBe(0)
  const applied = await paste.apply(diff.diff_id, {}, migrationWriteContext(actors.verifierId))
  expect(applied).toMatchObject({ applied_plan_count: 0 })
  expect(applied.skipped).toHaveLength(2)
  expect(applied.skipped.map((row) => row.row_number)).toEqual([1, 2])
})
