import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { CORPUS_MANUAL_CELL_REASON, loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'
import { ownerPool } from '../../setup.js'

const OLD_SEEDED_NAME = 'خلية يدوية من ملف العميل — corpus_manual_cell'
const SEEDED_NAME = 'خلية يدوية من ملف العميل'

it('repairs only the untouched seeded manual-cell reason name', async () => {
  await loadPayrollReasonCodes()
  const pool = ownerPool()
  const migration = await readFile(
    new URL('../../../db/migrations/0852_corpus_manual_cell_reason_name.sql', import.meta.url),
    'utf8',
  )
  const seeded = await pool.query<{ id: string }>(
    `SELECT id FROM reason_code WHERE domain = 'payroll' AND code = $1`,
    [CORPUS_MANUAL_CELL_REASON],
  )
  const reasonId = seeded.rows[0]?.id
  if (!reasonId) throw new Error('manual-cell reason seed did not create RC-P04')

  await pool.query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [reasonId, OLD_SEEDED_NAME])
  await pool.query(migration)
  const repaired = await pool.query<{ name_ar: string }>(
    'SELECT name_ar FROM reason_code WHERE id = $1', [reasonId],
  )
  expect(repaired.rows[0]?.name_ar).toBe(SEEDED_NAME)

  const ownerName = 'اسم السبب الذي حرره مالك الكتالوج'
  await pool.query('UPDATE reason_code SET name_ar = $2 WHERE id = $1', [reasonId, ownerName])
  await pool.query(migration)
  const preserved = await pool.query<{ name_ar: string }>(
    'SELECT name_ar FROM reason_code WHERE id = $1', [reasonId],
  )
  expect(preserved.rows[0]?.name_ar).toBe(ownerName)
})
