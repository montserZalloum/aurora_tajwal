import { clickAndWaitForApi } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A-1 does not yet render data-testids; Arabic accessible labels and action names are
// intentional fallbacks until app-side IDs are added (tracked in Run 03).
// The shared Modal component also lacks role="dialog" on this screen, so scope to its
// visible overlay and Arabic heading instead of waiting for a role the page does not expose.
function a1Modal(page: ActionPage, heading: string) {
  return page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: heading }).last()
}

// A-1's Field component renders visible Arabic labels without htmlFor/id linkage.
// Keep the text-based fallback scoped to the matching field's sibling control.
function a1Control(modal: ReturnType<typeof a1Modal>, label: string) {
  return modal.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input, select, textarea').first()
}

export async function readClients(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'readClients', opts, async () => {
    await page.getByRole('button', { name: 'عميل جديد', exact: true }).waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createClient(page: ActionPage, input: { code: string; nameAr: string; nameEn?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createClient', opts, async () => {
    await page.getByRole('button', { name: 'عميل جديد', exact: true }).click()
    const dialog = a1Modal(page, 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    await a1Control(dialog, 'الرمز').fill(input.code)
    await a1Control(dialog, 'الاسم بالعربية').fill(input.nameAr)
    if (input.nameEn) await a1Control(dialog, 'الاسم بالإنجليزية').fill(input.nameEn)
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ العميل', exact: true }), { page, method: 'POST', urlPattern: '/api/clients' })
  })
}

export async function createCommercialContract(page: ActionPage, input: {
  clientCode: string; code: string; validFrom: string; validTo?: string; priceList?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContract', opts, async () => {
    const row = page.getByRole('row').filter({ hasText: input.clientCode }).first()
    await row.waitFor({ state: 'visible' })
    await row.click()
    await page.getByRole('button', { name: 'إنشاء عقد', exact: true }).click()
    const dialog = a1Modal(page, 'إنشاء عقد')
    await dialog.waitFor({ state: 'visible' })
    await a1Control(dialog, 'رقم العقد').fill(input.code)
    await a1Control(dialog, 'ساري من تاريخ').fill(input.validFrom)
    if (input.validTo) await a1Control(dialog, 'حتى تاريخ').fill(input.validTo)
    if (input.priceList) await a1Control(dialog, 'قائمة الأسعار').selectOption({ label: input.priceList })
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ العقد', exact: true }), { page, method: 'POST', urlPattern: '/api/commercial-contracts' })
  })
}
