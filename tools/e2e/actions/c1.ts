import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { chooseApprovalRoute, chooseWorkflowReason, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type ClientSheetPeriod = { date: string; month?: never; department?: string; departmentId?: string } | { month: string; date?: never; department?: string; departmentId?: string }
export type ClientSheetKey = { date: string; month?: string; department: string; departmentId?: string }
export type ClientRoute = readonly string[] | 'final'

function dateLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) throw new HarnessError('CONFIGURATION', `Invalid client-sheet date ${iso}; expected YYYY-MM-DD.`)
  return `${match[3]}/${match[2]}/${match[1]}`
}

function view(input: { date?: string; month?: string }): { screen: 'C-1' | 'C-2'; params: Record<string, string> } {
  if (input.month) return { screen: 'C-2', params: { period: input.month } }
  if (input.date) return { screen: 'C-1', params: { date: input.date } }
  throw new HarnessError('CONFIGURATION', 'Choose a client-portal date or month.')
}

function prefix(screen: 'C-1' | 'C-2'): 'c1' | 'c2' { return screen === 'C-1' ? 'c1' : 'c2' }

async function selectDepartment(page: ActionPage, token: 'c1' | 'c2', department?: string, departmentId?: string): Promise<void> {
  if (!department && !departmentId) return
  await page.waitForLoadState('networkidle')
  const segmented = page.getByTestId(`${token}-department`)
  const option = departmentId
    ? segmented.getByTestId(`${token}-department-option-${departmentId}`)
    : segmented.getByRole('button', { name: department!, exact: true })
  try {
    await option.first().waitFor({ state: 'visible', timeout: 15_000 })
  } catch {
    const target = departmentId ? `department id ${departmentId}` : `labelled ${department}`
    throw new HarnessError('SELECTOR_NOT_FOUND', `Client portal has no department option ${target} after its department list loaded.`)
  }
  const count = await option.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Client portal department selector matched ${count} options.`)
  if (departmentId && department) {
    const actualLabel = (await option.innerText()).replace(/\s+/g, ' ').trim()
    if (actualLabel !== department) throw new HarnessError('CONFIGURATION', `Client portal department id ${departmentId} is labelled ${actualLabel}, not ${department}.`)
  }
  await option.click()
  await page.waitForLoadState('networkidle')
}

async function waitForSheetResults(page: ActionPage, token: 'c1' | 'c2'): Promise<void> {
  try {
    await page.waitForFunction((kind) => {
      const main = document.querySelector('main')
      return Boolean(main && (main.querySelector(`[data-testid="${kind}-sheet"]`)
        || main.textContent?.includes('لا توجد كشوف في هذه الفترة.')))
    }, token, { timeout: 15_000 })
  } catch {
    throw new HarnessError('TIMEOUT', 'The client portal did not render its sheet list or explicit empty state after the scope changed.')
  }
}

async function sheetCard(page: ActionPage, key: ClientSheetKey): Promise<{ card: Locator; screen: 'C-1' | 'C-2'; token: 'c1' | 'c2' }> {
  const target = view(key)
  const token = prefix(target.screen)
  await selectDepartment(page, token, key.department, key.departmentId)
  await page.waitForLoadState('networkidle')
  const dateText = dateLabel(key.date)
  if (key.month && !key.date.startsWith(`${key.month}-`)) throw new HarnessError('CONFIGURATION', 'The sheet date must fall inside the requested month.')
  const cards = page.getByTestId(`${token}-sheet`).filter({ hasText: dateText })
  try {
    await cards.first().waitFor({ state: 'visible', timeout: 15_000 })
  } catch {
    // The caller below reports a stable not-found result after the selected scope settles.
  }
  const count = await cards.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one client sheet on ${key.date} for ${key.department}.`)
  return { card: cards.first(), screen: target.screen, token }
}

export async function readClientSheets(page: ActionPage, input: ClientSheetPeriod, opts: ActionOptions = {}) {
  const target = view(input)
  const token = prefix(target.screen)
  return onScreen(page, target.screen, 'readClientSheets', opts, async () => {
    await selectDepartment(page, token, input.department, input.departmentId)
    await page.waitForLoadState('networkidle')
    await waitForSheetResults(page, token)
    const sheets = page.getByTestId(`${token}-sheet`)
    const rows = await sheets.evaluateAll((items) => items.map((item) => ({
      key: item.getAttribute('data-row-key') ?? '',
      text: (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
      hasApprove: Boolean(item.querySelector('[data-testid$="-approve-open"]')),
      hasReject: Boolean(item.querySelector('[data-testid$="-reject-open"]')),
    })))
    return { period: 'date' in input ? input.date : input.month, kind: target.screen === 'C-1' ? 'daily' : 'monthly', rows, count: rows.length }
  }, target.params)
}

export async function approveSheet(page: ActionPage, input: ClientSheetKey & { route: ClientRoute }, opts: ActionOptions = {}) {
  return onScreen(page, view(input).screen, 'approveSheet', opts, async () => {
    const { card, token } = await sheetCard(page, input)
    await card.getByTestId(`${token}-approve-open`).click()
    const dialog = page.getByTestId(`dialog-${token}-approve`)
    await dialog.waitFor({ state: 'visible' })
    await chooseApprovalRoute(page, `${token}-route`, input.route)
    return clickAndWaitForApi(dialog.getByTestId('dialog-confirm'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/approvals\/[^/]+\/act(?:\?|$)/,
    })
  }, view(input).params)
}

export async function rejectSheet(page: ActionPage, input: ClientSheetKey & { reason: { label: string }; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, view(input).screen, 'rejectSheet', opts, async () => {
    const { card, token } = await sheetCard(page, input)
    await card.getByTestId(`${token}-reject-open`).click()
    const dialog = page.getByTestId(`dialog-${token}-reject`)
    await dialog.waitFor({ state: 'visible' })
    await chooseWorkflowReason(dialog.getByTestId(`${token}-reject-reason`), input.reason)
    const noteField = dialog.getByTestId(`${token}-reject-note`)
    if (await noteField.count()) await noteField.fill(input.note)
    const returnsTo = (await dialog.locator('p.rounded').innerText().catch(() => '')).trim()
    const confirm = dialog.getByTestId('dialog-confirm')
    if (!await confirm.isEnabled()) throw new HarnessError('CONFIGURATION', 'The selected client rejection reason requires a note or is not valid at this station.')
    const response = await clickAndWaitForApi(confirm, {
      page,
      method: 'POST',
      urlPattern: /\/api\/approvals\/daily_sheet\/[^/]+\/reject(?:\?|$)/,
    })
    return { response, returnsTo }
  }, view(input).params)
}

export async function readHistory(page: ActionPage, input: ClientSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, view(input).screen, 'readHistory', opts, async () => {
    const { card, token } = await sheetCard(page, input)
    await card.getByTestId(`${token}-history-open`).click()
    const history = page.getByTestId(`${token}-history`)
    await history.waitFor({ state: 'visible' })
    return { entries: await page.getByTestId(`${token}-history-row`).allInnerTexts(), text: (await history.innerText()).trim() }
  }, view(input).params)
}

