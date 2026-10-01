import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { businessRow, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readSites(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'readSites', opts, async () => {
    await page.getByTestId('a2-site-search').waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createSite(page: ActionPage, input: {
  client: string; code: string; nameAr: string; nameEn?: string; location?: string; profile?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'createSite', opts, async () => {
    await page.getByTestId('a2-add-site').click()
    const dialog = page.getByTestId('dialog-new-site')
    await dialog.waitFor({ state: 'visible' })
    const client = dialog.getByTestId('a2-client')
    const clientOptions = await client.locator('option').evaluateAll(options => options.map(option => ({
      value: (option as HTMLOptionElement).value,
      text: (option.textContent ?? '').trim(),
    })))
    const matchingClients = clientOptions.filter(option => option.text.split(' — ').some(part => part.trim() === input.client))
    if (matchingClients.length !== 1) {
      throw new HarnessError(matchingClients.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-2 client option for ${input.client}.`)
    }
    await client.selectOption(matchingClients[0]!.value)
    await dialog.getByTestId('a2-site-code').fill(input.code)
    await dialog.getByTestId('a2-site-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-site-name-en').fill(input.nameEn)
    if (input.location) await dialog.getByTestId('a2-site-location').fill(input.location)
    if (input.profile) {
      const profile = dialog.getByTestId('a2-site-profile')
      await profile.selectOption({ label: input.profile }).catch(() => profile.selectOption(input.profile!))
    }
    return clickAndWaitForApi(dialog.getByTestId('a2-save'), { page, method: 'POST', urlPattern: '/api/sites' })
  })
}

export async function readDepartments(page: ActionPage, input: { site: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'readDepartments', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    await businessRow(page, 'a2-row', input.site)
    const table = page.locator('main table').nth(1)
    return await table.count() ? readTable(table) : []
  })
}

export async function createDepartment(page: ActionPage, input: {
  site: string; code: string; nameAr: string; nameEn?: string; costCentre?: string; openedOn: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'createDepartment', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    const siteRow = await businessRow(page, 'a2-row', input.site)
    const siteId = await siteRow.getAttribute('data-row-key')
    if (!siteId) throw new Error(`A-2 site row has no key for ${input.site}`)
    await siteRow.click()
    await page.getByTestId('a2-departments').click()
    const dialog = page.getByTestId('dialog-new-department')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a2-department-code').fill(input.code)
    await dialog.getByTestId('a2-department-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-department-name-en').fill(input.nameEn)
    if (input.costCentre) await dialog.getByTestId('a2-cost-centre').fill(input.costCentre)
    await dialog.getByTestId('a2-department-open-date').fill(input.openedOn)
    return clickAndWaitForApi(dialog.getByTestId('a2-save'), { page, method: 'POST', urlPattern: '/api/departments' })
  })
}
