import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { chooseMonth, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type InvoicePreview = { blockers?: Array<{ kind?: string; message_ar?: string; [key: string]: unknown }>; [key: string]: unknown }

async function selectInvoiceScope(page: ActionPage, contract: string, period: string): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new HarnessError('CONFIGURATION', 'Invoice period must be YYYY-MM.')
  const contractSelect = page.getByTestId('b2-contract')
  await contractSelect.waitFor({ state: 'visible' })
  await contractSelect.selectOption({ label: contract })
  await chooseMonth(page.getByTestId('b2-period'), period)
  await page.waitForLoadState('networkidle')
}

async function runPreview(page: ActionPage): Promise<InvoicePreview> {
  const result = await clickAndWaitForApi<InvoicePreview>(page.getByTestId('b2-preview'), {
    page,
    method: 'POST',
    urlPattern: /\/api\/invoices\/preview(?:\?|$)/,
    timeoutMs: 120_000,
  })
  await page.getByTestId('b2-preview-result').waitFor({ state: 'visible' })
  return result.json
}

export async function previewInvoice(page: ActionPage, input: { contract: string; period: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'B-2', 'previewInvoice', opts, async () => {
    await selectInvoiceScope(page, input.contract, input.period)
    const response = await runPreview(page)
    const blockers = response.blockers ?? []
    return { response, blockers, blockerCount: blockers.length }
  })
}

/** Verifies the linked invoice-template default in the visible builder and previews without selecting an override. */
export async function inspectDefaultTemplate(page: ActionPage, input: {
  contract: string; period: string; expectedTemplateName: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'B-2', 'inspectDefaultTemplate', opts, async () => {
    const catalogResponsePromise = page.waitForResponse(
      (response) => response.request().method() === 'GET' && /\/api\/invoice-templates(?:\?|$)/.test(response.url()),
      { timeout: 15_000 },
    ).catch(() => null)
    await selectInvoiceScope(page, input.contract, input.period)
    const selector = page.getByTestId('b2-template').or(
      page.locator('label').filter({ hasText: 'قالب الفاتورة' }).locator('xpath=..').locator('select'),
    ).first()
    const selectorAvailable = await selector.isVisible().catch(() => false)
    const selectorValue = selectorAvailable ? await selector.inputValue() : null
    const selectedOption = selectorAvailable ? (await selector.locator('option:checked').textContent() ?? '').trim() : null
    const catalogResponse = await catalogResponsePromise
    const templateCatalogStatus = catalogResponse?.status() ?? null
    const templateVisible = await page.getByText(input.expectedTemplateName, { exact: true }).isVisible().catch(() => false)
    const defaultMessageVisible = await page.getByText(/يُستخدم القالب المرتبط بالعقد/).isVisible().catch(() => false)
    const requestPromise = page.waitForRequest(
      (request) => request.method() === 'POST' && /\/api\/invoices\/preview(?:\?|$)/.test(request.url()),
      { timeout: 120_000 },
    )
    const response = await runPreview(page)
    const previewRequest = await requestPromise
    const previewRequestBody = previewRequest.postDataJSON() as Record<string, unknown>
    const previewVisible = await page.getByTestId('b2-preview-result').isVisible()
    return {
      selectorAvailable, selectorValue, selectedOption, templateCatalogStatus,
      expectedTemplateName: input.expectedTemplateName, templateVisible, defaultMessageVisible,
      previewRequestBody, previewVisible, response,
    }
  })
}

/** Cancel a recoverable B-2 draft through the UI with its required billing reason. */
export async function cancelDraftInvoice(page: ActionPage, input: {
  contract: string
  period: string
  invoiceId: string
  reasonCodeLabelAr: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'B-2', 'cancelDraftInvoice', opts, async () => {
    await selectInvoiceScope(page, input.contract, input.period)
    const draftBanner = page.getByText('توجد فاتورة مسوّدة لهذه الفترة', { exact: true })
    await draftBanner.waitFor({ state: 'visible' })
    const cancelButton = page.getByTestId('b2-cancel-draft').or(page.getByRole('button', { name: 'إلغاء المسوّدة', exact: true })).first()
    await cancelButton.click()
    const reason = page.getByTestId('b2-cancel-reason').or(page.getByLabel('سبب الإلغاء')).first()
    await reason.waitFor({ state: 'visible' })
    await reason.selectOption({ label: input.reasonCodeLabelAr })
    const confirm = page.getByTestId('b2-confirm-cancel').or(page.getByRole('button', { name: 'تأكيد الإلغاء', exact: true })).first()
    const response = await clickAndWaitForApi<{ invoice?: { id?: string; status?: string } }>(confirm, {
      page,
      method: 'POST',
      urlPattern: /\/api\/invoices\/[^/]+\/cancel(?:\?|$)/,
      timeoutMs: 120_000,
    })
    const invoice = response.json.invoice
    if (invoice?.id !== input.invoiceId || invoice.status !== 'cancelled') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The B-2 cancel response did not confirm the expected draft as cancelled.', {
        payload: { expectedInvoiceId: input.invoiceId, responseInvoice: invoice ?? null },
      })
    }
    await draftBanner.waitFor({ state: 'hidden' })
    return { response: response.json, invoiceId: invoice.id, status: invoice.status }
  })
}

/** Preview in the visible builder, then report its blocker refusal or issue the invoice from the confirmation dialog. */
export async function issueInvoice(page: ActionPage, input: { contract: string; period: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'B-2', 'issueInvoice', opts, async () => {
    await selectInvoiceScope(page, input.contract, input.period)
    const preview = await runPreview(page)
    const blockers = preview.blockers ?? []
    if (blockers.length) {
      const message = blockers.map((blocker) => blocker.message_ar).filter((item): item is string => typeof item === 'string' && item.length > 0).join(' · ')
      return { refused: true as const, code: 'InvoiceBlocked' as const, blockers, message, preview, source: 'preview' as const }
    }
    const issueButton = page.getByTestId('b2-issue')
    if (!await issueButton.isEnabled()) throw new HarnessError('CONFIGURATION', 'The invoice issue control is disabled after an unblocked preview.')
    await issueButton.click()
    const dialog = page.getByTestId('dialog-b2-issue')
    await dialog.waitFor({ state: 'visible' })
    try {
      const response = await clickAndWaitForApi<Record<string, unknown>>(dialog.getByTestId('b2-confirm-issue'), {
        page,
        method: 'POST',
        urlPattern: /\/api\/invoices\/[^/]+\/issue(?:\?|$)/,
        timeoutMs: 120_000,
      })
      return { refused: false as const, response: response.json, preview }
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
      const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown; details?: unknown } | null
      if (payload?.code !== 'InvoiceBlocked') throw error
      return {
        refused: true as const,
        code: 'InvoiceBlocked' as const,
        status: error.status ?? 409,
        message: [payload.messageAr, payload.message_ar].find((value): value is string => typeof value === 'string') ?? '',
        details: payload.details,
        preview,
        response: payload,
        source: 'api' as const,
      }
    }
  })
}
