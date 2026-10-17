import type { AdvanceReconciliationResponse } from '@tajwal/contracts'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { byTestIdOrText, choosePerson, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type P6RowInput = { id: string }

function safeId(value: string, label: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new HarnessError('CONFIGURATION', `P-6 ${label} is not a safe identifier.`)
}

/** Open a scoped request window for the period in which P-6 entry is being performed. */
export async function openRequestWindow(page: ActionPage, input: { scope?: string; opensAt: string; closesAt: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-6', 'openRequestWindow', opts, async () => {
    await page.getByTestId('p6-open-window').click()
    const dialog = page.getByTestId('dialog-p6-window')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p6-window-scope').fill(input.scope ?? 'all')
    await dialog.getByTestId('p6-window-opens').fill(input.opensAt)
    await dialog.getByTestId('p6-window-closes').fill(input.closesAt)
    return clickAndWaitForApi(dialog.getByTestId('p6-submit-window'), {
      page, method: 'POST', urlPattern: '/api/advance-windows',
    })
  })
}

/** Request one advance through the visible P-6 form. */
export async function requestAdvance(page: ActionPage, input: {
  person: string
  amount: string
  issueDate: string
  firstDuePeriod: string
  instalmentCount: number
}, opts: ActionOptions = {}) {
  if (!/^\d+(?:\.\d{1,4})?$/.test(input.amount) || !Number.isInteger(input.instalmentCount) || input.instalmentCount < 1) {
    throw new HarnessError('CONFIGURATION', 'P-6 request requires a decimal amount and positive whole instalment count.')
  }
  if (!/^\d{4}-\d{2}$/.test(input.firstDuePeriod) || !/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) {
    throw new HarnessError('CONFIGURATION', 'P-6 issue date or first due month has an invalid format.')
  }
  return onScreen(page, 'P-6', 'requestAdvance', opts, async () => {
    await page.getByTestId('p6-request').waitFor({ state: 'visible' })
    await page.getByTestId('p6-request').click()
    const dialog = page.getByTestId('dialog-p6-request')
    await dialog.waitFor({ state: 'visible' })
    await choosePerson(page, input.person, 'p6-person-input', 'p6-person-option')
    await dialog.getByTestId('p6-new-amount').fill(input.amount)
    await dialog.getByTestId('p6-issue-date').fill(input.issueDate)
    const month = dialog.getByTestId('p6-first-due-period-month').or(dialog.getByLabel('الشهر', { exact: true })).last()
    await month.selectOption(input.firstDuePeriod)
    await dialog.getByTestId('p6-schedule-mode-option-count').click()
    await dialog.getByTestId('p6-instalment-count').fill(String(input.instalmentCount))
    return clickAndWaitForApi(dialog.getByTestId('p6-submit-request'), {
      page, method: 'POST', urlPattern: '/api/advances',
    })
  })
}

async function row(page: ActionPage, id: string) {
  safeId(id, 'advance id')
  const target = page.locator(`tr[data-testid="p6-row"][data-row-key="${id}"]`)
  await target.waitFor({ state: 'visible' })
  return target
}

export async function reviewAdvance(page: ActionPage, input: P6RowInput & { approvedAmount: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-6', 'reviewAdvance', opts, async () => {
    const target = await row(page, input.id)
    await target.getByTestId('p6-review').click()
    const dialog = page.getByTestId('dialog-p6-review')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p6-approved-amount').fill(input.approvedAmount)
    return clickAndWaitForApi(dialog.getByTestId('p6-submit-review'), {
      page, method: 'POST', urlPattern: `/api/advances/${input.id}/review`,
    })
  })
}

export async function approveAdvance(page: ActionPage, input: P6RowInput, opts: ActionOptions = {}) {
  return onScreen(page, 'P-6', 'approveAdvance', opts, async () => {
    const target = await row(page, input.id)
    return clickAndWaitForApi(target.getByTestId('p6-approve'), {
      page, method: 'POST', urlPattern: `/api/advances/${input.id}/approve`,
    })
  })
}

