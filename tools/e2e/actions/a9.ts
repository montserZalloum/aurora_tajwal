import { clickAndWaitForApi, gotoScreen } from '../index.js'
import { businessRow, chooseMonth, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

async function ruleSetRow(page: ActionPage, key: string) {
  // gotoScreen waits for the A-9 root, while the paged list arrives separately.
  // Wait for its first rendered row before matching the requested stable id.
  await page.getByTestId('a9-row').first().waitFor({ state: 'visible' })
  return businessRow(page, 'a9-row', key)
}

export async function readRuleSets(page: ActionPage, input: { status?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'readRuleSets', opts, async () => {
    await page.getByTestId('a9-row').first().waitFor({ state: 'visible' })
    const rows = await readTable(page.locator('main table').first())
    return rows.filter(row => !input.status || Object.values(row).includes(input.status))
  })
}

export async function forkRuleSet(page: ActionPage, input: { ruleSet: string; ruleSetId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'forkRuleSet', opts, async () => {
    const row = await ruleSetRow(page, input.ruleSetId ?? input.ruleSet)
    await row.click()
    const fork = page.getByTestId('a9-fork').or(page.getByRole('button', { name: 'تفريع', exact: true })).first()
    await fork.waitFor({ state: 'visible' })
    return clickAndWaitForApi(fork, { page, method: 'POST', urlPattern: /\/api\/rule-sets\/[^/]+\/fork$/ })
  })
}

export async function runCompleteness(page: ActionPage, input: { ruleSetId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'runCompleteness', opts, async () => {
    await gotoScreen(page, 'A-12', { set: input.ruleSetId }, { config: opts.config })
    const run = page.getByRole('button', { name: 'تشغيل فحص الاكتمال', exact: true })
    return clickAndWaitForApi(run, { page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/completeness-check` })
  })
}

export async function dryRun(page: ActionPage, input: { ruleSet: string; ruleSetId?: string; period: string; effectiveFrom?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'dryRun', opts, async () => {
    const row = await ruleSetRow(page, input.ruleSetId ?? input.ruleSet)
    await row.click()
    const monthPicker = page.getByTestId('a9-dry-run-period')
    await monthPicker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const monthSelect = monthPicker.locator('select').first()
    await monthSelect.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await chooseMonth(monthSelect, input.period)
    await page.getByTestId('a9-dry-run-effective-from').fill(input.effectiveFrom ?? `${input.period}-01`)
    return clickAndWaitForApi(page.getByTestId('a9-dry-run'), { page, method: 'POST', urlPattern: /\/api\/rule-sets\/[^/]+\/dry-run$/ })
  })
}

export async function activateRuleSet(page: ActionPage, input: { ruleSet: string; ruleSetId?: string; reason: string; effectiveFrom: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'activateRuleSet', opts, async () => {
    const row = await ruleSetRow(page, input.ruleSetId ?? input.ruleSet)
    await row.click()
    await page.getByTestId('a9-activate').click()
    const dialog = page.getByTestId('dialog-activate-rule-set')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a9-effective-from').fill(input.effectiveFrom)
    await dialog.getByTestId('a9-activation-reason').fill(input.reason)
    // Activating a backdated global system set may replay months of open attendance;
    // keep the shared response wait longer than the default 15 seconds.
    return clickAndWaitForApi(dialog.getByTestId('a9-confirm-activation'), {
      page, method: 'POST', urlPattern: /\/api\/rule-sets\/[^/]+\/activate(?:[?#].*)?$/, timeoutMs: 60_000,
    })
  })
}

/** Read A-9's own backdate preview; this never confirms/activates the draft. */
export async function previewActivation(page: ActionPage, input: { ruleSet: string; ruleSetId?: string; effectiveFrom: string; reason?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-9', 'previewActivation', opts, async () => {
    const row = await ruleSetRow(page, input.ruleSetId ?? input.ruleSet)
    await row.click()
    const activate = page.getByTestId('a9-activate')
    await activate.waitFor({ state: 'visible' })
    if (await activate.isDisabled()) throw new Error('A-9 activation remains disabled; run dry-run and completeness first.')
    await activate.click()
    const dialog = page.getByTestId('dialog-activate-rule-set')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a9-effective-from').fill(input.effectiveFrom)
    if (input.reason) await dialog.getByTestId('a9-activation-reason').fill(input.reason)
    await page.waitForFunction(() => {
      const refusal = document.querySelector('[data-testid="a9-activation-refusal"]')
      if (refusal) return true
      const preview = document.querySelector('[data-testid="a9-recompute-preview"]')
      return Boolean(preview && !preview.textContent?.includes('جارٍ حساب'))
    })
    const refusal = dialog.getByTestId('a9-activation-refusal')
    const allowed = !(await refusal.isVisible().catch(() => false))
    const message = allowed
      ? (await dialog.getByTestId('a9-recompute-preview').innerText()).trim()
      : (await refusal.innerText()).trim()
    const confirmDisabled = await dialog.getByTestId('a9-confirm-activation').isDisabled()
    await dialog.getByTestId('dialog-cancel').last().click()
    return { ruleSet: input.ruleSet, effectiveFrom: input.effectiveFrom, allowed, confirmDisabled, message }
  })
}
