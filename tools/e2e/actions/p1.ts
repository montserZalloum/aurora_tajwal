import type { ActionOptions, ActionPage } from './types.js'
import { onScreen, readTable } from './_ui.js'

export async function readCycleDashboard(page: ActionPage, input: { month: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-1', 'readCycleDashboard', opts, async () => {
    await page.getByTestId('p1-prev-months').waitFor({ state: 'visible' })
    await page.waitForLoadState('networkidle')
    for (let i = 0; i < 24; i++) {
      const matching: Array<Record<string, string>> = []
      for (let p = 0; p < 100; p++) {
        const rows = await readTable(page.locator('table').first())
        matching.push(...rows.filter((row) => Object.values(row).some((value) => value.includes(input.month))))
        const next = page.getByTestId('p1-pager-next')
        if (!await next.count() || await next.isDisabled()) break
        // The pager can disable while a period query refreshes between the
        // enabled check and click. Re-read the settled page in that case.
        const advanced = await next.click({ timeout: 1500 }).then(() => true, () => false)
        await page.waitForLoadState('networkidle')
        if (!advanced) break
      }
      if (matching.length) return { month: input.month, rows: matching }
      const previous = page.getByTestId('p1-prev-months')
      if (await previous.isDisabled()) break
      await previous.click()
      await page.waitForLoadState('networkidle')
    }
    return { month: input.month, rows: [] }
  })
}
