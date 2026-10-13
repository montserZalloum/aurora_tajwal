import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { businessRow, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import type { Locator } from 'playwright-core'

export interface PayrollScope { month: string; scope: string }
export async function selectPeriod(page: ActionPage, input: PayrollScope, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'selectPeriod', opts, async () => {
    const monthPicker = page.getByTestId('p2-month')
    await monthPicker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    const availableMonths = await monthPicker.locator('option').evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value).filter(Boolean),
    )
    if (!availableMonths.includes(input.month)) {
      throw new ProductError(
        'VISIBLE_ERROR',
        `P-2 does not offer payroll month ${input.month}; available months: ${availableMonths.join(', ')}.`,
        { payload: { code: 'payroll_month_unavailable', requestedMonth: input.month, availableMonths } },
      )
    }
    await monthPicker.selectOption(input.month)
    const period = page.getByTestId('p2-period')
    await page.waitForFunction(({ month, scope }) => {
      const element = document.querySelector('[data-testid="p2-period"]') as HTMLSelectElement | null
      return !!element && [...element.options].some((option) => option.value.endsWith(`|${month}`) && (option.value.startsWith(`${scope}|`) || option.textContent?.includes(scope)))
    }, input)
    const value = await period.locator('option').evaluateAll((options, { month, scope }) => options.find((option) => {
      const item = option as HTMLOptionElement
      return item.value.endsWith(`|${month}`) && (item.value.startsWith(`${scope}|`) || item.textContent?.includes(scope))
    })?.getAttribute('value') ?? '', input)
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `No payroll period for ${input.scope} ${input.month}.`)
    await period.selectOption(value)
    await page.waitForLoadState('networkidle')
    return { month: input.month, scope: input.scope, value }
  })
}

export async function runPayroll(page: ActionPage, input: PayrollScope & { stage: 'audit' | 'post_audit' | 'payment' }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'runPayroll', opts, async () => {
    await page.getByTestId('p2-month').selectOption(input.month)
    const period = page.getByTestId('p2-period')
    await page.waitForFunction(({ month, scope }) => [...(document.querySelector('[data-testid="p2-period"]') as HTMLSelectElement | null)?.options ?? []].some((o) => o.value.endsWith(`|${month}`) && (o.value.startsWith(`${scope}|`) || o.textContent?.includes(scope))), input)
    const value = await period.locator('option').evaluateAll((options, { month, scope }) => options.find((o) => (o as HTMLOptionElement).value.endsWith(`|${month}`) && ((o as HTMLOptionElement).value.startsWith(`${scope}|`) || o.textContent?.includes(scope)))?.getAttribute('value') ?? '', input)
    await period.selectOption(value)
    await page.getByTestId('p2-version-kind').selectOption(input.stage)
    const response = await clickAndWaitForApi<Record<string, unknown>>(page.getByTestId('p2-start-run'), { page, method: 'POST', urlPattern: '/api/payroll/runs', timeoutMs: 120_000 })
    const id = String(response.json.run_id ?? response.json.id ?? '')
    await page.waitForFunction(() => /مكتمل|محجوب|فشل|مجمَّد/.test(document.querySelector('[data-testid="p2-run-status"]')?.textContent ?? ''), undefined, { timeout: 300_000 })
    return { id, sequence: response.json.sequence, status: await page.getByTestId('p2-run-status').innerText(), halts: await readBlockers(page, {}, { ...opts, evidence: 'none' }), response: response.json }
  })
}

async function runRowBySequence(page: ActionPage, sequence: number): Promise<Locator> {
  const rows = page.getByTestId('p2-row')
  const matches: Locator[] = []
  for (let index = 0; index < await rows.count(); index += 1) {
    const row = rows.nth(index)
    const sequenceCell = row.locator('[data-col-key="sequence"]')
    if (await sequenceCell.count() && (await sequenceCell.innerText()).trim() === String(sequence)) matches.push(row)
  }
  if (matches.length !== 1) {
    throw new HarnessError(
      matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
      `Could not identify one P-2 payment run with sequence ${sequence}.`,
    )
  }
  return matches[0]!
}

