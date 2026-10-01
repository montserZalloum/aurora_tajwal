import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

async function selectBillingScope(page: ActionPage, contract: string, period: string): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new HarnessError('CONFIGURATION', 'Billing period must be YYYY-MM.')
  const contracts = page.getByTestId('b1-contract')
  await contracts.waitFor({ state: 'visible' })
  await contracts.selectOption({ label: contract })
  await page.getByTestId('b1-period').fill(period)
}

function approvalIncomplete(text: string): number {
  const value = text.match(/اعتماد الكشوف اليومية غير مكتمل:\s*([\d,]+)/)?.[1]?.replaceAll(',', '')
  return value ? Number(value) : 0
}

/** Start billing through B-1 and return the created run plus its visible approval-incomplete summary. */
export async function runBilling(page: ActionPage, input: { contract: string; period: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'B-1', 'runBilling', opts, async () => {
    await selectBillingScope(page, input.contract, input.period)
    const response = await clickAndWaitForApi<Record<string, unknown>>(page.getByTestId('b1-run'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/billing\/runs(?:\?|$)/,
      timeoutMs: 120_000,
    })
    await page.getByTestId('b1-run-status').waitFor({ state: 'visible', timeout: 300_000 })
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-testid="b1-run-status"]')?.textContent ?? ''
      return !!text && !/جارٍ|قيد التنفيذ/.test(text)
    }, undefined, { timeout: 300_000 })
    const summary = (await page.getByTestId('b1-run-status').innerText()).replace(/\s+/g, ' ').trim()
    return { response: response.json, approval_incomplete: approvalIncomplete(summary), summary }
  })
}
