import { clickAndWaitForApi, gotoScreen } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readCompleteness(page: ActionPage, input: { ruleSetId?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-12', 'readCompleteness', opts, async () => {
    await page.getByTestId('a12-rerun').waitFor({ state: 'visible' })
    const tables = page.locator('main table')
    const count = await tables.count()
    const rows = []
    for (let i = 0; i < count; i++) rows.push(...await readTable(tables.nth(i)))
    return { reportLoaded: count > 0, rows }
  }, input.ruleSetId ? { set: input.ruleSetId } : {})
}

export async function runCompleteness(page: ActionPage, input: { ruleSetId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-12', 'runCompleteness', opts, async () => {
    await gotoScreen(page, 'A-12', { set: input.ruleSetId }, { config: opts.config })
    const button = page.getByRole('button', { name: 'تشغيل فحص الاكتمال', exact: true })
    return clickAndWaitForApi(button, { page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/completeness-check` })
  })
}

/** Re-run A-12, then acknowledge one warning through the visible report row. */
export async function acknowledgeWarning(page: ActionPage, input: { ruleSetId: string; code: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-12', 'acknowledgeWarning', opts, async () => {
    await gotoScreen(page, 'A-12', { set: input.ruleSetId }, { config: opts.config })
    const report = await clickAndWaitForApi(page.getByTestId('a12-rerun'), {
      page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/completeness-check`,
    })
    const reportId = String((report.json as { id?: string }).id ?? '')
    if (!reportId) throw new Error('A-12 completeness response did not include a report identity.')
    const row = page.getByTestId('a12-row').filter({ hasText: input.code }).first()
    await row.waitFor({ state: 'visible' })
    return clickAndWaitForApi(row.getByTestId('a12-acknowledge'), {
      page, method: 'POST', urlPattern: `/api/completeness-reports/${reportId}/acknowledge`,
    })
  })
}
