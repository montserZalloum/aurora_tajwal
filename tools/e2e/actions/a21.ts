import { clickAndWaitForApi, ProductError } from '../index.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export async function listReasonCodes(page: ActionPage, input: { domain?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-21', 'listReasonCodes', opts, async () => {
    const filter = page.getByTestId('a21-domain-filter')
    const current = await filter.inputValue()
    const responsePromise = input.domain && current !== input.domain ? page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/reason-codes')) : undefined
    if (input.domain && current !== input.domain) await filter.selectOption(input.domain)
    const response = responsePromise ? await responsePromise : null
    if (response && !response.ok()) throw new ProductError('API_NON_2XX', `A-21 list HTTP ${response.status()}`)
    return readTable(page.locator('main table').first())
  })
}

export async function addReasonCode(page: ActionPage, input: { domain: string; nameAr: string; nameEn?: string; requiresNote?: boolean; requiresApproval?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-21', 'addReasonCode', opts, async () => {
    await page.getByTestId('a21-add-reason').click()
    const dialog = page.getByTestId('dialog-create-reason-code')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a21-domain').selectOption(input.domain)
    await dialog.getByTestId('a21-name-ar').fill(input.nameAr)
    if (input.nameEn) await dialog.getByTestId('a21-name-en').fill(input.nameEn)
    if (input.requiresNote) await dialog.getByTestId('a21-requires-note').check()
    if (input.requiresApproval) await dialog.getByTestId('a21-requires-approval').check()
    return clickAndWaitForApi(dialog.getByTestId('a21-save'), { page, method: 'POST', urlPattern: '/api/reason-codes' })
  })
}

/** Reads the create form's visible labels and controls so callers can verify it has no obsolete code field. */
export async function inspectReasonCreateForm(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-21', 'inspectReasonCreateForm', opts, async () => {
    await page.getByTestId('a21-add-reason').click()
    const dialog = page.getByTestId('dialog-create-reason-code')
    await dialog.waitFor({ state: 'visible' })
    const labels = (await dialog.locator('label').allTextContents()).map(label => label.trim())
    const controls = await dialog.locator('input, select, textarea').evaluateAll(nodes => nodes.map(node => ({
      tag: node.tagName.toLowerCase(),
      name: (node as HTMLInputElement).name,
      testId: node.getAttribute('data-testid'),
    })))
    await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    return { labels, controls }
  })
}
