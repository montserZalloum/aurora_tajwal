import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type Period = { month: string; scope: string }
async function selectPeriod(page: ActionPage, input: Period) {
  const select = page.getByTestId('p11-period')
  await select.waitFor({ state: 'visible' })
  await page.waitForLoadState('networkidle')
  for (let pageNumber = 0; pageNumber < 40; pageNumber++) {
    const value = await select.locator('option').evaluateAll((options, { month, scope }) => options.find((option) => (option as HTMLOptionElement).value.includes(month) && (option.textContent?.includes(scope) || (option as HTMLOptionElement).value.includes(scope)))?.getAttribute('value') ?? '', input)
    if (value) { await select.selectOption(value); return }
    const next = page.getByTestId('p11-periods-pager-next')
    if (!await next.count() || await next.isDisabled()) break
    const first = await select.locator('option').first().getAttribute('value')
    await next.click()
    await page.waitForFunction((previous) => (document.querySelector('[data-testid="p11-period"] option') as HTMLOptionElement | null)?.value !== previous, first)
    await page.waitForLoadState('networkidle')
  }
  throw new HarnessError('SELECTOR_NOT_FOUND', `No P-11 period for ${input.scope} ${input.month}.`)
}
export async function readReadiness(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'readReadiness', opts, async () => {
    await selectPeriod(page, input)
    await page.waitForLoadState('networkidle')
    const blockerCard = page.locator('section.card').filter({ has: page.getByText('عناصر الطابور الحاجبة للإقفال — بالنوع ومالكها', { exact: true }) })
    const blockers = await blockerCard.getByTestId('p11-row').evaluateAll((rows) => rows.map((row) => ({ key: row.getAttribute('data-row-key') ?? '', text: (row.textContent ?? '').replace(/\s+/g, ' ').trim() })))
    const stateLabels: Record<string, string> = {
      'كشف غير موقّع': 'unsigned',
      'لم يُفتح الكشف': 'no_sheet',
      'بانتظار المحطة': 'in_chain',
      'أُعيد إلى المحطة': 'returned',
      'بلا سلسلة اعتماد': 'no_chain',
      'سجل بلا قسم — لا كشف يومي له': 'no_department',
      'تغيّر بعد اكتمال الاعتماد': 'changed_after_approval',
      'تغيّر الكشف بعد احتساب الدفعة — أعِد احتساب دفعة جديدة': 'changed_since_run_start',
    }
    const approvalBlockers = await page.getByTestId('p11-unapproved-day').evaluateAll((rows) => rows.map((row) => {
      const text = (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim()
      const workerCount = text.match(/(?:^|\s)(\d+)\s*عامل(?:\s|$)/)?.[1]
      const station = text.match(/عند\s+(.+?)(?:\s+منذ\s+|$)/)?.[1]?.trim() ?? null
      return { stateText: text, station, workerCount: workerCount ? Number(workerCount) : null }
    }))
    const withStates = approvalBlockers.map((row) => {
      const state = Object.entries(stateLabels).find(([label]) => row.stateText.includes(label))?.[1] ?? 'unknown'
      return { state, station: row.station, workerCount: row.workerCount, reasons: state === 'unknown' ? [] : [state], text: row.stateText }
    })
    return {
      status: (await page.getByTestId('p11-status').innerText()).trim(),
      blockers,
      approvalBlockers: withStates,
      paymentRun: (await page.getByTestId('p11-payment-run-readiness').innerText().catch(() => '')).trim(),
    }
  })
}
export async function propose(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'proposeClose', opts, async () => {
    await selectPeriod(page, input)
    return clickAndWaitForApi(page.getByTestId('p11-propose'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}
export async function withdraw(page: ActionPage, input: Period & { reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'withdrawClose', opts, async () => {
    await selectPeriod(page, input)
    await page.getByTestId('p11-withdraw').click()
    const dialog = page.getByTestId('dialog-withdraw-close')
    await dialog.getByTestId('p11-withdraw-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('p11-confirm-withdraw'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}
export async function approve(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'approveClose', opts, async () => {
    await selectPeriod(page, input)
    return clickAndWaitForApi(page.getByTestId('p11-approve'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}
