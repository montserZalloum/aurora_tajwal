import { clickAndWaitForApi } from '../index.js'
import { choosePerson, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function assign(page: ActionPage, input: { person: string; validFrom: string; contract?: string; pattern: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-5', 'assign', opts, async () => {
    await page.getByTestId('r5-add-assignment').click()
    const dialog = page.getByTestId('dialog-new-assignment')
    await dialog.waitFor({ state: 'visible' })
    await choosePerson(page, input.person, 'r5-person-input', 'r5-person-option')
    await dialog.getByTestId('r5-create-valid-from').fill(input.validFrom)
    const contract = dialog.getByTestId('r5-new-contract')
    await contract.waitFor({ state: 'visible' })
    if (input.contract) await contract.selectOption(input.contract)
    else await contract.selectOption({ index: 1 })
    const pattern = dialog.getByTestId('r5-new-pattern')
    await pattern.selectOption({ label: input.pattern }).catch(() => pattern.selectOption(input.pattern))
    return clickAndWaitForApi(dialog.getByTestId('r5-save'), { page, method: 'PUT', urlPattern: '/api/assignments' })
  })
}

export async function readAssignments(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'R-5', 'readAssignments', opts, async () => {
    await page.getByTestId('r5-row').first().waitFor({ state: 'visible' })
    return page.getByTestId('r5-row').evaluateAll(rows => rows.map(row => ({ key: row.getAttribute('data-row-key') ?? '', text: (row.textContent ?? '').trim() })))
  })
}

async function openSegment(page: ActionPage, input: { person: string; pattern: string; validFrom: string }) {
  const search = page.getByTestId('r5-search')
  if (await search.inputValue() !== input.person) await search.fill(input.person)
  const row = page.getByTestId('r5-row').filter({ hasText: input.person }).first()
  await row.waitFor({ state: 'visible' })
  const segment = row.getByTestId('r5-segment').and(row.locator(`[data-row-key$=":${input.validFrom}:${input.pattern}"]`))
  await segment.click()
  const drawer = page.getByTestId('dialog-assignment-details')
  await drawer.waitFor({ state: 'visible' })
  return drawer
}
export async function splitAssignment(page: ActionPage, input: { person: string; pattern: string; validFrom: string; date: string; newPattern?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-5', 'splitAssignment', opts, async () => {
    const drawer = await openSegment(page, input)
    await drawer.getByTestId('r5-split-date').fill(input.date)
    if (input.newPattern) await drawer.getByTestId('r5-split-pattern').selectOption({ label: input.newPattern }).catch(() => drawer.getByTestId('r5-split-pattern').selectOption(input.newPattern!))
    return clickAndWaitForApi(drawer.getByTestId('r5-split'), { page, method: 'PUT', urlPattern: '/api/assignments' })
  })
}
export async function closeAssignment(page: ActionPage, input: { person: string; pattern: string; validFrom: string; date: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-5', 'closeAssignment', opts, async () => {
    const drawer = await openSegment(page, input)
    await drawer.getByTestId('r5-close-date').fill(input.date)
    return clickAndWaitForApi(drawer.getByTestId('r5-close'), { page, method: 'POST', urlPattern: /\/api\/assignments\/[^/]+\/close$/ })
  })
}
