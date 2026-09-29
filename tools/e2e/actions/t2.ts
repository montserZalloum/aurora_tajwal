import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import { acceptOutOfRosterViaDailySheet } from './t1.js'

/** Positive T-2 out-of-roster acceptance remains implemented by the existing shared action. */
export { acceptOutOfRosterViaDailySheet }

export async function readDailySheet(page: ActionPage, input: { date: string; site: string; department: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheet', opts, async () => {
    await page.getByTestId('t2-date').fill(input.date)
    const site = page.getByTestId('t2-site')
    await site.selectOption({ label: input.site }).catch(() => site.selectOption(input.site))
    const department = page.getByTestId('t2-department')
    const departmentValue = await department.locator('option').evaluateAll((options, label) => options.find(option => (option.textContent ?? '').includes(label as string))?.getAttribute('value') ?? '', input.department)
    if (!departmentValue) throw new Error(`T-2 department ${input.department} is absent from the picker`)
    await department.selectOption(departmentValue)
    await page.getByTestId('t2-row').first().waitFor({ state: 'visible' })
    const rows = await readTable(page.locator('main table').first())
    return { date: input.date, sheet: { date: input.date, site: input.site, department: input.department }, rows }
  })
}
