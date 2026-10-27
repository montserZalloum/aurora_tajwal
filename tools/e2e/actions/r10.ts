import { ProductError } from '../errors.js'
import { chooseMonth, monthPicker, onScreen } from './_ui.js'
import { rosterSelect } from './r9.js'
import type { ActionOptions, ActionPage } from './types.js'
export async function readVariance(page: ActionPage, input: { client: string; site: string; department: string; month: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-10', 'readVariance', opts, async () => {
    await rosterSelect(page, 'r10-client', 'العميل').selectOption({ label: input.client })
    await rosterSelect(page, 'r10-site', 'الموقع').selectOption({ label: input.site })
    await rosterSelect(page, 'r10-department', 'القسم').selectOption({ label: input.department })
    const pending = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/roster-variance') && new URL(r.url()).searchParams.get('period') === input.month && !!new URL(r.url()).searchParams.get('department'))
    void pending.catch(() => undefined)
    await chooseMonth(await monthPicker(page, 'r10-month'), input.month)
    const response = await pending
    if (!response.ok()) throw new ProductError('API_NON_2XX', `Roster variance HTTP ${response.status()}`)
    const body = await response.json()
    for (const row of body.rows ?? []) await page.locator(`tr[data-row-key="${row.department_id}"]`).waitFor({ state: 'visible' })
    return { ...body, visible: await page.locator('main table').last().innerText() }
  })
}
