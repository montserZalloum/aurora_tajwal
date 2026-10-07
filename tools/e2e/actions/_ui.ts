import type { Locator, Page } from 'playwright-core'
import { actorForContext } from '../auth.js'
import { clickAndWaitForApi, visibleError } from '../act.js'
import { loadConfig } from '../config.js'
import { step } from '../evidence.js'
import { HarnessError, ProductError, asHarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import type { ActionOptions } from './types.js'

export async function withEvidence<T>(page: Page, opts: ActionOptions, spec: { name: string; screen: string; expected: string }, fn: () => Promise<T>): Promise<T> {
  if (!opts.evidence || opts.evidence === 'none') {
    try { return await fn() }
    catch (error) {
      if (error instanceof ProductError) throw error
      throw asHarnessError(error, 'AUTOMATION', `Could not complete ${spec.name} on ${spec.screen}.`)
    }
  }
  if (opts.evidence === 'shot' && !opts.evidenceKey) throw new HarnessError('CONFIGURATION', 'evidenceKey is required for shot evidence.')
  return step(page, { ...spec, actor: actorForContext(page.context()) ?? 'unknown', action: spec.name }, fn,
    opts.config ?? loadConfig(), { evidence: opts.evidence, evidenceKey: opts.evidenceKey })
}

export async function onScreen<T>(page: Page, screen: string, name: string, opts: ActionOptions, fn: () => Promise<T>, params: Record<string, string> = {}): Promise<T> {
  return withEvidence(page, opts, { name, screen, expected: `${name} completed on ${screen}` }, async () => {
    await gotoScreen(page, screen, params, { config: opts.config })
    return fn()
  })
}

export function byTestIdOrText(page: Page, id: string, role: 'button' | 'link', text: string | RegExp): Locator {
  const preferred = page.getByTestId(id)
  // The locator choice is resolved at action time so older builds still work.
  return preferred.or(page.getByRole(role, { name: text })).first()
}

export async function openDialog(page: Page, opener: Locator, name: string): Promise<Locator> {
  await opener.click()
  const dialog = page.getByTestId(`dialog-${name}`)
  await dialog.waitFor({ state: 'visible' })
  return dialog
}

export async function cancelDialog(dialog: Locator): Promise<void> {
  await dialog.getByTestId('dialog-cancel').click()
  await dialog.waitFor({ state: 'hidden' })
}

export async function confirmDialog<T = unknown>(page: Page, dialog: Locator, method: string, urlPattern: string | RegExp, buttonId = 'dialog-confirm') {
  return clickAndWaitForApi<T>(dialog.getByTestId(buttonId), { page, method, urlPattern })
}

export async function choose(control: Locator, value: string): Promise<void> {
  if (await control.locator('select').count()) {
    await control.locator('select').first().selectOption({ label: value })
    return
  }
  const combobox = control.locator('input[role="combobox"]').first()
  if (await combobox.count()) {
    await combobox.click()
    const option = control.getByRole('option', { name: value, exact: true }).first()
    await option.waitFor({ state: 'visible' })
    await option.click()
    return
  }
  const tag = await control.evaluate((node) => node.tagName.toLowerCase())
  if (tag === 'select') {
    await control.selectOption({ label: value }).catch(async () => control.selectOption(value))
    return
  }
  await control.click()
  const option = control.page().getByRole('option', { name: value, exact: true }).or(control.page().getByText(value, { exact: true })).last()
  await option.click()
}

/** Choose a workflow rejection code through the reason select. The current API sends
 *  `id` and `name_ar`, so builds without a code-bearing option use the supplied visible
 *  label fallback while the input still records the stable business code. */
export async function chooseWorkflowReason(
  control: Locator,
  reason: { code: string; label: string },
  optionTestId: string,
): Promise<void> {
  const escapedCode = reason.code.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
  const codeOption = control.locator(`option[data-testid="${optionTestId}"][data-row-key="${escapedCode}"]`)
  if (await codeOption.count()) {
    const value = await codeOption.getAttribute('value')
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `Workflow reason ${reason.code} has no selectable value.`)
    await control.selectOption(value)
    return
  }
  await choose(control, reason.label)
}

