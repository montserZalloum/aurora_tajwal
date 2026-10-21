import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { loadConfig } from '../config.js'
import { businessRow, chooseMonth, choosePerson, onScreen, readLineTrace as trace, withEvidence } from './_ui.js'
import { gotoScreen } from '../nav.js'
import path from 'node:path'
import type { ActionOptions, ActionPage } from './types.js'

type SlipKey = { person: string; month: string; version?: string; slip?: 'primary' | 'sibling' }
async function waitForDetails(page: ActionPage, input: SlipKey) {
  await page.getByTestId('p4-status').first().waitFor({ state: 'visible' })
  await page.waitForFunction(({ month }) => {
    const ready = document.querySelector('[data-testid="p4-detail-ready"]')
    if (ready) return ready.getAttribute('data-period') === month
    // Older builds: this heading is rendered by SlipCards only after the detail
    // query finishes. It also exists for a legitimate zero-line halted slip.
    const main = document.querySelector('main')
    return !!main && !main.textContent?.includes('جارٍ تحميل القسيمة…')
      && [...main.querySelectorAll('h1,h2,h3,h4,div,span')].some(node => node.textContent?.trim() === 'بنود الاستحقاق')
  }, { month: input.month }, { timeout: 30_000 })
}
async function enter(page: ActionPage, input: SlipKey) {
  await page.getByTestId('p4-person-search-input').or(page.getByTestId('person-picker-input')).first().waitFor({ state: 'visible' })
  await choosePerson(page, input.person, 'p4-person-search-input', 'p4-person-search-option')
  await chooseMonth(page.getByTestId('p4-period'), input.month)
  if (input.version) {
    try {
      await page.waitForFunction((wanted) => {
        const select = document.querySelector('[data-testid="p4-version"]') as HTMLSelectElement | null
        return !!select && [...select.options].some((option) => option.value === wanted)
      }, input.version, { timeout: 30_000 })
    } catch (cause) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `P-4 did not render run version ${input.version} for ${input.person} ${input.month}.`, { cause })
    }
    await page.getByTestId('p4-version').selectOption(input.version)
  }
  await waitForDetails(page, input)
}
export async function openPayslip(page: ActionPage, input: SlipKey, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'openPayslip', opts, async () => {
    await enter(page, input)
    return { person: input.person, month: input.month, version: input.version ?? 'current', tabs: await page.getByTestId('p4-tab').allInnerTexts() }
  })
}
/** Opens P-4's seeded negative-net decision dialog without choosing a decision. */
export async function inspectNegativeNetDecision(page: ActionPage, input: SlipKey, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'inspectNegativeNetDecision', opts, async () => {
    await enter(page, input)
    const open = page.getByTestId('p4-negative-net-decision-button')
    await open.waitFor({ state: 'visible' })
    if (await open.isDisabled()) throw new HarnessError('CONFIGURATION', `P-4 negative-net decision is unavailable for ${input.person} ${input.month}.`)
    await open.click()
    const dialog = page.getByTestId('dialog-p4-negative-net-decision')
    await dialog.waitFor({ state: 'visible' })
    const choice = dialog.getByTestId('p4-negative-net-choice')
    const decisionOptions = await choice.locator('option').evaluateAll(options => options.map(option => ({
      value: (option as HTMLOptionElement).value,
      text: (option.textContent ?? '').trim(),
    })))
    return { person: input.person, month: input.month, selectedDecision: await choice.inputValue(), decisionOptions }
  })
}
export async function readPayslip(page: ActionPage, input: SlipKey, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'readPayslip', opts, async () => {
    await enter(page, input)
    if (input.slip) {
      const contractTabs = page.locator('[data-testid="p4-tab"][data-row-key]:not([data-row-key="assembled"])')
      const tab = input.slip === 'primary'
        ? contractTabs.filter({ hasText: 'رئيسي' }).first()
        : contractTabs.filter({ hasNotText: 'رئيسي' }).first()
      if (!await tab.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `P-4 ${input.slip} slip tab is not available for ${input.person} ${input.month}.`)
      await tab.click()
      await waitForDetails(page, input)
    }
    const lines = await page.getByTestId('p4-row').evaluateAll((items) => items.filter((item) => item.querySelector('button[title="لماذا هذا الرقم؟"]')).map((item) => {
      const text = (item.textContent ?? '').replace(/\s+/g, ' ').trim()
      const amount = item.querySelector('button[title="لماذا هذا الرقم؟"]')?.previousElementSibling?.textContent?.trim() ?? ''
      return { id: item.getAttribute('data-row-key') ?? '', type: text.split(' · ')[0] ?? '', quantity: text.match(/عدد:\s*([\d.,]+)/)?.[1] ?? null, rate: text.match(/السعر:\s*([\d.,]+)/)?.[1] ?? null, amount, text }
    }))
    const net = (await page.getByText('صافي الشخص (المُجمَّع)').locator('xpath=..').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    const versionControl = page.getByTestId('p4-version')
    const versionOptions = await versionControl.locator('option').evaluateAll((options) => options.map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: (option.textContent ?? '').trim(),
    }))).catch(() => [])
    return { person: input.person, month: input.month, slip: input.slip ?? 'current', version: await versionControl.inputValue().catch(() => ''), versionOptions, status: (await page.getByTestId('p4-status').innerText().catch(() => '')).trim(), net, lines }
  })
}
export async function readLineTrace(page: ActionPage, input: SlipKey & { line: string }, opts: ActionOptions = {}) {
  const result = await withEvidence(page, opts, { name: 'readLineTrace', screen: 'P-4', expected: 'The selected payslip line trace is visible and readable.' }, async () => {
    const existingLine = page.locator(`[data-testid="p4-row"][data-row-key="${input.line.replaceAll('"', '\\"')}"]`)
    if (!await existingLine.count()) {
      await gotoScreen(page, 'P-4', {}, { config: opts.config })
      await enter(page, input)
      if (input.slip) {
        const contractTabs = page.locator('[data-testid="p4-tab"][data-row-key]:not([data-row-key="assembled"])')
        const tab = input.slip === 'primary'
          ? contractTabs.filter({ hasText: 'رئيسي' }).first()
          : contractTabs.filter({ hasNotText: 'رئيسي' }).first()
        if (!await tab.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `P-4 ${input.slip} slip tab is not available for ${input.person} ${input.month}.`)
        await tab.click()
        await waitForDetails(page, input)
      }
    }
    const line = await businessRow(page, 'p4-row', input.line)
    return { line: input.line, trace: await trace(page, line, { keepOpen: opts.evidence === 'shot' }) }
  })
  if (opts.evidence === 'shot' && opts.evidenceKey) {
    const line = page.locator(`[data-testid="p4-row"][data-row-key="${input.line.replaceAll('"', '\\"')}"]`)
    const popover = line.locator('button[title="لماذا هذا الرقم؟"]').first().locator('xpath=following-sibling::div').first()
    await popover.evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) walker.currentNode.textContent = walker.currentNode.textContent?.replace(/#[A-Z0-9]{20,}/g, '#[record]') ?? ''
    })
    await popover.screenshot({ path: path.join((opts.config ?? loadConfig()).runDir, 'screenshots', `${opts.evidenceKey}.png`), animations: 'disabled' })
  }
  return result
}
export async function proposeOverride(page: ActionPage, input: SlipKey & { line: string; appliedValue: string; reason: string; note?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'proposeOverride', opts, async () => {
    await enter(page, input)
    const line = await businessRow(page, 'p4-row', input.line)
    const override = line.getByTestId('p4-override')
    if (await override.isDisabled()) {
      const message = await override.getAttribute('title') || 'لا يمكن تجاوز هذا البند.'
      throw new ProductError('VISIBLE_ERROR', message, { status: 409, payload: { message, controlDisabled: true } })
    }
    await override.click()
    const dialog = page.getByTestId('dialog-p4-override')
    await dialog.getByTestId('p4-applied-value').fill(input.appliedValue)
    await dialog.getByTestId('p4-override-reason').selectOption({ label: input.reason })
    if (input.note) await dialog.getByTestId('p4-override-note').fill(input.note)
    return clickAndWaitForApi(dialog.getByTestId('p4-submit-override'), { page, method: 'POST', urlPattern: '/api/overrides' })
  })
}
export async function approveOverride(page: ActionPage, input: SlipKey & { override: string; line: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'approveOverride', opts, async () => {
    await enter(page, input)
    const line = await businessRow(page, 'p4-row', input.line)
    await page.locator(`[data-testid="p4-row"][data-row-key="${input.override}"]`).first().waitFor({ state: 'visible' })
    const override = await businessRow(page, 'p4-row', input.override)
    void line
    return clickAndWaitForApi(override.getByTestId('p4-approve-override'), { page, method: 'POST', urlPattern: '/approve' })
  })
}
export async function applyOverride(page: ActionPage, input: SlipKey & { override: string; line: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-4', 'applyOverride', opts, async () => {
    await enter(page, input)
    const line = await businessRow(page, 'p4-row', input.line)
    await page.locator(`[data-testid="p4-row"][data-row-key="${input.override}"]`).first().waitFor({ state: 'visible' })
    const override = await businessRow(page, 'p4-row', input.override)
    void line
    await override.getByTestId('p4-apply-reason').fill(input.reason)
    return clickAndWaitForApi(override.getByTestId('p4-apply-override'), { page, method: 'POST', urlPattern: '/apply' })
  })
}
