import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { businessRow, byTestIdOrText, choose, onScreen, readTable, withEvidence } from './_ui.js'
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

async function a1ClientRow(page: ActionPage, clientName: string): Promise<Locator> {
  const rows = page.getByTestId('a1-row').filter({ hasText: clientName })
  const count = await rows.count()
  if (count === 1) return businessRow(page, 'a1-row', clientName)
  if (count > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `Could not identify one A-1 client row for ${clientName}.`)
  const fallback = page.getByRole('row').filter({ hasText: clientName })
  const fallbackCount = await fallback.count()
  if (fallbackCount !== 1) {
    throw new HarnessError(fallbackCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-1 client row for ${clientName}.`)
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

export async function createClient(page: ActionPage, input: { nameAr: string; nameEn?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createClient', opts, async () => {
    await byTestIdOrText(page, 'a1-add-client', 'button', 'عميل جديد').click()
    const dialog = a1Modal(page, 'dialog-a1-client', 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    await a1Control(dialog, 'a1-client-name-ar', 'الاسم بالعربية').fill(input.nameAr)
    if (input.nameEn) await a1Control(dialog, 'a1-client-name-en', 'الاسم بالإنجليزية').fill(input.nameEn)
    const result = await clickAndWaitForApi(byTestIdOrText(dialog.page(), 'a1-save-client', 'button', 'حفظ العميل'), {
      page, method: 'POST', urlPattern: '/api/clients',
    })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Opens A-1's create form and reports its visible field labels without entering data. */
export async function inspectClientCreateForm(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'inspectClientCreateForm', opts, async () => {
    await byTestIdOrText(page, 'a1-add-client', 'button', 'عميل جديد').click()
    const dialog = a1Modal(page, 'dialog-a1-client', 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    const labels = (await dialog.locator('label').allTextContents()).map(label => label.trim())
    const codeControlCount = await dialog.getByTestId('a1-client-code').count()
    return { labels, codeControlCount, dialogText: (await dialog.innerText()).trim() }
  })
}

/** Expected live-name refusal; leaves the form open so its visible Arabic response is captured. */
export async function probeDuplicateClientName(page: ActionPage, input: { nameAr: string; nameEn?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'probeDuplicateClientName', opts, async () => {
    await byTestIdOrText(page, 'a1-add-client', 'button', 'عميل جديد').click()
    const dialog = a1Modal(page, 'dialog-a1-client', 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    await a1Control(dialog, 'a1-client-name-ar', 'الاسم بالعربية').fill(input.nameAr)
    if (input.nameEn) await a1Control(dialog, 'a1-client-name-en', 'الاسم بالإنجليزية').fill(input.nameEn)
    const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/clients')
    await byTestIdOrText(dialog.page(), 'a1-save-client', 'button', 'حفظ العميل').click()
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    return { status: response.status(), payload, dialogText: (await dialog.innerText()).trim() }
  })
}

/** Closes the create form after an inspection or expected duplicate refusal. */
export async function cancelClientCreateForm(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return withEvidence(page, opts, { screen: 'A-1', name: 'cancelClientCreateForm', expected: 'A-1 client create form closed' }, async () => {
    const dialog = a1Modal(page, 'dialog-a1-client', 'عميل جديد')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    return { closed: true }
  })
}

export async function archiveClient(page: ActionPage, input: { name: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'archiveClient', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.name)
    const row = await a1ClientRow(page, input.name)
    const clientId = await row.getAttribute('data-row-key')
    if (!clientId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-1 client row has no key for ${input.name}.`)
    await row.click()
    await page.getByTestId('a1-archive-client').or(page.getByRole('button', { name: 'أرشفة', exact: true })).first().click()
    const dialog = page.getByTestId('dialog-a1-archive-client')
      .or(page.getByRole('dialog').filter({ hasText: `أرشفة العميل — ${input.name}` }).last()).first()
    await dialog.waitFor({ state: 'visible' })
    const result = await clickAndWaitForApi(dialog.getByTestId('a1-confirm-archive').or(dialog.getByRole('button', { name: 'تأكيد', exact: true })).first(), {
      page, method: 'POST', urlPattern: `/api/clients/${clientId}/archive`,
    })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

export async function readContractTimeline(page: ActionPage, input: { clientName: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'readContractTimeline', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.clientName)
    const row = await a1ClientRow(page, input.clientName)
    await row.click()
    const timeline = page.getByTestId('a1-contract-timeline')
    await timeline.waitFor({ state: 'visible' })
    return (await timeline.innerText()).trim()
  })
}

export async function createCommercialContract(page: ActionPage, input: {
  clientName: string; contractNumber?: string; validFrom: string; validTo?: string; priceList?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContract', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.clientName)
    const row = await a1ClientRow(page, input.clientName)
    await row.click()
    await byTestIdOrText(page, 'a1-create-contract', 'button', 'إنشاء عقد').click()
    const dialog = a1Modal(page, 'dialog-a1-contract', 'إنشاء عقد')
    await dialog.waitFor({ state: 'visible' })
    if (input.contractNumber) await a1Control(dialog, 'a1-contract-code', 'رقم العقد').fill(input.contractNumber)
    await a1Control(dialog, 'a1-contract-valid-from', 'ساري من تاريخ').fill(input.validFrom)
    if (input.validTo) await a1Control(dialog, 'a1-contract-valid-to', 'حتى تاريخ').fill(input.validTo)
    if (input.priceList) await choose(a1Control(dialog, 'a1-contract-price-list', 'قائمة الأسعار'), input.priceList)
    const result = await clickAndWaitForApi(byTestIdOrText(dialog.page(), 'a1-save-contract', 'button', 'حفظ العقد'), {
      page, method: 'POST', urlPattern: '/api/commercial-contracts',
    })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Create a dated successor for an already-started commercial contract. `priceListName`
 *  is a business label shown in the searchable option hint; the action resolves its visible
 *  option and never needs the internal list id from the scenario. */
export async function createCommercialContractSuccessor(page: ActionPage, input: {
  clientName: string; contractNumber: string; effectiveFrom: string; validTo?: string; priceListName?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-1', 'createCommercialContractSuccessor', opts, async () => {
    const search = page.getByTestId('a1-client-search')
    if (await search.count()) await search.fill(input.clientName)
    const clientRow = await a1ClientRow(page, input.clientName)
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

    const result = await clickAndWaitForApi(modal.getByTestId('a1-save-successor')
      .or(modal.getByRole('button', { name: 'حفظ', exact: true })).first(), {
      page, method: 'POST', urlPattern: /\/api\/commercial-contracts\/[^/]+\/successor$/,
    })
    await modal.waitFor({ state: 'hidden' })
    return result
  })
}
