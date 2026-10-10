import { clickAndWaitForApi } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A-6 domain tabs and forms lack data-testids; Arabic tab/button/field names remain as
// fallbacks until app-side IDs are added (tracked in Run 03).

export async function readLookup(page: ActionPage, input: { domain: string; label: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'readLookup', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createLookup(page: ActionPage, input: {
  domain: string; label: string; nameLabel: string; code: string; nameAr: string; nameEn?: string; sign?: 1 | -1
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'createLookup', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const name = page.getByTestId('a6-create-name').or(page.getByLabel(input.nameLabel, { exact: true })).first()
    await name.waitFor({ state: 'visible' })
    await name.fill(input.nameAr)
    await page.getByTestId('a6-create-code').or(page.getByLabel('الرمز', { exact: true })).first().fill(input.code)
    if (input.nameEn) await page.getByTestId('a6-create-name-en').or(page.getByLabel('التسمية بالإنجليزية', { exact: true })).first().fill(input.nameEn)
    if (input.domain === 'settlement-categories' && input.sign !== undefined) {
      await page.getByTestId('a6-create-sign').or(page.getByLabel('اتجاه السطر', { exact: true })).first().selectOption(String(input.sign))
    }
    return clickAndWaitForApi(page.getByRole('button', { name: 'حفظ', exact: true }).last(), { page, method: 'POST', urlPattern: `/api/lookups/${input.domain}` })
  })
}