/**
 * Choose a route through the approval picker using the station labels a QA case knows.
 * `final` follows the first available required hop until the final station is selectable.
 * Each picker is the app's real SearchSelect; this helper only drives its visible UI.
 */
export async function chooseApprovalRoute(page: Page, pickerTestId: string, route: readonly string[] | 'final'): Promise<void> {
  const maxHops = 12
  for (let index = 0; index < maxHops; index += 1) {
    const field = page.getByTestId(`${pickerTestId}-destination-${index + 1}`)
    if (!await field.count()) {
      if (route !== 'final' && index < route.length) {
        throw new HarnessError('SELECTOR_NOT_FOUND', `Approval route ended before destination ${index + 1}.`)
      }
      return
    }
    await field.waitFor({ state: 'visible' })
    const input = field.locator('input[role="combobox"]')
    if (route !== 'final' && index >= route.length) {
      throw new HarnessError('CONFIGURATION', `Approval route is missing carry-through destination ${index + 1}.`)
    }
    await input.click()
    const wanted = route === 'final' ? null : route[index]
    if (wanted) await input.fill(wanted)
    const options = field.getByRole('option')
    const finalOption = options.filter({ hasText: 'المحطة النهائية' }).first()
    const option = route === 'final'
      ? (await finalOption.count()) ? finalOption : options.first()
      : options.filter({ hasText: wanted! }).first()
    if (!await option.count()) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `Approval destination ${wanted ?? 'final'} is not available.`)
    }
    await option.waitFor({ state: 'visible' })
    await option.click()

    const next = page.getByTestId(`${pickerTestId}-destination-${index + 2}`)
    if (route !== 'final' && index + 1 < route.length) {
      await next.waitFor({ state: 'visible' })
      continue
    }
    if (route !== 'final') {
      if (await next.isVisible().catch(() => false)) {
        throw new HarnessError('CONFIGURATION', `Approval route has an unselected carry-through destination ${index + 2}.`)
      }
      return
    }
    if (!await next.isVisible().catch(() => false)) return
  }
  throw new HarnessError('CONFIGURATION', 'Approval route exceeded the supported station count.')
}

export async function choosePerson(page: Page, key: string, inputId = 'person-picker-input', optionId = 'person-picker-option'): Promise<void> {
  // Pages that gained a dedicated picker id after e4e84ab0 still work on
  // earlier builds, where PersonPicker used its shared default id.
  if (!await page.getByTestId(inputId).count()) { inputId = 'person-picker-input'; optionId = 'person-picker-option' }
  const input = page.getByTestId(inputId).first()
  await input.fill(key)
  const option = page.getByTestId(optionId).filter({ hasText: key }).first()
  await option.waitFor({ state: 'visible' })
  await option.click()
}

export async function monthPicker(page: Page, id: string): Promise<Locator> {
  return await page.getByTestId(id).count() ? page.getByTestId(id) : page.locator('[data-month-picker]').first()
}

/** Resolve a person's UI route through the employee register. No API shortcut. */
export async function openPersonScreen(page: Page, key: string, screen: 'E-2' | 'E-3', opts: ActionOptions = {}): Promise<string> {
  await gotoScreen(page, 'E-1', {}, { config: opts.config })
  const search = page.getByTestId('e1-search')
  await search.fill(key)
  const results = page.getByTestId('e1-row').filter({ hasText: key })
  try {
    await results.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
  } catch {
    throw new HarnessError('SELECTOR_NOT_FOUND', `E-1 search returned no visible employee row for ${key}.`)
  }
  const found = await businessRow(page, 'e1-row', key)
  await found.click()
  const button = screen === 'E-2' ? 'e1-full-profile' : 'e1-manage-contracts'
  await page.getByTestId(button).click()
  await page.waitForURL(new RegExp(screen === 'E-2' ? '/employee/file' : '/employee/contracts'))
  const url = new URL(page.url())
  const id = url.searchParams.get('id') ?? url.searchParams.get('person')
  if (!id) throw new HarnessError('NAVIGATION', `Register did not route ${key} to ${screen}.`)
  return id
}

