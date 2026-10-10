import { clickAndWaitForApi } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// Domain tabs and most fields retain their Arabic text fallbacks; the create dialog and
// settlement sign control have stable app IDs for the shared action.

export async function readLookup(page: ActionPage, input: { domain: string; label: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'readLookup', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createLookup(page: ActionPage, input: {
  domain: string; label: string; nameLabel: string; code: string; nameAr: string; nameEn?: string; sign?: '1' | '-1'
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'createLookup', opts, async () => {
    if (input.sign && input.domain !== 'settlement-categories') {
      throw new Error('A-6 sign is supported only for settlement categories.')
    }
    await page.getByRole('button', { name: input.label, exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const dialog = page.getByTestId('dialog-a6-create').or(page.getByRole('dialog')).first()
    await dialog.waitFor({ state: 'visible' })
    const field = (testId: string, label: string) => dialog.getByTestId(testId).or(
      dialog.locator('label').filter({ hasText: label }).last().locator('xpath=..').locator('input, select, textarea').first(),
    ).first()
    await field('a6-lookup-name', input.nameLabel).fill(input.nameAr)
    await field('a6-lookup-code', 'الرمز').fill(input.code)
    if (input.nameEn) await field('a6-lookup-name-en', 'التسمية بالإنجليزية').fill(input.nameEn)
    if (input.sign) {
      const sign = dialog.getByTestId('a6-settlement-sign').or(dialog.getByLabel('اتجاه السطر', { exact: true })).first()
      await sign.selectOption(input.sign)
    }
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ', exact: true }), { page, method: 'POST', urlPattern: `/api/lookups/${input.domain}` })
  })
}
