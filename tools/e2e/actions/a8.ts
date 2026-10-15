import { clickAndWaitForApi, ProductError } from '../index.js'
import { HarnessError } from '../errors.js'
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
    const dayCount = input.days ?? 1
    if (!Number.isInteger(dayCount) || dayCount < 1 || dayCount > 31) {
      throw new HarnessError('CONFIGURATION', 'A-8 holiday blocks must contain between 1 and 31 calendar days.')
    }
    const [year, month, day] = input.date.split('-').map(Number)
    if (!year || !month || !day || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      throw new HarnessError('CONFIGURATION', `A-8 holiday block start is not an ISO date: ${input.date}.`)
    }
    const start = new Date(Date.UTC(year, month - 1, day))
    const dates = Array.from({ length: dayCount }, (_, offset) => {
      const date = new Date(start)
      date.setUTCDate(start.getUTCDate() + offset)
      return date.toISOString().slice(0, 10)
    })
    await page.getByTestId('a8-year').selectOption(String(input.calendarYear))
    await page.getByTestId('a8-add-holiday').click()
    const form = page.getByTestId('dialog-new-holiday')
    await form.waitFor({ state: 'visible' })
    await form.getByTestId('a8-holiday-date').fill(input.date)
    await form.getByTestId('a8-holiday-name').fill(input.name)
    await form.getByTestId('a8-holiday-days').fill(String(dayCount))

    // A-8 saves a multi-day block as one POST per civil date. Waiting for the first
    // response returns while the form is still sending the rest of the block.
    const responses = new Map<string, number>()
    const responseListener = (response: import('playwright-core').Response) => {
      const url = new URL(response.url())
      if (response.request().method() !== 'POST' || url.pathname !== '/api/holidays') return
      try {
        const body = response.request().postDataJSON() as { date?: unknown }
        if (typeof body?.date === 'string') responses.set(body.date, response.status())
      } catch {
        // Non-JSON A-8 responses are not one of this block's holiday rows.
      }
    }
    page.on('response', responseListener)
    try {
      const first = await clickAndWaitForApi(form.getByTestId('dialog-confirm'), { page, method: 'POST', urlPattern: '/api/holidays' })
      responses.set(dates[0]!, first.status)
      for (const date of dates) {
        if (!responses.has(date)) {
          const rowResponse = await page.waitForResponse((response) => {
            if (response.request().method() !== 'POST' || new URL(response.url()).pathname !== '/api/holidays') return false
            try {
              const body = response.request().postDataJSON() as { date?: unknown }
              return body?.date === date
            } catch {
              return false
            }
          })
          responses.set(date, rowResponse.status())
        }
        const status = responses.get(date)
        if (status === undefined || status < 200 || status >= 300) {
          throw new ProductError('API_NON_2XX', `A-8 holiday block row ${date} returned HTTP ${String(status)}.`)
        }
      }
      await form.waitFor({ state: 'hidden' })
      return { ...first, holidayDates: dates, dayCount }
    } finally {
      page.off('response', responseListener)
    }
  })
}

export async function confirmHoliday(page: ActionPage, input: { holiday?: string; holidayId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'confirmHoliday', opts, async () => {
    const key = input.holidayId ?? input.holiday
    if (!key) throw new HarnessError('CONFIGURATION', 'A-8 confirmHoliday requires a holiday name or exact holiday row id.')
    const row = input.holidayId
      ? await holidayRowById(page, input.holidayId)
      : page.locator('main table').first().getByTestId('a8-row').filter({ hasText: key }).first()
    await row.waitFor({ state: 'visible' })
    // Prefer the row's block-confirm action. Some screen versions expose only the
    // selected-holidays toolbar, so retain an exact-row selection fallback.
    const rowConfirm = row.getByTestId('a8-confirm-holiday')
    const rowConfirmCount = await rowConfirm.count()
    if (rowConfirmCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'A-8 holiday row exposes more than one block-confirm action.')
    if (rowConfirmCount === 1) return clickAndWaitForApi(rowConfirm, { page, method: 'POST', urlPattern: '/api/holidays/confirm' })
    const selection = row.getByTestId('a8-select-holiday')
    const selectionCount = await selection.count()
    if (selectionCount !== 1) throw new HarnessError(selectionCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', 'A-8 holiday row does not expose one block-selection checkbox.')
    if (!(await selection.isChecked())) await selection.check()
    const confirm = page.getByTestId('a8-confirm-selected')
    await confirm.waitFor({ state: 'visible' })
    const response = clickAndWaitForApi(confirm, { page, method: 'POST', urlPattern: '/api/holidays/confirm' })
    return response
  })
}

async function holidayRowById(page: ActionPage, holidayId: string) {
  const table = page.locator('main table').first()
  const selector = `[data-testid="a8-row"][data-row-key="${holidayId.replaceAll('"', '\\"')}"]`
  const row = () => table.locator(selector).first()
  const pager = page.getByTestId('a8-pager')
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    if (await row().count()) return row()
    const next = pager.getByTestId('a8-pager-next')
    if (!(await next.count()) || await next.isDisabled()) break
    const listRead = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'GET' && url.pathname === '/api/holidays' && url.searchParams.has('page')
    })
    await next.click()
    await listRead
  }
  throw new HarnessError('SELECTOR_NOT_FOUND', `A-8 did not find holiday row id ${holidayId} in the active list pages.`)
}

export async function archiveHoliday(page: ActionPage, input: { holiday?: string; holidayId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-8', 'archiveHoliday', opts, async () => {
    const key = input.holidayId ?? input.holiday
    if (!key) throw new HarnessError('CONFIGURATION', 'A-8 archiveHoliday requires a holiday name or exact holiday row id.')
    const row = input.holidayId ? await holidayRowById(page, input.holidayId) : await businessRow(page, 'a8-row', key)
    await row.getByTestId('a8-archive').click()
    const dialog = page.getByTestId('dialog-holiday-impact')
    await dialog.waitFor({ state: 'visible' })
    const first = await clickAndWaitForApi(dialog.getByTestId('dialog-confirm'), { page, method: 'POST', urlPattern: /\/api\/holidays\/[^/]+\/archive$/ })
    // The A-8 screen archives every active member of a block with sequential POSTs.
    // The first POST response can arrive before the modal closes, so wait for the
    // screen's completion state before returning to the caller.
    await dialog.waitFor({ state: 'hidden' })
    return first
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
