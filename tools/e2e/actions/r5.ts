import { clickAndWaitForApi, HarnessError } from '../index.js'
import { choosePerson, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import type { Locator } from 'playwright-core'

async function choosePatternOption(control: Locator, requested: string): Promise<void> {
  await control.locator('option').first().waitFor({ state: 'attached' })
  const options = await control.locator('option').evaluateAll(nodes => nodes.map(option => ({
    value: (option as HTMLOptionElement).value,
    text: (option.textContent ?? '').trim(),
  })).filter(option => option.value))
  const baseCode = requested.replace(/-\d{4}-\d{2}$/, '')
  const matchesFor = (target: string) => options.filter(option =>
    option.value === target || option.text === target || option.text.endsWith(`— ${target}`) || option.text.endsWith(` — ${target}`),
  )
  const candidates = matchesFor(requested)
  const matches = candidates.length ? candidates : matchesFor(baseCode)
  if (matches.length !== 1) {
    const available = options.map(option => option.text).join(' | ')
    throw new HarnessError(
      matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
      `R-5 pattern ${requested} matched ${matches.length} options; visible options: ${available}`,
    )
  }
  await control.selectOption(matches[0]!.value)
}

export async function assign(page: ActionPage, input: { person: string; validFrom: string; contract?: string; pattern: string; patternId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-5', 'assign', opts, async () => {
    await page.getByTestId('r5-add-assignment').click()
    const dialog = page.getByTestId('dialog-new-assignment')
    await dialog.waitFor({ state: 'visible' })
    await choosePerson(page, input.person, 'r5-person-input', 'r5-person-option')
    await dialog.getByTestId('r5-create-valid-from').fill(input.validFrom)
    const contract = dialog.getByTestId('r5-new-contract')
    await contract.waitFor({ state: 'visible' })
    await page.waitForFunction((id) => {
      const select = document.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`)
      return Array.from(select?.options ?? []).some((option) => option.value !== '')
    }, 'r5-new-contract')
    // With no explicit contract requested, the screen already defaults to the
    // primary contract (or its first live contract). Do not select a guessed index:
    // a one-contract person has only option index 0.
    if (input.contract) await contract.selectOption(input.contract)
    const pattern = dialog.getByTestId('r5-new-pattern')
    if (input.patternId) {
      await page.waitForFunction(({ id, requestedId }) => {
        const select = document.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`)
        return Array.from(select?.options ?? []).some((option) => option.value === requestedId)
      }, { id: 'r5-new-pattern', requestedId: input.patternId })
      await pattern.selectOption(input.patternId)
    } else {
      await page.waitForFunction(({ id, requested }) => {
        const select = document.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`)
        return Array.from(select?.options ?? []).some((option) => option.value === requested || option.textContent?.trim() === requested || option.textContent?.trim().endsWith(`— ${requested}`))
      }, { id: 'r5-new-pattern', requested: input.pattern })
      await choosePatternOption(pattern, input.pattern)
    }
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
    if (input.newPattern) await choosePatternOption(drawer.getByTestId('r5-split-pattern'), input.newPattern)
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
