import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { businessRow, byTestIdOrText, choose, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

function a1Modal(page: ActionPage, testId: string, heading: string): Locator {
  const preferred = page.getByTestId(testId)
  const fallback = page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: heading }).last()
  return preferred.or(fallback).first()
}

function a1Control(container: ActionPage | Locator, testId: string, label: string): Locator {
  const preferred = container.getByTestId(testId)
  const fallback = container.locator('label').filter({ hasText: label }).first()
    .locator('xpath=..').locator('input, select, textarea').first()
  return preferred.or(fallback).first()
}

async function a1ClientRow(page: ActionPage, clientCode: string): Promise<Locator> {
  const rows = page.getByTestId('a1-row').filter({ hasText: clientCode })
  const count = await rows.count()
  if (count === 1) return businessRow(page, 'a1-row', clientCode)
  if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `Could not identify one A-1 client row for ${clientCode}.`)
  const fallback = page.getByRole('row').filter({ hasText: clientCode })
  const fallbackCount = await fallback.count()
  if (fallbackCount !== 1) {
    throw new HarnessError(fallbackCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-1 client row for ${clientCode}.`)
  }
  return fallback.first()
}

export async function readClients(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'readClients', opts, async () => {
    await byTestIdOrText(page, 'a1-add-client', 'button', 'عميل جديد').waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createClient(page: ActionPage, input: { code: string; nameAr: string; nameEn?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createClient', opts, async () => {
    await byTestIdOrText(page, 'a1-add-client', 'button', 'عميل جديد').click()
    const dialog = a1Modal(page, 'dialog-a1-client', 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    await a1Control(dialog, 'a1-client-code', 'الرمز').fill(input.code)
    await a1Control(dialog, 'a1-client-name-ar', 'الاسم بالعربية').fill(input.nameAr)
    if (input.nameEn) await a1Control(dialog, 'a1-client-name-en', 'الاسم بالإنجليزية').fill(input.nameEn)
    return clickAndWaitForApi(byTestIdOrText(dialog.page(), 'a1-save-client', 'button', 'حفظ العميل'), {
      page, method: 'POST', urlPattern: '/api/clients',
    })
  })
}

export async function createCommercialContract(page: ActionPage, input: {
  clientCode: string; contractNumber?: string; validFrom: string; validTo?: string; priceList?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContract', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.clientCode)
    const row = await a1ClientRow(page, input.clientCode)
    await row.click()
    await byTestIdOrText(page, 'a1-create-contract', 'button', 'إنشاء عقد').click()
    const dialog = a1Modal(page, 'dialog-a1-contract', 'إنشاء عقد')
    await dialog.waitFor({ state: 'visible' })
    if (input.contractNumber) await a1Control(dialog, 'a1-contract-code', 'رقم العقد').fill(input.contractNumber)
    await a1Control(dialog, 'a1-contract-valid-from', 'ساري من تاريخ').fill(input.validFrom)
    if (input.validTo) await a1Control(dialog, 'a1-contract-valid-to', 'حتى تاريخ').fill(input.validTo)
    if (input.priceList) await choose(a1Control(dialog, 'a1-contract-price-list', 'قائمة الأسعار'), input.priceList)
    return clickAndWaitForApi(byTestIdOrText(dialog.page(), 'a1-save-contract', 'button', 'حفظ العقد'), {
      page, method: 'POST', urlPattern: '/api/commercial-contracts',
    })
  })
}

/** Create a dated successor for an already-started commercial contract. `priceListName`
 *  is a business label shown in the searchable option hint; the action resolves its visible
 *  option and never needs the internal list id from the scenario. */
export async function createCommercialContractSuccessor(page: ActionPage, input: {
  clientCode: string; contractNumber: string; effectiveFrom: string; validTo?: string; priceListName?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContractSuccessor', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.clientCode)
    const clientRow = await a1ClientRow(page, input.clientCode)
    await clientRow.click()

    const contractLabel = page.getByText(input.contractNumber, { exact: true }).first()
    await contractLabel.waitFor({ state: 'visible' })
    await byTestIdOrText(page, 'a1-create-successor', 'button', 'إصدار جديد للعقد').click()
    const modal = page.getByTestId('dialog-a1-successor')
      .or(page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'إصدار جديد للعقد' }).last()).first()
    await modal.waitFor({ state: 'visible' })

    const effectiveFrom = a1Control(modal, 'a1-successor-effective-from', 'ساري اعتباراً من')
    await effectiveFrom.fill(input.effectiveFrom)
    if (input.validTo) await a1Control(modal, 'a1-contract-valid-to', 'حتى تاريخ').fill(input.validTo)
    if (input.priceListName) {
      const picker = a1Control(modal, 'a1-contract-price-list', 'قائمة الأسعار')
      const combo = picker.locator('input[role="combobox"]').first()
      await combo.fill(input.priceListName)
      const options = picker.getByRole('option').filter({ hasText: input.priceListName })
      await options.first().waitFor({ state: 'visible' })
      const optionCount = await options.count()
      if (optionCount !== 1) {
        throw new HarnessError(optionCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-1 price-list option for ${input.priceListName}.`)
      }
      await options.first().click()
    }

    return clickAndWaitForApi(modal.getByTestId('a1-save-successor')
      .or(modal.getByRole('button', { name: 'حفظ', exact: true })).first(), {
      page, method: 'POST', urlPattern: /\/api\/commercial-contracts\/[^/]+\/successor$/,
    })
  })
}
