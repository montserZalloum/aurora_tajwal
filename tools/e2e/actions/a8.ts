import { clickAndWaitForApi, ProductError } from '../index.js'
import { businessRow, choose, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function listHolidays(page: ActionPage, input: { year: number; archived?: 'active' | 'all' | 'archived' }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'listHolidays', opts, async () => {
    await page.getByTestId('a8-year').selectOption(String(input.year))
    if (input.archived) await page.getByTestId('a8-archive-filter').selectOption(input.archived === 'all' ? 'all' : input.archived === 'archived' ? 'archived' : 'active')
    await page.getByTestId('a8-row').first().waitFor({ state: 'visible' })
    return { year: input.year, rows: await readTable(page.locator('main table').first()) }
  })
}

export async function createHolidayCalendar(page: ActionPage, input: { year: number }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'createHolidayCalendar', opts, async () => {
    await page.getByTestId('a8-add-calendar').click()
    const form = page.getByTestId('dialog-new-calendar')
    await form.waitFor({ state: 'visible' })
    await form.getByTestId('a8-calendar-year').fill(String(input.year))
    const response = await clickAndWaitForApi(form.getByTestId('dialog-confirm'), { page, method: 'POST', urlPattern: '/api/holiday-calendars' })
    await page.locator(`[data-testid="a8-year"] option[value="${input.year}"]`).waitFor({ state: 'attached' })
    return response
  })
}

export async function addHoliday(page: ActionPage, input: { calendarYear: number; date: string; name: string; days?: number }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'addHoliday', opts, async () => {
    await page.getByTestId('a8-year').selectOption(String(input.calendarYear))
    await page.getByTestId('a8-add-holiday').click()
    const form = page.getByTestId('dialog-new-holiday')
    await form.waitFor({ state: 'visible' })
    await form.getByTestId('a8-holiday-date').fill(input.date)
    await form.getByTestId('a8-holiday-name').fill(input.name)
    if (input.days !== undefined) await form.getByTestId('a8-holiday-days').fill(String(input.days))
    return clickAndWaitForApi(form.getByTestId('dialog-confirm'), { page, method: 'POST', urlPattern: '/api/holidays' })
  })
}

export async function confirmHoliday(page: ActionPage, input: { holiday: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'confirmHoliday', opts, async () => {
    const row = page.locator('main table').first().getByTestId('a8-row').filter({ hasText: input.holiday }).first()
    await row.waitFor({ state: 'visible' })
    const response = clickAndWaitForApi(row.getByTestId('a8-confirm-holiday'), { page, method: 'POST', urlPattern: '/api/holidays/confirm' })
    return response
  })
}

export async function archiveHoliday(page: ActionPage, input: { holiday: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'archiveHoliday', opts, async () => {
    const row = await businessRow(page, 'a8-row', input.holiday)
    await row.getByTestId('a8-archive').click()
    const dialog = page.getByTestId('dialog-holiday-impact')
    await dialog.waitFor({ state: 'visible' })
    return clickAndWaitForApi(dialog.getByTestId('dialog-confirm'), { page, method: 'POST', urlPattern: /\/api\/holidays\/[^/]+\/archive$/ })
  })
}

export async function setClientRecognition(page: ActionPage, input: { holiday: string; client: string; recognised: boolean; billingTreatment?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'setClientRecognition', opts, async () => {
    // A-8 renders the same holiday in both the calendar and client matrix.
    const matrix = page.locator('main table').filter({ has: page.getByTestId('a8-recognition') }).first()
    const row = matrix.getByTestId('a8-row').filter({ hasText: input.holiday })
    await row.waitFor({ state: 'visible' })
    const checkbox = row.getByLabel(new RegExp(input.client)).and(row.getByTestId('a8-recognition')).first()
    if (!(await checkbox.count())) throw new Error(`A-8 recognition cell for ${input.client} is not visible for ${input.holiday}`)
    if ((await checkbox.isChecked()) !== input.recognised) {
      await clickAndWaitForApi(checkbox, { page, method: 'PUT', urlPattern: /\/api\/holidays\/[^/]+\/recognition$/ })
    }
    if (input.billingTreatment && input.recognised) {
      const select = row.getByLabel(new RegExp(input.client)).and(row.getByTestId('a8-billing-treatment')).first()
      const response = page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/holidays\/[^/]+\/recognition$/.test(new URL(r.url()).pathname))
      await choose(select, input.billingTreatment)
      const result = await response
      if (!result.ok()) throw new ProductError('API_NON_2XX', `A-8 recognition HTTP ${result.status()}`)
    }
    return { holiday: input.holiday, client: input.client, recognised: input.recognised }
  })
}
