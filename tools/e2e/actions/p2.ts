import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { businessRow, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export interface PayrollScope { month: string; scope: string }
export async function selectPeriod(page: ActionPage, input: PayrollScope, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'selectPeriod', opts, async () => {
    await page.getByTestId('p2-month').selectOption(input.month)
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
  return onScreen(page, 'P-2', 'readRuns', opts, async () => readTable(page.locator('table').first()))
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
