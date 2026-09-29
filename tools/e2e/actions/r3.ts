import { ProductError } from '../index.js'
import { businessRow, chooseMonth, onScreen } from './_ui.js'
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
