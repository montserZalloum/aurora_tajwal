import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { chooseApprovalRoute, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import { acceptOutOfRosterViaDailySheet } from './t1.js'

/** Positive T-2 out-of-roster acceptance remains implemented by the existing shared action. */
export { acceptOutOfRosterViaDailySheet }

export type DailySheetScope = { date: string; site: string; department: string }

async function selectDailySheet(page: ActionPage, input: DailySheetScope): Promise<void> {
  await page.getByTestId('t2-date').fill(input.date)
  const site = page.getByTestId('t2-site')
  await site.selectOption({ label: input.site }).catch(async () => site.selectOption(input.site))
  const department = page.getByTestId('t2-department')
  try {
    await department.locator('option').filter({ hasText: input.department }).first().waitFor({ state: 'attached', timeout: 15_000 })
  } catch {
    throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 department ${input.department} did not load after selecting its site.`)
  }
  const departmentValue = await department.locator('option').evaluateAll((options, label) =>
    options.find((option) => (option.textContent ?? '').includes(label as string))?.getAttribute('value') ?? '',
    input.department,
  )
  if (!departmentValue) throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 department ${input.department} is absent from the picker.`)
  await department.selectOption(departmentValue)
  await page.getByTestId('t2-row').first().waitFor({ state: 'visible' })
}

export async function readDailySheet(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheet', opts, async () => {
    await selectDailySheet(page, input)
    const rows = await readTable(page.locator('main table').first())
    return { date: input.date, sheet: { date: input.date, site: input.site, department: input.department }, rows }
  })
}

/**
 * Open the department/day in T-2, then request the server's documented materialising
 * list shape (`department` + `date`). Build 3dcd8d4a's T-2 screen also sends `site`,
 * `page`, and `limit`, which the server deliberately does not treat as a materialising
 * request. This keeps setup on the real T-2 GET path without inserting a row in SQL.
 */
export async function materialiseDailySheetFromT2(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'materialiseDailySheetFromT2', opts, async () => {
    await selectDailySheet(page, input)
    const departmentId = await page.getByTestId('t2-department').inputValue()
    const result = await page.evaluate(async ({ departmentId, date }) => {
      const query = new URLSearchParams({ department: departmentId, date })
      const response = await fetch(`/api/daily-sheets?${query.toString()}`, { credentials: 'include' })
      let payload: { rows?: Array<{ id?: string; status?: string }> } = {}
      try { payload = await response.json() as typeof payload } catch { /* status is reported below */ }
      return { status: response.status, rows: payload.rows ?? [] }
    }, { departmentId, date: input.date })
    if (result.status < 200 || result.status >= 300) {
      throw new ProductError('API_NON_2XX', `The T-2 department/day GET returned HTTP ${result.status}.`, { status: result.status, payload: result })
    }
    if (result.rows.length !== 1 || !result.rows[0]?.id) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `The T-2 department/day GET returned ${result.rows.length} sheet rows; expected one.`)
    }
    await page.reload({ waitUntil: 'domcontentloaded' })
    await selectDailySheet(page, input)
    return { date: input.date, sheetId: result.rows[0].id, status: result.rows[0].status ?? '', rowCount: result.rows.length }
  })
}

/** Create one worker-day from the T-2 grid as the department preparer. */
export async function createManualWorkerDay(page: ActionPage, input: DailySheetScope & {
  worker: string; hours: string; reason: string; note?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'createManualWorkerDay', opts, async () => {
    await selectDailySheet(page, input)
    const rows = page.getByTestId('t2-row').filter({ hasText: input.worker })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one T-2 worker row for ${input.worker}.`)
    const reasonSelect = page.getByTestId('t2-manual-reason')
    const reasonOptions = reasonSelect.locator('option').filter({ hasText: input.reason })
    const reasonCount = await reasonOptions.count()
    if (reasonCount !== 1) throw new HarnessError(reasonCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one T-2 manual-entry reason for ${input.reason}.`)
    const reasonValue = await reasonOptions.getAttribute('value')
    if (!reasonValue) throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 manual-entry reason ${input.reason} has no value.`)
    await reasonSelect.selectOption(reasonValue)
    const note = page.getByTestId('t2-manual-note')
    if (await note.count()) {
      if (!input.note) throw new HarnessError('CONFIGURATION', 'The selected T-2 manual-entry reason requires a note.')
      await note.fill(input.note)
    }
    const hours = rows.getByTestId('t2-hours')
    const responsePromise = page.waitForResponse((response) =>
      response.request().method() === 'POST' && /\/api\/attendance\/manual(?:\?|$)/.test(new URL(response.url()).pathname),
      { timeout: opts.config?.timeoutMs ?? 30_000 },
    )
    await hours.fill(input.hours)
    await hours.press('Enter')
    const response = await responsePromise
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok()) throw new ProductError('API_NON_2XX', `T-2 manual attendance returned HTTP ${response.status()}.`, { status: response.status(), payload })
    return { status: response.status(), url: response.url(), method: response.request().method(), json: payload }
  })
}

/** Verify the UI omits a required-station skip, then probe the server's raw sign endpoint. */
export async function probeDirectInvalidNextStation(page: ActionPage, input: DailySheetScope & {
  sheetId: string; destinationStationId: string; destinationRole: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'probeDirectInvalidNextStation', opts, async () => {
    await selectDailySheet(page, input)
    await page.getByTestId('t2-sign-off').click()
    const dialog = page.getByTestId('dialog-sign-off-attendance')
    await dialog.waitFor({ state: 'visible' })
    const route = dialog.getByTestId('t2-route')
    const firstDestination = route.getByTestId('t2-route-destination-1')
    const routeInput = firstDestination.locator('input[role="combobox"]')
    if (await routeInput.count()) await routeInput.click()
    const offered = await firstDestination.getByRole('option').allInnerTexts().catch(() => [])
    if (offered.some((text) => text.includes(input.destinationRole))) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 offered the required-station skip destination ${input.destinationRole}.`)
    }
    await dialog.getByRole('button', { name: 'تراجع', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const result = await page.evaluate(async ({ sheetId, destinationStationId }) => {
      const response = await fetch(`/api/daily-sheets/${encodeURIComponent(sheetId)}/sign`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signed_by: null, note: null, route: [destinationStationId] }),
      })
      let payload: { code?: string; messageAr?: string; message_ar?: string; message?: string } = {}
      try { payload = await response.json() as typeof payload } catch { /* status still identifies an HTTP refusal */ }
      return { status: response.status, code: payload.code ?? '', message: payload.messageAr ?? payload.message_ar ?? payload.message ?? '' }
    }, input)
    if (result.status !== 422 || result.code !== 'InvalidNextStation') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `Required-station skip returned HTTP ${result.status} ${result.code}; expected 422 InvalidNextStation.`, { status: result.status, payload: result })
    }
    return { ...result, offered }
  })
}

