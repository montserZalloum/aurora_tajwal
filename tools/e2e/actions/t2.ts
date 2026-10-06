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

type ReadinessBlocker = {
  kind: string
  employee: { display_name: string; employee_number: string | null }
  day: string
  description: string
  resolution: { label: string; href: string } | null
}

type ReadinessResult = {
  ready: boolean
  date: string
  blockers: ReadinessBlocker[]
  signDisabled: boolean
  signReason: string
  panelText: string
}

/** Read the authoritative API result and the T-2 panel for the selected department/day. */
export async function readDailySheetReadiness(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheetReadiness', opts, async (): Promise<ReadinessResult> => {
    await selectDailySheet(page, input)
    const departmentId = await page.getByTestId('t2-department').inputValue()
    const response = await page.evaluate(async ({ departmentId, date }) => {
      const result = await fetch(`/api/daily-sheets/readiness?${new URLSearchParams({ department_id: departmentId, date })}`, {
        credentials: 'include',
      })
      let body: {
        ready?: boolean
        date?: string
        blockers?: ReadinessBlocker[]
        message_ar?: string
        messageAr?: string
      } = {}
      try { body = await result.json() as typeof body } catch { /* status carries the failure */ }
      return { status: result.status, body }
    }, { departmentId, date: input.date })
    if (response.status !== 200 || typeof response.body.ready !== 'boolean' || !Array.isArray(response.body.blockers)) {
      throw new ProductError('API_NON_2XX', `T-2 readiness read returned HTTP ${response.status}.`, { status: response.status, payload: response.body })
    }

    const panel = page.getByTestId('t2-readiness')
    await panel.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-testid="t2-readiness"]')?.textContent ?? ''
      return text.includes('كشف الدوام جاهز للإرسال') || text.includes('كشف الدوام غير جاهز للإرسال')
    }, undefined, { timeout: opts.config?.timeoutMs ?? 30_000 })
    const panelText = (await panel.innerText()).trim()
    const sign = page.getByTestId('t2-sign-off')
    const signDisabled = await sign.isDisabled()
    const signReason = (await sign.getAttribute('title')) ?? ''
    for (const blocker of response.body.blockers) {
      if (!panelText.includes(blocker.employee.display_name) || !panelText.includes(blocker.description)) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 readiness panel omitted ${blocker.kind} for ${blocker.employee.display_name}.`)
      }
      if (blocker.resolution && !(await panel.locator(`a[href="${blocker.resolution.href.replaceAll('"', '\\"')}"]`).count())) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 readiness panel omitted the resolution link for ${blocker.kind}.`)
      }
    }
    if (!response.body.ready && (!signDisabled || !signReason.includes('التوقيع متوقف'))) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 showed readiness blockers without disabling sign and exposing its reason.')
    }
    return {
      ready: response.body.ready,
      date: response.body.date ?? input.date,
      blockers: response.body.blockers.map((blocker) => ({
        kind: blocker.kind,
        employee: blocker.employee,
        day: blocker.day,
        description: blocker.description,
        resolution: blocker.resolution,
      })),
      signDisabled,
      signReason,
      panelText,
    }
  })
}

