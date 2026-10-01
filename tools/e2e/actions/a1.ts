import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { businessRow, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readClients(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'readClients', opts, async () => {
    await page.getByTestId('a1-add-client').waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createClient(page: ActionPage, input: { code: string; nameAr: string; nameEn?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createClient', opts, async () => {
    await page.getByTestId('a1-add-client').click()
    const dialog = page.getByTestId('dialog-a1-client')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a1-client-code').fill(input.code)
    await dialog.getByTestId('a1-client-name-ar').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a1-client-name-en').fill(input.nameEn)
    return clickAndWaitForApi(dialog.getByTestId('a1-save-client'), { page, method: 'POST', urlPattern: '/api/clients' })
  })
}

export async function createCommercialContract(page: ActionPage, input: {
  clientCode: string; code: string; validFrom: string; validTo?: string; priceList?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContract', opts, async () => {
    await page.getByTestId('a1-client-search').fill(input.clientCode)
    const row = await businessRow(page, 'a1-row', input.clientCode)
    await row.click()
    await page.getByTestId('a1-create-contract').click()
    const dialog = page.getByTestId('dialog-a1-contract')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a1-contract-code').fill(input.code)
    await dialog.getByTestId('a1-contract-valid-from').fill(input.validFrom)
    if (input.validTo) await dialog.getByTestId('a1-contract-valid-to').fill(input.validTo)
    if (input.priceList) {
      const picker = dialog.getByTestId('a1-contract-price-list').locator('input[role="combobox"]')
      await picker.fill(input.priceList)
      const options = dialog.getByRole('option').filter({ hasText: input.priceList })
      const count = await options.count()
      if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-1 price list option for ${input.priceList}.`)
      await options.click()
    }
    return clickAndWaitForApi(dialog.getByTestId('a1-save-contract'), { page, method: 'POST', urlPattern: '/api/commercial-contracts' })
  })
}