/** The sheet origin can sign/send its sheet but never reject it. */
export async function assertOriginCannotReject(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'assertOriginCannotReject', opts, async () => {
    await selectDailySheet(page, input)
    const row = page.getByTestId('t2-row').first()
    const controls = await row.locator('button').evaluateAll((buttons) => buttons
      .map((button) => [button.getAttribute('data-testid'), button.getAttribute('aria-label'), button.getAttribute('title'), button.textContent]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim())
      .filter((label) => /reject|رفض/i.test(label)))
    if (controls.length) throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 origin exposed a reject control.')
    return { rejectControlCount: 0 }
  })
}

async function signSheet(
  page: ActionPage,
  input: DailySheetScope & { route: readonly string[] | 'final' },
  name: string,
  urlPattern: RegExp,
  opts: ActionOptions,
) {
  return onScreen(page, 'T-2', name, opts, async () => {
    await selectDailySheet(page, input)
    await page.getByTestId('t2-sign-off').click()
    const dialog = page.getByTestId('dialog-sign-off-attendance')
    await dialog.waitFor({ state: 'visible' })
    await chooseApprovalRoute(page, 't2-route', input.route)
    return clickAndWaitForApi(page.getByTestId('t2-confirm-sign-off'), {
      page,
      method: 'POST',
      urlPattern,
    })
  })
}

/** Sign an open sheet and submit it to the requested stations, including explicit carry-through hops. */
export async function signAndSend(page: ActionPage, input: DailySheetScope & { route: readonly string[] | 'final' }, opts: ActionOptions = {}) {
  return signSheet(page, input, 'signAndSend', /\/api\/daily-sheets\/[^/]+\/sign(?:\?|$)/, opts)
}

/** Resubmit a returned sheet from T-2 using the same visible route picker. */
export async function resubmit(page: ActionPage, input: DailySheetScope & { route: readonly string[] | 'final' }, opts: ActionOptions = {}) {
  return signSheet(page, input, 'resubmit', /\/api\/approvals\/[^/]+\/act(?:\?|$)/, opts)
}

export async function readApprovalStrip(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readApprovalStrip', opts, async () => {
    await selectDailySheet(page, input)
    const path = page.getByTestId('t2-approval-path')
    const completed = page.getByTestId('t2-completed-approval')
    const changes = page.getByTestId('t2-changes')
    return {
      status: (await page.getByTestId('t2-status').innerText().catch(() => '')).trim(),
      path: await path.innerText().catch(() => ''),
      completed: await completed.innerText().catch(() => ''),
      changes: await changes.innerText().catch(() => ''),
    }
  })
}

function asciiDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
}

export async function readUnsignedDays(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readUnsignedDays', opts, async () => {
    await selectDailySheet(page, input)
    const callout = page.getByTestId('t2-unsigned-days')
    await callout.waitFor({ state: 'visible' })
    const text = (await callout.innerText()).trim()
    const count = Number(asciiDigits(text).match(/\d+/)?.[0] ?? 0)
    return { count, text }
  })
}

/** Expected U4 probe: return the Arabic message served for ApprovalChainMissing. */
export async function expectApprovalChainMissing(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'expectApprovalChainMissing', opts, async () => {
    await selectDailySheet(page, input)
    await page.getByTestId('t2-sign-off').click()
    const dialog = page.getByTestId('dialog-sign-off-attendance')
    await dialog.waitFor({ state: 'visible' })
    try {
      await clickAndWaitForApi(page.getByTestId('t2-confirm-sign-off'), {
        page,
        method: 'POST',
        urlPattern: /\/api\/daily-sheets\/[^/]+\/sign(?:\?|$)/,
      })
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX') throw error
      const payload = error.payload as { code?: unknown; messageAr?: unknown; message_ar?: unknown; message?: unknown } | null
      if (payload?.code !== 'ApprovalChainMissing') throw error
      const message = [payload.messageAr, payload.message_ar, payload.message].find((value): value is string => typeof value === 'string' && value.length > 0)
      if (!message) throw new ProductError('UI_FEEDBACK_MISMATCH', 'ApprovalChainMissing did not include its served Arabic message.', { status: error.status, payload })
      return { code: 'ApprovalChainMissing' as const, message }
    }
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 sign unexpectedly succeeded; expected ApprovalChainMissing.')
  })
}