/** Probe the direct sign endpoint after the T-2 panel has shown a real blocker. */
export async function assertDailySheetSignRefused(page: ActionPage, input: DailySheetScope & {
  sheetId?: string
  route?: readonly string[]
  expectedKind?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'assertDailySheetSignRefused', opts, async () => {
    const readiness = await readDailySheetReadiness(page, input, opts)
    if (readiness.ready || readiness.blockers.length === 0) {
      throw new HarnessError('CONFIGURATION', `T-2 sign refusal probe needs a seeded blocker for ${input.date}.`)
    }
    if (input.expectedKind && !readiness.blockers.some((blocker) => blocker.kind === input.expectedKind)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 had no expected ${input.expectedKind} blocker.`)
    }
    const selected = {
      departmentId: await page.getByTestId('t2-department').inputValue(),
      siteId: await page.getByTestId('t2-site').inputValue(),
    }
    const sheetId = input.sheetId ?? await page.evaluate(async ({ departmentId, siteId, date }) => {
      const query = new URLSearchParams({ department: departmentId, site: siteId, date, page: '1', limit: '50' })
      const response = await fetch(`/api/daily-sheets?${query}`, { credentials: 'include' })
      if (!response.ok) return null
      const body = await response.json() as { rows?: Array<{ id?: string }> }
      return body.rows?.[0]?.id ?? null
    }, { ...selected, date: input.date })
    if (!sheetId) throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 has no daily-sheet id for ${input.date}.`)
    const direct = await page.evaluate(async ({ sheetId, route }) => {
      const response = await fetch(`/api/daily-sheets/${encodeURIComponent(sheetId)}/sign`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signed_by: null, note: null, route }),
      })
      let body: { code?: string; details?: { blockers?: Array<{ kind: string }> } } = {}
      try { body = await response.json() as typeof body } catch { /* status still proves refusal */ }
      return { status: response.status, code: body.code ?? '', blockers: body.details?.blockers ?? [] }
    }, { sheetId, route: [...(input.route ?? [])] })
    if (direct.status !== 409 || direct.code !== 'DailySheetNotReady') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `Direct T-2 sign returned HTTP ${direct.status} ${direct.code}; expected 409 DailySheetNotReady.`, { status: direct.status, payload: direct })
    }
    if (input.expectedKind && !direct.blockers.some((blocker) => blocker.kind === input.expectedKind)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `Direct T-2 sign refusal omitted ${input.expectedKind}.`, { payload: direct })
    }
    return { status: direct.status, code: direct.code, blockerKinds: [...new Set(direct.blockers.map((blocker) => blocker.kind))] }
  })
}

/**
 * Open the department/day through T-2's normal list request and assert the prepared open
 * sheet is visible and signable. Legacy-build fallback note: builds predating the T-2 list
 * materialisation needed a canonical `department` + `date` GET; that workaround masked the
 * screen defect, so this action intentionally reports it instead of issuing that request.
 */
export async function materialiseDailySheetFromT2(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'materialiseDailySheetFromT2', opts, async () => {
    await selectDailySheet(page, input)
    const status = page.getByTestId('t2-status')
    try {
      await status.getByText('مفتوح', { exact: true }).waitFor({
        state: 'visible',
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
    } catch {
      const rendered = await status.innerText().catch(() => '')
      throw new ProductError(
        'UI_FEEDBACK_MISMATCH',
        `T-2 did not show an open prepared sheet for ${input.department} on ${input.date}; status=${rendered || 'unavailable'}.`,
      )
    }
    const signButton = page.getByTestId('t2-sign-off')
    if (await signButton.isDisabled()) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 showed the ${input.date} sheet but sign/send was disabled for the preparer.`)
    }
    return { date: input.date, status: 'open', rowCount: 1, signEnabled: true }
  })
}

/**
 * Create one worker-day from the T-2 grid as the department preparer.
 *
 * PD-673 R4 / study §14: the day is written as SEGMENTS, so the input is the pair of clocks
 * the row now types (`t2-segment-in` / `t2-segment-out`) and NOT an hour total — `seconds` is
 * gone from `manualEntrySchema`, and R4 says no path creates attendance times from a total.
 * The old `hours` input has no control to fill any more: the row's cell is the shared segment
 * row (`SegmentCell.tsx`), whose fast path is Enter on either clock.
 *
 * The inline row is R1's ONE-segment act, and the write it performs is the screen's: a day
 * with no record is `POST /attendance/manual` with `segments`, a day that already holds one is
 * `PUT /attendance/{id}/segments` (the one-record-per-contract-day key refuses a second
 * create). Both are the same R1 segment write, so the action waits for either and reports
 * which one landed through the returned `method` / `url`.
 *
 * A 24 h day (equal clocks) is NOT reachable from here: R1's only spelling of 86,400 s is
 * equal clocks PLUS `ends_next_day`, and the flag lives on the multi-segment sheet
 * (`t2-segment-ends-next-day`), not on the inline pair.
 */
export async function createManualWorkerDay(page: ActionPage, input: DailySheetScope & {
  worker: string; clockIn: string; clockOut: string; reason: string; note?: string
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
    const clockIn = rows.getByTestId('t2-segment-in')
    const clockOut = rows.getByTestId('t2-segment-out')
    // A device day (R7) and a split day (§16) render no inline clock pair — one is T-6's act
    // and the other is the multi-segment sheet's — so say which, instead of failing later on
    // a fill timeout that reads like a broken selector.
    if (await clockIn.count() !== 1 || await clockOut.count() !== 1) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 offers no inline segment clocks for ${input.worker} on ${input.date}; a device day is corrected in T-6 (R7) and a split day through the multi-segment sheet.`)
    }
    const responsePromise = page.waitForResponse((response) => {
      if (response.request().method() !== 'POST' && response.request().method() !== 'PUT') return false
      const path = new URL(response.url()).pathname
      return /\/api\/attendance\/manual(?:\?|$)/.test(path) || /\/api\/attendance\/[^/]+\/segments(?:\?|$)/.test(path)
    }, { timeout: opts.config?.timeoutMs ?? 30_000 })
    await clockIn.fill(input.clockIn)
    await clockOut.fill(input.clockOut)
    // Enter on the OUT clock is the row's accept act («حفظ والتالي» on a tablet, where the
    // cell has no save button) — the same act on either clock.
    await clockOut.press('Enter')
    const response = await responsePromise
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok()) throw new ProductError('API_NON_2XX', `T-2 segment write returned HTTP ${response.status()}.`, { status: response.status(), payload })
    return { status: response.status(), url: response.url(), method: response.request().method(), json: payload }
  })
}

