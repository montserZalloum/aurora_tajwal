import { HarnessError, ProductError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function filterEmployeesByTag(page: ActionPage, input: { tag: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-1', 'filterEmployeesByTag', opts, async () => {
    const filter = page.getByTestId('e1-tag-filter')
    await filter.waitFor({ state: 'visible' })
    const options = await filter.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').trim(),
    })))
    const matches = options.filter((option) => option.text === input.tag)
    if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one E-1 tag option for ${input.tag}.`)
    const responsePromise = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false
      const url = new URL(response.url())
      return url.pathname.endsWith('/persons') && url.searchParams.get('tag') === matches[0]!.value
    })
    await filter.selectOption(matches[0]!.value)
    const response = await responsePromise
    if (!response.ok()) {
      const payload = await response.json().catch(() => null)
      throw new ProductError('API_NON_2XX', `E-1 tag filter request returned HTTP ${response.status()}.`, { status: response.status(), payload })
    }
    const rows = await readTable(page.locator('main table').first())
    return { tag: input.tag, tagId: matches[0]!.value, rows }
  })
}
