import { clickAndWaitForApi, pressAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

async function selectSiteByName(select: ReturnType<ActionPage['locator']>, name: string, siteId?: string) {
  const options = await select.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  if (siteId) {
    const matches = options.filter(option => option.value === siteId)
    if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-11 site ID ${siteId}; matching options ${matches.length}/${options.length}.`)
    if (!matches[0]!.text.includes(name)) throw new HarnessError('CONFIGURATION', `A-11 site ID ${siteId} is labelled ${matches[0]!.text}, which does not contain the requested site name ${name}.`)
    await select.selectOption(siteId)
    return
  }
  const matches = options.filter(option => option.text === name || option.text.split(/\s+[·—]\s+/).some(part => part.trim() === name))
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-11 site option for ${name}; matching options ${matches.length}/${options.length}.`)
  await select.selectOption(matches[0]!.value)
}

async function profileRow(page: ActionPage, name: string, profileId?: string, timeoutMs?: number) {
  // A-11 routes before the profile-list query settles. Wait for the first rendered card
  // before checking an exact profile ID, otherwise a valid newly cloned profile looks missing.
  await page.getByTestId('a11-row').first().waitFor({ state: 'visible', timeout: timeoutMs ?? 30_000 })
  if (profileId) {
    const row = page.locator(`[data-testid="a11-row"][data-row-key="${profileId}"]`)
    const count = await row.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-11 profile ID ${profileId}; matching rows ${count}.`)
    const text = (await row.innerText()).trim()
    if (!text.includes(name)) throw new HarnessError('CONFIGURATION', `A-11 profile ID ${profileId} is labelled ${text}, which does not contain the requested profile name ${name}.`)
    return row
  }
  const rows = page.getByTestId('a11-row').filter({ has: page.getByText(name, { exact: true }) })
  const count = await rows.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-11 profile titled ${name}.`)
  return rows.first()
}

export async function cloneProfile(page: ActionPage, input: { profile: string; name: string; note?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'cloneProfile', opts, async () => {
    const row = await profileRow(page, input.profile, undefined, opts.config?.timeoutMs)
    // The clone icon sits at the card's outer edge in the RTL grid. On narrower
    // viewports the adjacent card can cover that edge, so activate the visible
    // button through its keyboard contract instead of relying on pointer hit-testing.
    await row.getByTestId('a11-clone').press('Enter')
    const dialog = page.getByTestId('dialog-clone-profile')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a11-clone-name').fill(input.name)
    if (input.note) await dialog.getByTestId('a11-clone-reason').fill(input.note)
    const result = await pressAndWaitForApi(dialog.getByTestId('a11-confirm-clone'), 'Enter', { page, method: 'POST', urlPattern: /\/api\/site-profiles\/[^/]+\/clone$/ })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Clones with the app's proposed free name untouched and returns that name with the response. */
export async function cloneProfileUsingProposal(page: ActionPage, input: { profile: string; note?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'cloneProfileUsingProposal', opts, async () => {
    const row = await profileRow(page, input.profile, undefined, opts.config?.timeoutMs)
    await row.getByTestId('a11-clone').press('Enter')
    const dialog = page.getByTestId('dialog-clone-profile')
    await dialog.waitFor({ state: 'visible' })
    const name = dialog.getByTestId('a11-clone-name')
    const proposedName = (await name.inputValue()).trim()
    if (!proposedName) throw new HarnessError('SELECTOR_NOT_FOUND', 'A-11 clone dialog has no proposed name.')
    if (input.note) await dialog.getByTestId('a11-clone-reason').fill(input.note)
    const result = await pressAndWaitForApi(dialog.getByTestId('a11-confirm-clone'), 'Enter', { page, method: 'POST', urlPattern: /\/api\/site-profiles\/[^/]+\/clone$/ })
    await dialog.waitFor({ state: 'hidden' })
    await page.getByTestId('a11-row').filter({ hasText: proposedName }).waitFor({ state: 'visible' })
    return { proposedName, result }
  })
}

/** Submits a caller-chosen colliding name and returns both API refusal and clone-dialog error text. */
export async function probeCloneNameCollision(page: ActionPage, input: { profile: string; name: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'probeCloneNameCollision', opts, async () => {
    const row = await profileRow(page, input.profile, undefined, opts.config?.timeoutMs)
    await row.getByTestId('a11-clone').press('Enter')
    const dialog = page.getByTestId('dialog-clone-profile')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a11-clone-name').fill(input.name)
    const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/site-profiles\/[^/]+\/clone$/.test(new URL(response.url()).pathname))
    await dialog.getByTestId('a11-confirm-clone').press('Enter')
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    await dialog.getByText('تعذّر الاستنساخ', { exact: true }).waitFor({ state: 'visible' })
    return { status: response.status(), payload, dialogText: (await dialog.innerText()).trim() }
  })
}

export async function readProfiles(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'readProfiles', opts, async () => {
    await page.getByTestId('a11-row').first().waitFor({ state: 'visible' })
    return page.getByTestId('a11-row').evaluateAll(cards => cards.map(card => ({ id: card.getAttribute('data-row-key') ?? '', text: (card.textContent ?? '').trim() })))
  })
}

/** Opens the apply dialog and reads the visible client-qualified site options. */
export async function inspectApplySiteOptions(page: ActionPage, input: { profile: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'inspectApplySiteOptions', opts, async () => {
    const row = await profileRow(page, input.profile, undefined, opts.config?.timeoutMs)
    await row.getByTestId('a11-apply-to-site').click()
    const dialog = page.getByTestId('dialog-apply-profile')
    await dialog.waitFor({ state: 'visible' })
    const site = dialog.getByTestId('a11-apply-site')
    return await site.locator('option').evaluateAll(nodes => nodes.map(node => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').trim(),
    })).filter(option => option.value !== ''))
  })
}

export async function applyProfileToSite(page: ActionPage, input: { profile: string; profileId?: string; site: string; siteId?: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-11', 'applyProfileToSite', opts, async () => {
    const row = await profileRow(page, input.profile, input.profileId, opts.config?.timeoutMs)
    await row.getByTestId('a11-apply-to-site').click()
    const dialog = page.getByTestId('dialog-apply-profile')
    await dialog.waitFor({ state: 'visible' })
    const site = dialog.getByTestId('a11-apply-site')
    await selectSiteByName(site, input.site, input.siteId)
    await dialog.getByTestId('a11-apply-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('a11-confirm-apply'), { page, method: 'POST', urlPattern: /\/api\/site-profiles\/[^/]+\/apply$/ })
  })
}
