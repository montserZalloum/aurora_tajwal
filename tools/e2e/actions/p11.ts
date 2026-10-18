import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type Period = { month: string; scope: string }
async function selectPeriod(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  const select = page.getByTestId('p11-period')
  await select.waitFor({ state: 'visible' })
  await page.waitForLoadState('networkidle')
  let departmentId: string | undefined
  for (let pageNumber = 0; pageNumber < 40; pageNumber++) {
    const options = await select.locator('option').evaluateAll((items) => items.map((option) => ({
      value: (option as HTMLOptionElement).value,
      text: option.textContent ?? '',
    })))
    const match = options.find((option) => option.value.includes(input.month)
      && (option.text.includes(input.scope) || option.value.includes(input.scope)))
    if (match) { await select.selectOption(match.value); return }
    const scopeOption = options.find((option) => option.text.includes(input.scope))
    if (scopeOption) {
      const separator = scopeOption.value.includes('::') ? '::' : '|'
      departmentId ??= scopeOption.value.split(separator)[0]
    }
    const next = page.getByTestId('p11-periods-pager-next')
    if (!await next.count() || await next.isDisabled()) break
    const first = await select.locator('option').first().getAttribute('value')
    await next.click()
    await page.waitForFunction((previous) => (document.querySelector('[data-testid="p11-period"] option') as HTMLOptionElement | null)?.value !== previous, first)
    await page.waitForLoadState('networkidle')
  }
  // Callers that already have the department's ULID should not need it echoed in the
  // visible option label before the historical-period deep link can use it.
  if (!departmentId && /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(input.scope)) departmentId = input.scope
  // P-11 defaults to a recent-month window. Older periods remain reachable through
  // the screen's department/period context link; use that UI route when the default
  // picker has no option for the requested month.
  if (departmentId) {
    await gotoScreen(page, 'P-11', { department: departmentId, period: input.month }, { config: opts.config })
    await page.waitForLoadState('networkidle')
    const linkedSelect = page.getByTestId('p11-period')
    await linkedSelect.waitFor({ state: 'visible' })
    const linkedValue = await linkedSelect.locator('option').evaluateAll((options, { month, scope }) => options.find((option) => {
      const item = option as HTMLOptionElement
      return item.value.includes(month) && (item.textContent?.includes(scope) || item.value.includes(scope))
    })?.getAttribute('value') ?? '', input)
    if (linkedValue) { await linkedSelect.selectOption(linkedValue); return }
  }
  throw new HarnessError('SELECTOR_NOT_FOUND', `No P-11 period for ${input.scope} ${input.month}.`)
}
export async function readReadiness(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'readReadiness', opts, async () => {
    await selectPeriod(page, input, opts)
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
      return {
        stateText: text,
        station,
        workerCount: workerCount ? Number(workerCount) : null,
        entryDate: row.getAttribute('data-entry-date'),
        clientNameAr: row.getAttribute('data-client-name-ar'),
        departmentNameAr: row.getAttribute('data-department-name-ar'),
        structuralReason: row.getAttribute('data-structural-reason'),
      }
    }))
    const withStates = approvalBlockers.map((row) => {
      const state = Object.entries(stateLabels).find(([label]) => row.stateText.includes(label))?.[1] ?? 'unknown'
      const structuralReason = row.structuralReason ?? (state === 'unknown' ? null : state)
      return {
        state,
        entryDate: row.entryDate,
        clientNameAr: row.clientNameAr,
        departmentNameAr: row.departmentNameAr,
        structuralReason,
        station: row.station,
        workerCount: row.workerCount,
        reasons: state === 'unknown' ? [] : [state],
        text: row.stateText,
      }
    })
    const noChainSummary = page.getByTestId('p11-no-chain-summary')
    const noChainSummaryText = await noChainSummary.count()
      ? (await noChainSummary.innerText()).replace(/\s+/g, ' ').trim()
      : null
    const differenceRows = page.getByTestId('p11-transmitted-difference-row')
    const transmittedDifferences = await differenceRows.count()
      ? await differenceRows.evaluateAll((rows) => rows.map((row) => ({
          id: row.getAttribute('data-row-key') ?? '',
          text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
          acknowledgeAvailable: !!row.querySelector('button'),
        })))
      : []
    const differenceSummary = transmittedDifferences.length
      ? null
      : await page.getByText(/فروقات تحويلات سابقة بانتظار الإقرار/).first().innerText().catch(async () =>
          page.getByText(/السابق\s+.+الجديد\s+.+الفرق\s+/).first().innerText().catch(() => null))
    return {
      status: (await page.getByTestId('p11-status').innerText()).trim(),
      blockers,
      approvalBlockers: withStates,
      noChainSummaryText,
      paymentRun: (await page.getByTestId('p11-payment-run-readiness').innerText().catch(() => '')).trim(),
      workflow: (await page.getByTestId('p11-workflow-gate').innerText().catch(() => '')).trim(),
      transmittedDifferences,
      transmittedDifferenceSummary: differenceSummary?.replace(/\s+/g, ' ').trim() ?? null,
      proposeEnabled: await page.getByTestId('p11-propose').isEnabled(),
      approveEnabled: await page.getByTestId('p11-approve').isEnabled(),
    }
  })
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Acknowledge an open transmitted difference through the visible P-11 reason form. */
export async function acknowledgeTransmittedDifference(page: ActionPage, input: Period & {
  person: string
  differencePeriod: string
  signedDelta: string
  reason: string
  note: string
  differenceId?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'acknowledgeTransmittedDifference', opts, async () => {
    await selectPeriod(page, input, opts)
    if (input.note.trim().length < 3) throw new HarnessError('CONFIGURATION', 'P-11 transmitted-difference acknowledgement needs a note of at least three characters.')
    if (input.differenceId && !/^[A-Za-z0-9_-]{8,64}$/.test(input.differenceId)) {
      throw new HarnessError('CONFIGURATION', 'P-11 transmitted-difference acknowledgement has an invalid difference key.')
    }
    const matchingText = new RegExp(`${escapeRegExp(input.person)}.*${escapeRegExp(input.differencePeriod)}.*${escapeRegExp(input.signedDelta)}`)
    const exactRows = page.getByTestId('p11-transmitted-difference-row')
      .filter({ hasText: input.person }).filter({ hasText: input.differencePeriod }).filter({ hasText: input.signedDelta })
    const exactCount = await exactRows.count()
    if (exactCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', 'P-11 has more than one matching transmitted difference.')
    const keyedRows = input.differenceId
      ? page.getByTestId('p11-transmitted-difference-row').and(page.locator(`[data-row-key="${input.differenceId}"]`))
      : null
    if (keyedRows && await keyedRows.count() !== 1) {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'P-11 did not render the requested transmitted-difference row key.')
    }
    const row = keyedRows?.first() ?? (exactCount === 1 ? exactRows.first() : page.getByText(matchingText).first().locator('xpath=..'))
    const rowKey = await row.getAttribute('data-row-key')
    if (!rowKey) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-11 matching transmitted difference did not expose its row key.')
    const opener = page.getByTestId(`p11-acknowledge-difference-${rowKey}`)
      .or(row.getByRole('button', { name: 'إقرار الفرق', exact: true })).first()
    await opener.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await opener.click()
    const dialog = page.getByTestId('p11-acknowledge-difference-dialog')
      .or(page.getByRole('dialog').filter({ hasText: 'إقرار فرق تحويل سابق' })).first()
    await dialog.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const reason = dialog.getByTestId('p11-acknowledge-difference-reason').or(dialog.locator('select')).first()
    await reason.selectOption({ label: input.reason })
    await dialog.getByTestId('p11-acknowledge-difference-note').or(dialog.locator('textarea')).first().fill(input.note)
    const response = await clickAndWaitForApi(dialog.getByTestId('p11-acknowledge-difference-submit')
      .or(dialog.getByRole('button', { name: 'إقرار الفرق', exact: true })).first(), {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/payroll/transmitted-differences/${escapeRegExp(rowKey)}/acknowledge(?:\\?.*)?$`),
      timeoutMs: opts.config?.timeoutMs ?? 30_000,
    })
    return { id: rowKey, status: response.status, acknowledged: response.status >= 200 && response.status < 300, response: response.json }
  })
}
export async function propose(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'proposeClose', opts, async () => {
    await selectPeriod(page, input, opts)
    return clickAndWaitForApi(page.getByTestId('p11-propose'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}
export async function withdraw(page: ActionPage, input: Period & { reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'withdrawClose', opts, async () => {
    await selectPeriod(page, input, opts)
    await page.getByTestId('p11-withdraw').click()
    const dialog = page.getByTestId('dialog-withdraw-close')
    await dialog.getByTestId('p11-withdraw-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('p11-confirm-withdraw'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}
export async function approve(page: ActionPage, input: Period, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'approveClose', opts, async () => {
    await selectPeriod(page, input, opts)
    return clickAndWaitForApi(page.getByTestId('p11-approve'), { page, method: 'POST', urlPattern: '/api/payroll/periods/' })
  })
}

export async function reopen(page: ActionPage, input: Period & { reason: string; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-11', 'reopenClosedPeriod', opts, async () => {
    await selectPeriod(page, input, opts)
    const opener = page.getByTestId('p11-reopen')
    await opener.waitFor({ state: 'visible' })
    await opener.click()
    const dialog = page.getByTestId('dialog-reopen-close')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p11-reopen-reason').selectOption({ label: input.reason })
    await dialog.getByTestId('p11-reopen-note').fill(input.note)
    return clickAndWaitForApi(dialog.getByTestId('p11-confirm-reopen'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/payroll\/periods\/[^/]+\/reopen/,
    })
  })
}