export async function assertNoEditControls(page: ActionPage, input: ClientSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, view(input).screen, 'assertNoEditControls', opts, async () => {
    const { card } = await sheetCard(page, input)
    const controls = card.getByRole('button', { name: /تعديل|تصحيح/ })
    const count = await controls.count()
    if (count) throw new ProductError('UI_FEEDBACK_MISMATCH', `Client approval sheet exposed ${count} edit control(s).`)
    return { editControlCount: 0 }
  }, view(input).params)
}

/**
 * Verify that the external client role is denied by the attendance edit API as well as by the UI.
 *
 * PD-673 R4 / study §14: `PUT /attendance/{id}` lost the `to_seconds` arm and `kind: 'correction'`
 * is retired, so the probe sends the arm that survives — the from-to clocks — over the same
 * route and the same `attendance.adjustment.create` permission it always probed.
 *
 * WHY THE PAYLOAD'S BUSINESS MEANING IS IRRELEVANT HERE: Nest runs the `PermissionGuard`
 * (`api/src/platform/http/permission.guard.ts:104`) before the zod body pipe, so an external
 * representative's request is refused as a PERMISSION failure and its body is never evaluated.
 * That is the property being asserted, so the body is deliberately the most minimal
 * well-formed one the schema accepts — `approved_reduction` with no note, since `discretion`
 * would demand a note and turn a payload check into a confound. The clocks are a neutral pair,
 * never a claim about that day's real segments.
 */
export async function probeEditApiForbidden(page: ActionPage, input: ClientSheetKey & {
  attendanceRecordId: string
  expectedVersion: number
  clockIn: string
  clockOut: string
  reasonCodeId: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'C-1', 'probeEditApiForbidden', opts, async () => {
    await sheetCard(page, input)
    const result = await page.evaluate(async ({ attendanceRecordId, expectedVersion, clockIn, clockOut, reasonCodeId }) => {
      const response = await fetch(`/api/attendance/${encodeURIComponent(attendanceRecordId)}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'approved_reduction',
          in_at: clockIn,
          out_at: clockOut,
          reason_code_id: reasonCodeId,
          note: null,
          override_id: null,
          expected_version: expectedVersion,
        }),
      })
      let payload: { code?: string } | null = null
      try { payload = await response.json() as { code?: string } } catch { /* the status remains useful */ }
      return { status: response.status, code: payload?.code ?? '' }
    }, input)
    if (result.status !== 403) throw new ProductError('UI_FEEDBACK_MISMATCH', `External edit API returned ${result.status}; expected 403.`, { status: result.status, payload: { code: result.code } })
    return result
  }, view(input).params)
}

/** Verify a client rejection cannot be submitted without its required reason. */
export async function probeRejectWithoutReason(page: ActionPage, input: ClientSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, view(input).screen, 'probeRejectWithoutReason', opts, async () => {
    const { card, token } = await sheetCard(page, input)
    await card.getByTestId(`${token}-reject-open`).click()
    const dialog = page.getByTestId(`dialog-${token}-reject`)
    await dialog.waitFor({ state: 'visible' })
    const reason = dialog.getByTestId(`${token}-reject-reason`)
    await reason.selectOption('')
    const confirm = dialog.getByTestId('dialog-confirm')
    if (!await confirm.isEnabled()) {
      await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      return { refused: true as const, via: 'ui-disabled' as const, status: null }
    }
    try {
      await clickAndWaitForApi(confirm, {
        page,
        method: 'POST',
        urlPattern: /\/api\/approvals\/daily_sheet\/[^/]+\/reject(?:\?|$)/,
      })
    } catch (error) {
      if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 422) throw error
      await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click().catch(() => undefined)
      return { refused: true as const, via: 'api-validation' as const, status: 422 }
    }
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'Client rejection succeeded without a required reason.')
  }, view(input).params)
}