export async function voucherAdvance(page: ActionPage, input: P6RowInput & { voucherNo: string }, opts: ActionOptions = {}) {
  if (!input.voucherNo.trim()) throw new HarnessError('CONFIGURATION', 'P-6 voucher number is required by INV-17.')
  return onScreen(page, 'P-6', 'voucherAdvance', opts, async () => {
    const target = await row(page, input.id)
    await target.getByTestId('p6-voucher').click()
    const dialog = page.getByTestId('dialog-p6-voucher')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p6-voucher-no').fill(input.voucherNo)
    return clickAndWaitForApi(dialog.getByTestId('p6-save-voucher'), {
      page, method: 'POST', urlPattern: `/api/advances/${input.id}/voucher`,
    })
  })
}

export async function disburseAdvance(page: ActionPage, input: P6RowInput, opts: ActionOptions = {}) {
  return onScreen(page, 'P-6', 'disburseAdvance', opts, async () => {
    const target = await row(page, input.id)
    return clickAndWaitForApi(target.getByTestId('p6-disburse'), {
      page, method: 'POST', urlPattern: `/api/advances/${input.id}/disburse`,
    })
  })
}

/** Explicitly reconcile the selected P-6 month and let the server raise any matching review item. */
export async function raiseReconciliation(page: ActionPage, input: { period: string }, opts: ActionOptions = {}) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(input.period)) {
    throw new HarnessError('CONFIGURATION', 'P-6 reconciliation requires a valid YYYY-MM period.')
  }
  return onScreen(page, 'P-6', 'raiseReconciliation', opts, async () => {
    await page.getByTestId('p6-reconciliation-period-month').selectOption(input.period)
    return clickAndWaitForApi<AdvanceReconciliationResponse>(
      byTestIdOrText(page, 'p6-reconcile-now', 'button', 'مطابقة الآن'),
      { page, method: 'POST', urlPattern: /\/api\/advances\/reconciliation(?:\?.*)?$/ },
    )
  })
}

/** Read the selected P-6 reconciliation period without raising queue items. */
export async function readReconciliation(page: ActionPage, input: { period: string }, opts: ActionOptions = {}) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(input.period)) {
    throw new HarnessError('CONFIGURATION', 'P-6 reconciliation requires a valid YYYY-MM period.')
  }
  return onScreen(page, 'P-6', 'readReconciliation', opts, async () => {
    const period = page.getByTestId('p6-reconciliation-period-month')
    await period.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const matches = (response: import('playwright-core').Response) => {
      const url = new URL(response.url())
      return response.request().method() === 'GET'
        && url.pathname === '/api/advances/reconciliation'
        && url.searchParams.get('cycle') === input.period
    }
    const responsePromise = page.waitForResponse(matches, { timeout: opts.config?.timeoutMs ?? 30_000 })
    const current = await period.inputValue()
    if (current === input.period) {
      const other = await period.locator('option').evaluateAll((options, desired) =>
        options.map((option) => (option as HTMLOptionElement).value).find((value) => value && value !== desired) ?? '', input.period)
      if (other) await period.selectOption(other)
      else await page.reload()
    }
    await period.selectOption(input.period)
    const response = await responsePromise
    let json: unknown
    try { json = await response.json() } catch (cause) {
      throw new HarnessError('AUTOMATION', 'P-6 reconciliation read returned invalid JSON.', { cause })
    }
    return {
      status: response.status(),
      json,
      reconcileButtonVisible: await page.getByTestId('p6-reconcile-now').isVisible().catch(() => false),
    }
  })
}

/** Read the chosen advance's rendered instalment rows from P-6. Keep the details dialog open when the caller needs visible evidence. */
export async function readInstallments(page: ActionPage, input: P6RowInput & { keepOpen?: boolean }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-6', 'readInstallments', opts, async () => {
    const existingDialog = page.getByTestId('dialog-p6-installments')
    if (await existingDialog.isVisible().catch(() => false)) {
      await existingDialog.getByTestId('dialog-confirm').click()
      await existingDialog.waitFor({ state: 'hidden' })
    }
    const target = await row(page, input.id)
    await target.getByTestId('p6-installments').click()
    const dialog = page.getByTestId('dialog-p6-installments')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p6-row').first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const rows = await dialog.getByTestId('p6-row').evaluateAll(nodes => nodes.map(node => ({
      key: node.getAttribute('data-row-key') ?? '',
      text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    })))
    if (!input.keepOpen) await dialog.getByTestId('dialog-confirm').click()
    return { advanceId: input.id, rows }
  })
}
