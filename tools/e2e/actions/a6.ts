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
  domain: string; label: string; nameLabel: string; code?: string; nameAr: string; nameEn?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-6', 'createLookup', opts, async () => {
    await page.getByRole('button', { name: input.label, exact: true }).click()
    await page.getByRole('button', { name: 'إضافة عنصر', exact: true }).click()
    const dialog = page.getByRole('dialog').last()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByLabel(input.nameLabel, { exact: true }).fill(input.nameAr)
    if (input.code !== undefined) await dialog.getByLabel('الرمز', { exact: true }).fill(input.code)
    if (input.nameEn) await dialog.getByLabel('التسمية بالإنجليزية', { exact: true }).fill(input.nameEn)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ', exact: true }), { page, method: 'POST', urlPattern: `/api/lookups/${input.domain}` })
  })
}
