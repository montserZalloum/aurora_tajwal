import { clickAndWaitForApi } from '../act.js'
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
  client: string; nameAr: string; nameEn?: string; location?: string; profile?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'createSite', opts, async () => {
    await page.getByTestId('a2-add-site').click()
    const dialog = page.getByTestId('dialog-new-site')
    await dialog.waitFor({ state: 'visible' })
    const visibleLabels = await dialog.locator('label').allInnerTexts()
    const codeFieldCount = await dialog.locator('label').filter({ hasText: /رمز|كود|code/i }).count()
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
    await dialog.getByTestId('a2-site-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-site-name-en').fill(input.nameEn)
    if (input.location) await dialog.getByTestId('a2-site-location').fill(input.location)
    if (input.profile) {
      const profile = dialog.getByTestId('a2-site-profile')
      await profile.selectOption({ label: input.profile }).catch(() => profile.selectOption(input.profile!))
    }
    const response = await clickAndWaitForApi(dialog.getByTestId('a2-save'), { page, method: 'POST', urlPattern: '/api/sites' })
    return { ...response, form: { visibleLabels, codeFieldCount } }
  })
}

/** Expected same-client site-name refusal; returns the server payload and the field-level message. */
export async function probeDuplicateSiteName(page: ActionPage, input: {
  client: string; nameAr: string; nameEn?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'probeDuplicateSiteName', opts, async () => {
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
    await dialog.getByTestId('a2-site-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-site-name-en').fill(input.nameEn)
    const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/sites')
    await dialog.getByTestId('a2-save').click()
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    const field = dialog.getByTestId('a2-site-name-field')
    const fieldError = field.locator('span.text-red-600').first()
    await fieldError.waitFor({ state: 'visible' })
    return { status: response.status(), payload, fieldText: (await field.innerText()).trim() }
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
  site: string; nameAr: string; nameEn?: string; costCentre?: string; openedOn: string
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
    await dialog.getByTestId('a2-department-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-department-name-en').fill(input.nameEn)
    if (input.costCentre) await dialog.getByTestId('a2-cost-centre').fill(input.costCentre)
    await dialog.getByTestId('a2-department-open-date').fill(input.openedOn)
    const result = await clickAndWaitForApi(dialog.getByTestId('a2-save'), { page, method: 'POST', urlPattern: '/api/departments' })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

export async function closeDepartment(page: ActionPage, input: {
  site: string; department: string; closedOn: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'closeDepartment', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    const siteRow = await businessRow(page, 'a2-row', input.site)
    await siteRow.click()
    const rows = page.locator('main table').nth(1).getByTestId('a2-row').filter({ hasText: input.department })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one active A-2 department row for ${input.department}.`)
    await rows.first().click()
    await page.getByTestId('a2-close-department').click()
    const dialog = page.getByTestId('dialog-close-department')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a2-department-close-date').fill(input.closedOn)
    await dialog.getByTestId('a2-department-close-reason').fill(input.reason)
    const departmentId = await rows.first().getAttribute('data-row-key')
    if (!departmentId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-2 department row has no key for ${input.department}.`)
    const result = await clickAndWaitForApi(dialog.getByTestId('a2-save'), {
      page, method: 'POST', urlPattern: new RegExp(`/api/departments/${departmentId}/close$`),
    })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Expected duplicate-name refusal through the create dialog; returns the server and inline error evidence. */
export async function probeDuplicateDepartmentName(page: ActionPage, input: {
  site: string; nameAr: string; openedOn: string; nameEn?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'probeDuplicateDepartmentName', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    const siteRow = await businessRow(page, 'a2-row', input.site)
    await siteRow.click()
    await page.getByTestId('a2-departments').click()
    const dialog = page.getByTestId('dialog-new-department')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a2-department-name').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a2-department-name-en').fill(input.nameEn)
    await dialog.getByTestId('a2-department-open-date').fill(input.openedOn)
    const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/departments')
    await dialog.getByTestId('a2-save').click()
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    const inline = page.getByTestId('a2-error').or(dialog.getByText('تعذّر فتح القسم', { exact: true }).locator('xpath=..')).first()
    await inline.waitFor({ state: 'visible' })
    return { status: response.status(), payload, inlineText: (await inline.innerText()).trim() }
  })
}

export async function reopenDepartment(page: ActionPage, input: {
  site: string; department: string; closedOn: string; openedOn: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'reopenDepartment', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    const siteRow = await businessRow(page, 'a2-row', input.site)
    await siteRow.click()
    await page.getByTestId('a2-status-all').click()
    const displayedClosedOn = input.closedOn.split('-').toReversed().join('/')
    const rows = page.locator('main table').nth(1).getByTestId('a2-row')
    let row = rows.filter({ hasText: input.department }).filter({ hasText: displayedClosedOn })
    if (await row.count() !== 1) {
      row = rows.filter({ hasText: input.department }).filter({ hasText: input.closedOn })
    }
    const rowKey = await row.getAttribute('data-row-key')
    if (!rowKey) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify the closed A-2 row for ${input.department} ending ${displayedClosedOn}.`)
    await row.click()
    await page.getByTestId('a2-department-reopen').click()
    const dialog = page.getByTestId('dialog-department-reopen')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a2-department-reopen-date').fill(input.openedOn)
    const result = await clickAndWaitForApi(dialog.getByTestId('a2-department-reopen-save'), { page, method: 'POST', urlPattern: '/api/departments' })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Direct negative probe for the server invariant; the screen only offers «إعادة فتح» on a closed row. */
export async function probeDirectReopenOpenDepartment(page: ActionPage, input: {
  site: string; department: string; openedOn: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-2', 'probeDirectReopenOpenDepartment', opts, async () => {
    await page.getByTestId('a2-site-search').fill(input.site)
    const siteRow = await businessRow(page, 'a2-row', input.site)
    const siteId = await siteRow.getAttribute('data-row-key')
    if (!siteId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-2 site row has no key for ${input.site}.`)
    await siteRow.click()
    const rows = page.locator('main table').nth(1).getByTestId('a2-row').filter({ hasText: input.department })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one open A-2 department row for ${input.department}.`)
    const departmentId = await rows.first().getAttribute('data-row-key')
    if (!departmentId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-2 department row has no key for ${input.department}.`)
    const response = await page.evaluate(async (body) => {
      const result = await fetch('/api/departments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: result.status, payload: await result.json().catch(() => null) }
    }, {
      site_id: siteId,
      name_ar: input.department,
      name_en: null,
      opened_on: input.openedOn,
      reopens_department_id: departmentId,
      outside_base_contract: false,
      price_list_override_id: null,
      cost_centre: null,
    })
    return response
  })
}
