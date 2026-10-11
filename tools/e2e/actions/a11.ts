import { clickAndWaitForApi, pressAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { businessRow, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

async function selectSiteByNameOrCode(select: ReturnType<ActionPage['locator']>, key: string) {
  const options = await select.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  const matches = options.filter(option => option.text === key || option.text.startsWith(`${key} (`) || option.text.endsWith(`(${key})`))
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-11 site option for ${key}; matching options ${matches.length}/${options.length}.`)
  await select.selectOption(matches[0]!.value)
}

export async function cloneProfile(page: ActionPage, input: { profile: string; name: string; note?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'cloneProfile', opts, async () => {
    const row = await businessRow(page, 'a11-row', input.profile)
    // The clone icon sits at the card's outer edge in the RTL grid. On narrower
    // viewports the adjacent card can cover that edge, so activate the visible
    // button through its keyboard contract instead of relying on pointer hit-testing.
    await row.getByTestId('a11-clone').press('Enter')
    const dialog = page.getByTestId('dialog-clone-profile')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a11-clone-name').fill(input.name)
    if (input.note) await dialog.getByTestId('a11-clone-reason').fill(input.note)
    return pressAndWaitForApi(dialog.getByTestId('a11-confirm-clone'), 'Enter', { page, method: 'POST', urlPattern: /\/api\/site-profiles\/[^/]+\/clone$/ })
  })
}

export async function readProfiles(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'readProfiles', opts, async () => {
    await page.getByTestId('a11-row').first().waitFor({ state: 'visible' })
    return page.getByTestId('a11-row').evaluateAll(cards => cards.map(card => ({ code: card.getAttribute('data-row-key') ?? '', text: (card.textContent ?? '').trim() })))
  })
}

export async function applyProfileToSite(page: ActionPage, input: { profile: string; site: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'applyProfileToSite', opts, async () => {
    const row = await businessRow(page, 'a11-row', input.profile)
    await row.getByTestId('a11-apply-to-site').click()
    const dialog = page.getByTestId('dialog-apply-profile')
    await dialog.waitFor({ state: 'visible' })
    const site = dialog.getByTestId('a11-apply-site')
    await selectSiteByNameOrCode(site, input.site)
    await dialog.getByTestId('a11-apply-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('a11-confirm-apply'), { page, method: 'POST', urlPattern: /\/api\/site-profiles\/[^/]+\/apply$/ })
  })
}