export async function chooseMonth(control: Locator, month: string): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HarnessError('CONFIGURATION', 'Month must be YYYY-MM.')
  if (await control.locator('select').count()) {
    const select = control.locator('select').first()
    const currentYear = await select.locator('option').first().getAttribute('value').then((value) => value?.slice(0, 4) ?? '')
    const desiredYear = month.slice(0, 4)
    if (currentYear && currentYear !== desiredYear) {
      const button = Number(currentYear) > Number(desiredYear) ? '[aria-label="السنة السابقة"]' : '[aria-label="السنة التالية"]'
      for (let year = Number(currentYear); year !== Number(desiredYear); year += Number(currentYear) > Number(desiredYear) ? -1 : 1) await control.locator(button).click()
    }
    await select.selectOption(month)
    return
  }
  const tag = await control.evaluate((node) => node.tagName.toLowerCase())
  if (tag === 'select') await control.selectOption(month)
  else if (tag === 'input') await control.fill(month)
  else {
    await control.click()
    await control.page().getByRole('option', { name: month }).click()
  }
}

export async function businessRow(page: Page, testId: string, key: string): Promise<Locator> {
  const exact = page.locator(`[data-testid="${testId}"][data-row-key="${key.replaceAll('"', '\\"')}"]`)
  if (await exact.count()) return exact.first()
  const alias = page.getByTestId(testId).filter({ hasText: key })
  const count = await alias.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one ${testId} row for ${key}.`)
  return alias
}

export async function readTable(table: Locator): Promise<Array<Record<string, string>>> {
  return table.evaluate((element) => {
    const headers = Array.from(element.querySelectorAll('thead th')).map((h) => (h.getAttribute('data-col-key') || h.textContent || '').trim())
    return Array.from(element.querySelectorAll('tbody tr')).map((tr) => Object.fromEntries(Array.from(tr.querySelectorAll('td')).map((td, index) => [td.getAttribute('data-col-key') || headers[index] || String(index), (td.textContent || '').trim()])))
  })
}

export async function feedback(page: Page, expected?: string | RegExp): Promise<string> {
  const error = await visibleError(page)
  if (error) throw new ProductError('VISIBLE_ERROR', error)
  const notice = page.getByTestId('toast').or(page.locator('[role="status"], [role="alert"], [data-testid$="-callout"]')).filter({ visible: true }).first()
  await notice.waitFor({ state: 'visible' })
  const message = (await notice.innerText()).trim()
  if (expected && !(typeof expected === 'string' ? message.includes(expected) : expected.test(message))) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
  return message
}

export async function readLineTrace(page: Page, line: Locator, options: { keepOpen?: boolean } = {}): Promise<string> {
  void page
  const trigger = line.locator('button[title="لماذا هذا الرقم؟"]').first()
  const backdrop = page.locator('span.fixed.inset-0.z-40')
  if (await backdrop.isVisible().catch(() => false)) {
    await backdrop.click({ position: { x: 1, y: 1 } })
    await backdrop.waitFor({ state: 'hidden' })
  }
  await trigger.click()
  const popover = trigger.locator('xpath=following-sibling::div').first()
  await popover.waitFor({ state: 'visible' })
  const text = (await popover.innerText()).trim()
  if (options.keepOpen) await popover.evaluate((element) => { element.scrollTop = element.scrollHeight })
  if (!options.keepOpen) {
    await backdrop.click({ position: { x: 1, y: 1 } })
    await popover.waitFor({ state: 'hidden' })
  }
  return text
}
