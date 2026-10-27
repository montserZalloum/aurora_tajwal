import { HarnessError, ProductError } from '../errors.js'
import { chooseMonth, choosePerson, monthPicker, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function readMatloub(page: ActionPage, input: { month: string; person: string; showDays?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-7', 'readMatloub', opts, async () => {
    await chooseMonth(await monthPicker(page, 'r7-month'), input.month)
    const responseFor = (endpoint: string) => page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'GET'
        && url.pathname.endsWith(endpoint)
        && url.searchParams.get('period') === input.month
        && !!url.searchParams.get('person')
    }, { timeout: 30_000 })
    const requiredResponse = responseFor('/required-hours')
    const rosterResponse = responseFor('/roster-hours')
    await choosePerson(page, input.person, 'r7-person-input', 'r7-person-option')
    let responses: Awaited<ReturnType<typeof page.waitForResponse>>[]
    try {
      responses = await Promise.all([requiredResponse, rosterResponse])
    } catch (cause) {
      void requiredResponse.catch(() => undefined)
      void rosterResponse.catch(() => undefined)
      throw new HarnessError('TIMEOUT', 'R-7 did not finish loading the selected person’s required and roster hours.', { cause })
    }
    const failed = responses.find((response) => !response.ok())
    if (failed) throw new ProductError('API_NON_2XX', `R-7 ${new URL(failed.url()).pathname} returned HTTP ${failed.status()}.`, { status: failed.status() })
    const requiredCells = page.locator('td[data-col-key="matloub"]')
    const taggedRows = page.getByTestId('r7-row')
    const rows = await (await requiredCells.count()
      ? requiredCells.evaluateAll((cells) => cells.map((cell) => {
        const row = cell.closest('tr')
        return Object.fromEntries([
          ['id', row?.getAttribute('data-row-key') ?? ''],
          ...Array.from(row?.querySelectorAll('td[data-col-key]') ?? []).map((item) => [item.getAttribute('data-col-key') ?? '', (item.textContent ?? '').replace(/\s+/g, ' ').trim()]),
        ])
      }))
      : await taggedRows.count()
        ? taggedRows.evaluateAll((items) => items.map((row) => Object.fromEntries(
          Array.from(row.querySelectorAll('td[data-col-key]')).map((cell) => [cell.getAttribute('data-col-key') ?? '', (cell.textContent ?? '').replace(/\s+/g, ' ').trim()]),
        )))
        : readTable(page.locator('table').first()))
    const valueFor = (row: Record<string, string>, exact: string, header: string) => row[exact]
      ?? Object.entries(row).find(([key]) => key.trim().startsWith(header))?.[1]
      ?? ''
    let dayRows: Record<string, string>[] | undefined
    if (input.showDays) {
      const detail = page.getByTestId('r7-day-detail').or(page.getByText(/^تفصيل الأيام — /).locator('..').locator('..')).first()
      await detail.waitFor({ state: 'visible' })
      await detail.scrollIntoViewIfNeeded()
      await detail.locator('tbody tr').first().waitFor({ state: 'visible' })
      dayRows = await readTable(detail.locator('table'))
    }
    return { month: input.month, person: input.person, ...(dayRows ? { dayRows } : {}), contracts: rows.map((row) => ({ ...row, requiredHours: valueFor(row, 'matloub', 'المطلوب'), rosterHours: valueFor(row, 'roster', 'roster_hours') })) }
  })
}
