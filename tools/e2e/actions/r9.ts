import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { byTestIdOrText, chooseMonth, monthPicker, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type DeclarationScope = { client: string; site: string; department: string; month: string; contract?: string }
export type DeclarationEntry = { code: string; duty?: string; heads: number }
/** Toolbar labels are the fallback for builds before the roster test IDs. */
export function rosterSelect(page: ActionPage, id: string, label: string) {
  return page.getByTestId(id).or(page.getByText(label, { exact: true }).locator('..').locator('select')).first()
}
async function scope(page: ActionPage, input: DeclarationScope) {
  await rosterSelect(page, 'r9-client', 'العميل').selectOption({ label: input.client })
  if (input.contract) await rosterSelect(page, 'r9-contract', 'العقد').selectOption({ label: input.contract })
  await rosterSelect(page, 'r9-site', 'الموقع').selectOption({ label: input.site })
  await rosterSelect(page, 'r9-department', 'القسم').selectOption({ label: input.department })
  await chooseMonth(await monthPicker(page, 'r9-month'), input.month)
}
/** Preview, then explicitly confirm. No write happens before the second click. */
export async function enterDeclaration(page: ActionPage, input: DeclarationScope & { rows: DeclarationEntry[] }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-9', 'enterDeclaration', opts, async () => {
    await scope(page, input)
    await byTestIdOrText(page, 'r9-enter', 'button', 'إدخال إعلان العميل').click()
    await page.getByLabel('رمز العميل — الصف 1', { exact: true }).waitFor({ state: 'visible' })
    for (const [i, row] of input.rows.entries()) {
      if (i) await byTestIdOrText(page, 'r9-add-row', 'button', 'إضافة صف').click()
      await page.getByTestId('r9-code').nth(i).or(page.getByLabel(`رمز العميل — الصف ${i + 1}`, { exact: true })).first().fill(row.code)
      await page.getByTestId('r9-duty').nth(i).or(page.getByLabel(`سلسلة الدوام — الصف ${i + 1}`, { exact: true })).first().fill(row.duty ?? '')
      await page.getByTestId('r9-heads').nth(i).or(page.getByLabel(`عدد الموظفين المعلن — الصف ${i + 1}`, { exact: true })).first().fill(String(row.heads))
    }
    const preview = await clickAndWaitForApi(byTestIdOrText(page, 'r9-preview', 'button', 'معاينة'), { page, method: 'POST', urlPattern: '/api/client-roster-declarations/import' })
    const saved = await clickAndWaitForApi(byTestIdOrText(page, 'r9-confirm', 'button', 'تأكيد الاستيراد'), { page, method: 'POST', urlPattern: '/api/client-roster-declarations/import' })
    return { preview: preview.json, saved: saved.json }
  })
}
export async function mapDeclaration(page: ActionPage, input: DeclarationScope & { code: string; pattern: string; patternId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-9', 'mapDeclaration', opts, async () => {
    await scope(page, input)
    const row = page.locator('tr[data-row-key]').filter({ has: page.locator('td[data-col-key="code"]').getByText(input.code, { exact: true }) })
    await row.waitFor({ state: 'visible' })
    const control = row.getByTestId('r9-mapping').or(row.locator('select')).first()
    const option = input.patternId ? control.locator(`option[value="${input.patternId}"]`) : control.locator('option').filter({ hasText: input.pattern })
    await option.first().waitFor({ state: 'attached' })
    if (await option.count() !== 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `Declaration pattern ${input.pattern} is ambiguous`)
    const value = await option.getAttribute('value')
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', 'Declaration pattern value is missing')
    const pending = page.waitForResponse(r => r.request().method() === 'PUT' && /\/client-roster-declarations\/[^/]+\/mapping$/.test(new URL(r.url()).pathname))
    void pending.catch(() => undefined)
    await control.selectOption(value)
    const response = await pending
    if (!response.ok()) throw new ProductError('API_NON_2XX', `Declaration mapping HTTP ${response.status()}`)
    return response.json()
  })
}
export async function readDeclarations(page: ActionPage, input: DeclarationScope, opts: ActionOptions = {}) {
  return onScreen(page, 'R-9', 'readDeclarations', opts, async () => {
    await scope(page, input)
    const pending = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/client-roster-declarations') && new URL(r.url()).searchParams.get('period') === input.month)
    void pending.catch(() => undefined)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await scope(page, input)
    const response = await pending
    if (!response.ok()) throw new ProductError('API_NON_2XX', `Declarations HTTP ${response.status()}`)
    const body = await response.json()
    for (const row of body.rows ?? []) await page.locator(`tr[data-row-key="${row.id}"]`).waitFor({ state: 'visible' })
    return body
  })
}
