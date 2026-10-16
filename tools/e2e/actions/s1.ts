import { HarnessError, ProductError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

/** Reads the logged-in employee's leave balances from S-1 without exposing person identifiers. */
export async function readLeaveBalances(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'S-1', 'readLeaveBalances', opts, async () => {
    await page.getByTestId('s1-leave-tab').click()
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })

    const balances = page.getByTestId('s1-leave-balance')
    const empty = page.getByText('لا توجد أرصدة إجازات مسجَّلة', { exact: true })
    await Promise.any([
      balances.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
      empty.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
    ]).catch(async () => {
      if (await page.getByRole('alert').count()) throw new ProductError('VISIBLE_ERROR', 'S-1 displayed an error while loading leave balances.')
      throw new HarnessError('TIMEOUT', 'S-1 did not show leave balances or its empty state.')
    })

    const rows = await balances.evaluateAll((nodes) => nodes.map((node) => {
      const stat = node.parentElement
      const raw = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      const firstNumber = raw.match(/[0-9٠-٩]+(?:[.,][0-9٠-٩]+)?/)?.[0] ?? null
      const digits = firstNumber?.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(',', '.') ?? null
      return {
        leaveType: (stat?.querySelector('.micro')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        available: digits,
        availableText: raw,
        unpaidDays: stat?.querySelector('[data-testid="s1-leave-unpaid-days"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      }
    }))
    return { rows, empty: rows.length === 0 }
  })
}
