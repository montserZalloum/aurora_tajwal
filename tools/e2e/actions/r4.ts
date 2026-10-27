import { ProductError } from '../errors.js'
import { byTestIdOrText, chooseMonth, monthPicker, onScreen } from './_ui.js'
import { rosterSelect } from './r9.js'
import type { ActionOptions, ActionPage } from './types.js'
/** Reads the screen-owned GET and leaves the plan calendar visible. */
export async function readYearlyPlan(page: ActionPage, input: { month: string; pattern: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-4', 'readYearlyPlan', opts, async () => {
    await chooseMonth(await monthPicker(page, 'r4-month'), input.month)
    const select = rosterSelect(page, 'r4-pattern', 'النمط')
    const option = select.locator('option').filter({ hasText: input.pattern })
    await option.waitFor({ state: 'attached' })
    const id = await option.getAttribute('value')
    const pending = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/patterns/${id}/days`))
    void pending.catch(() => undefined)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await chooseMonth(await monthPicker(page, 'r4-month'), input.month)
    await select.selectOption(id!)
    const response = await pending
    if (!response.ok()) throw new ProductError('API_NON_2XX', `Yearly plan days HTTP ${response.status()}`)
    const body = await response.json()
    const monthName = new Intl.DateTimeFormat('ar-JO', { month: 'long', timeZone: 'UTC' }).format(new Date(`${input.month}-01T00:00:00Z`))
    await byTestIdOrText(page, `r4-plan-month-${input.month}`, 'button', new RegExp(`${monthName}\\s*${input.month.slice(0, 4)}`)).click()
    await page.getByText('الشريحة الشهرية', { exact: false }).first().waitFor({ state: 'visible' })
    return { pattern: input.pattern, days: body.rows ?? [] }
  })
}