/**
 * Accept one untouched, single-pair roster suggestion from T-2.
 *
 * The row state and its two visible clocks are checked before Enter. T-2 owns this
 * acceptance act: an untouched proposal must reach the API with `accepted_suggestion: true`
 * and become a segment whose origin is `roster_suggestion_accepted`.
 */
export async function acceptRosterSuggestion(page: ActionPage, input: DailySheetScope & { worker: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'acceptRosterSuggestion', opts, async () => {
    await selectDailySheet(page, input)
    const rows = page.getByTestId('t2-row').filter({ hasText: input.worker })
    const rowCount = await rows.count()
    if (rowCount !== 1) throw new HarnessError(rowCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one T-2 row for ${input.worker}.`)
    const row = rows.first()
    const suggestion = row.locator('[data-state="suggested"]')
    if (await suggestion.count() !== 1) {
      throw new HarnessError('CONFIGURATION', `T-2 did not show one roster suggestion for ${input.worker} on ${input.date}.`)
    }
    const clockIn = row.getByTestId('t2-segment-in')
    const clockOut = row.getByTestId('t2-segment-out')
    if (await clockIn.count() !== 1 || await clockOut.count() !== 1) {
      throw new HarnessError('CONFIGURATION', `T-2 roster suggestion for ${input.worker} is not a single inline segment; the sheet save path does not assert roster acceptance.`)
    }
    const clocks = { in: await clockIn.inputValue(), out: await clockOut.inputValue() }
    if (!clocks.in || !clocks.out) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 marked ${input.worker} suggested but did not prefill both clocks.`)
    const responsePromise = page.waitForResponse((response) =>
      response.request().method() === 'POST' && /\/api\/attendance\/manual(?:\?|$)/.test(new URL(response.url()).pathname),
    { timeout: opts.config?.timeoutMs ?? 30_000 })
    await clockOut.press('Enter')
    const response = await responsePromise
    const json = await response.json().catch(() => null)
    if (!response.ok()) throw new ProductError('API_NON_2XX', `T-2 roster-suggestion acceptance returned HTTP ${response.status()}.`, { status: response.status(), payload: json })
    await row.locator('[data-state="accepted"]').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    return { status: response.status(), json, clocks }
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