/** Freeze the selected latest payment run through P-2, using its visible sequence as the business key. */
export async function freezeRun(page: ActionPage, input: { runId?: string; sequence: number; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'freezeRun', opts, async () => {
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) {
      throw new HarnessError('CONFIGURATION', 'A positive payment-run sequence is required.')
    }
    const row = input.runId
      ? await businessRow(page, 'p2-row', input.runId)
      : await runRowBySequence(page, input.sequence)
    await row.click()
    const button = page.getByTestId('p2-freeze')
    await button.waitFor({ state: 'visible' })
    await button.click()
    const dialog = page.getByTestId('dialog-p2-freeze')
    await dialog.getByTestId('p2-freeze-reason').fill(input.reason)
    const response = await clickAndWaitForApi<Record<string, unknown>>(
      dialog.getByTestId('p2-confirm-freeze'),
      { page, method: 'POST', urlPattern: /\/api\/payroll\/runs\/[^/]+\/freeze$/ },
    )
    await page.getByTestId('p2-freeze-status').waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('[data-testid="p2-freeze-status"]')?.textContent?.includes('نسخة الدفع مجمّدة') ?? false)
    return { runId: input.runId, reason: input.reason, status: 'frozen', response: response.json }
  })
}

/** Start a payment run through P-2, preserving the API's BlockingItems refusal as structured evidence. */
export async function startPayment(page: ActionPage, input: PayrollScope, opts: ActionOptions = {}) {
  try {
    const result = await runPayroll(page, { ...input, stage: 'payment' }, { ...opts, evidence: 'none' })
    return { refused: false as const, response: result.response }
  } catch (error) {
    if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
    const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown; details?: unknown } | null
    if (payload?.code !== 'BlockingItems' || typeof payload.details !== 'object' || payload.details === null) throw error
    return {
      refused: true as const,
      code: 'BlockingItems' as const,
      status: error.status ?? 409,
      message: [payload.messageAr, payload.message_ar].find((value): value is string => typeof value === 'string') ?? '',
      details: payload.details,
      response: payload,
    }
  }
}

export async function readRuns(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'readRuns', opts, async () => {
    const table = page.locator('table').first()
    // DataTable's empty-state message is a tbody row, but is not a payroll run.
    if (await table.getByTestId('p2-row').count() === 0) return []
    return readTable(table)
  })
}

export async function readBlockers(page: ActionPage, _input: object = {}, opts: ActionOptions = {}): Promise<Array<Record<string, string>>> {
  // A run may have no blockers and therefore no blocker table.
  if (!page.url().includes('/payroll/run')) return onScreen(page, 'P-2', 'readBlockers', opts, async () => readBlockers(page))
  const card = page.getByText('قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها').locator('xpath=ancestor::*[.//table][1]')
  if (!await card.count()) return []
  return readTable(card.locator('table').first())
}

export async function proposeNegativeNetDecision(page: ActionPage, input: { rowKey: string; choice: string; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'proposeNegativeNetDecision', opts, async () => {
    const row = await businessRow(page, 'p2-row', input.rowKey)
    await row.getByTestId('p2-negative-net-decision').click()
    const dialog = page.getByTestId('dialog-p2-negative-net-decision')
    await dialog.getByTestId('p2-negative-net-choice').selectOption({ label: input.choice }).catch(async () => dialog.getByTestId('p2-negative-net-choice').selectOption(input.choice))
    await dialog.getByTestId('p2-negative-net-note').fill(input.note)
    return clickAndWaitForApi(dialog.getByTestId('p2-negative-net-propose'), { page, method: 'POST', urlPattern: '/api/payroll/' })
  })
}
