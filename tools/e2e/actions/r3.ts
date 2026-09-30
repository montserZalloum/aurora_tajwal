import { ProductError, clickAndWaitForApi } from '../index.js'
import { businessRow, byTestIdOrText, chooseMonth, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readPatternDays(page: ActionPage, input: { pattern: string; period: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-3', 'readPatternDays', opts, async () => {
    const listResponse = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/patterns'))
    await chooseMonth(page.getByTestId('r3-period'), input.period)
    const response = await listResponse
    if (!response.ok()) throw new ProductError('API_NON_2XX', `R-3 patterns HTTP ${response.status()}`)
    const body = await response.json()
    const pattern = (body.rows ?? []).find((r: any) => r.id === input.pattern || r.code === input.pattern || r.name_ar === input.pattern)
    if (!pattern) throw new ProductError('UI_FEEDBACK_MISMATCH', `R-3 could not find pattern ${input.pattern}`)
    const visibleRow = await businessRow(page, 'r3-row', pattern.id)
    const daysPromise = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/patterns/${pattern.id}/days`))
    await visibleRow.click()
    await page.getByTestId('dialog-pattern-details').waitFor({ state: 'visible' })
    const daysResponse = await daysPromise
    if (!daysResponse.ok()) throw new ProductError('API_NON_2XX', `R-3 pattern days HTTP ${daysResponse.status()}`)
    const days = await daysResponse.json()
    return { pattern, days: days.rows ?? [] }
  })
}

export type PatternHeader = {
  period: string; site: string; department?: string; code: string; name: string;
  nameEn?: string; periodKind?: 'monthly_slice' | 'date_range' | 'yearly_plan';
  from: string; to: string
}

/** Business names select scope; the form posts the API's ids through the real UI. */
export async function createPattern(page: ActionPage, input: PatternHeader, opts: ActionOptions = {}) {
  return onScreen(page, 'R-3', 'createPattern', opts, async () => {
    await byTestIdOrText(page, 'r3-add-pattern', 'button', 'نمط مؤلَّف جديد').click()
    const dialog = page.getByTestId('dialog-create-pattern')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r3-site').selectOption({ label: input.site })
    await dialog.getByTestId('r3-department').selectOption({ label: input.department ?? 'كل أقسام الموقع' })
    await dialog.getByTestId('r3-code').fill(input.code)
    await dialog.getByTestId('r3-name').fill(input.name)
    if (input.nameEn) await dialog.getByTestId('r3-name-en').fill(input.nameEn)
    if (input.periodKind) await dialog.getByTestId('r3-period-kind').selectOption(input.periodKind)
    await dialog.getByTestId('r3-period-start').fill(input.from)
    await dialog.getByTestId('r3-period-end').fill(input.to)
    return clickAndWaitForApi(dialog.getByTestId('r3-save'), { page, method: 'POST', urlPattern: /\/api\/patterns$/ })
  }, { period: input.period })
}

export async function editPattern(page: ActionPage, input: {
  period: string; site: string; pattern: string; name?: string; code?: string;
  nameEn?: string; from?: string; to?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'R-3', 'editPattern', opts, async () => {
    await page.getByTestId('r3-site-filter').selectOption({ label: input.site })
    const found = page.getByTestId('r3-row').filter({ has: page.getByText(input.pattern, { exact: true }) }).first()
    await found.waitFor({ state: 'visible' })
    await found.click()
    const detail = page.getByTestId('dialog-pattern-details')
    await detail.waitFor({ state: 'visible' })
    await byTestIdOrText(page, 'r3-edit', 'button', 'تعديل البيانات').click()
    const dialog = page.getByTestId('dialog-edit-pattern')
    await dialog.waitFor({ state: 'visible' })
    if (input.name !== undefined) await dialog.getByTestId('r3-name').fill(input.name)
    if (input.code !== undefined) await dialog.getByTestId('r3-code').fill(input.code)
    if (input.nameEn !== undefined) await dialog.getByTestId('r3-name-en').fill(input.nameEn)
    if (input.from !== undefined) await dialog.getByTestId('r3-period-start').fill(input.from)
    if (input.to !== undefined) await dialog.getByTestId('r3-period-end').fill(input.to)
    return clickAndWaitForApi(dialog.getByTestId('r3-save'), { page, method: 'PUT', urlPattern: /\/api\/patterns\/[^/]+$/ })
  }, { period: input.period })
}

export async function editPatternDay(page: ActionPage, input: {
  period: string; site: string; pattern: string; date: string; shift?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'R-3', 'editPatternDay', opts, async () => {
    await page.getByTestId('r3-site-filter').selectOption({ label: input.site })
    const found = page.getByTestId('r3-row').filter({ has: page.getByText(input.pattern, { exact: true }) }).first()
    await found.waitFor({ state: 'visible' })
    await found.click()
    const detail = page.getByTestId('dialog-pattern-details')
    await detail.waitFor({ state: 'visible' })
    await byTestIdOrText(page, 'r3-edit-days', 'button', 'تحرير الأيام').click()
    const dialog = page.getByTestId('dialog-edit-pattern-days')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r3-day-date').fill(input.date)
    await dialog.getByTestId('r3-day-kind').selectOption(input.shift ? 'work' : 'rest')
    if (input.shift) await dialog.getByTestId('r3-shift-type').selectOption({ label: input.shift })
    return clickAndWaitForApi(dialog.getByTestId('r3-save-day'), { page, method: 'PUT', urlPattern: /\/api\/patterns\/[^/]+\/days$/ })
  }, { period: input.period })
}
