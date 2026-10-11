import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

/** Opens B-4's site scope picker and returns each visible client-qualified option. */
export async function inspectSiteScopeOptions(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'B-4', 'inspectSiteScopeOptions', opts, async () => {
    const scopeKind = page.getByLabel('نوع النطاق', { exact: true })
      .or(page.getByText('نوع النطاق', { exact: true }).locator('xpath=..').getByRole('combobox')).first()
    await scopeKind.waitFor({ state: 'visible' })
    await scopeKind.selectOption('site')
    const siteScope = page.getByTestId('b4-site-scope')
      .or(page.getByText('الموقع', { exact: true }).locator('xpath=..').getByRole('combobox')).first()
    await siteScope.waitFor({ state: 'visible' })
    const options = await siteScope.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').trim(),
    })).filter((option) => option.value !== ''))
    if (options.some((option) => !option.text.includes(' · '))) {
      throw new HarnessError('AUTOMATION', 'B-4 site picker option did not include its client name.')
    }
    return options.map((option) => option.text)
  })
}
