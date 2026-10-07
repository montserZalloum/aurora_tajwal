import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { choose, chooseApprovalRoute, chooseWorkflowReason, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type InboxFilters = {
  client?: string
  site?: string
  department?: string
  from?: string
  to?: string
  station?: string
  changedOnly?: boolean
}

export type ApprovalSheetKey = { date: string; department: string; client?: string; site?: string }
export type ApprovalDecisionRoute = readonly string[] | 'final'

async function applyFilters(page: ActionPage, filters: InboxFilters): Promise<void> {
  for (const [field, key] of [
    ['client', filters.client],
    ['site', filters.site],
    ['department', filters.department],
    ['station', filters.station],
  ] as const) {
    if (key) await choose(page.getByTestId(`t16-${field}`), key)
  }
  if (filters.from) await page.getByTestId('t16-date-from').fill(filters.from)
  if (filters.to) await page.getByTestId('t16-date-to').fill(filters.to)
  if (filters.changedOnly !== undefined) {
    const changed = page.getByTestId('t16-changed-only')
    const checked = await changed.isChecked()
    if (checked !== filters.changedOnly) await changed.click()
  }
  await page.waitForLoadState('networkidle')
  await page.getByTestId('t16-returned').waitFor({ state: 'visible' })
  await page.getByTestId('t16-waiting').waitFor({ state: 'visible' })
}

export async function readInbox(page: ActionPage, filters: InboxFilters = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'readInbox', opts, async () => {
    await applyFilters(page, filters)
    const readInboxTable = async (testId: string) => {
      const table = page.getByTestId(testId)
      // DataTable renders its empty-state message as a tbody row. Only rows with the
      // stable T-16 business-row test id represent approval inbox entries.
      if (await table.getByTestId('t16-row').count() === 0) return []
      return readTable(table)
    }
    const returned = await readInboxTable('t16-returned')
    const pending = await readInboxTable('t16-waiting')
    return { returned, pending, returnedCount: returned.length, pendingCount: pending.length }
  })
}

async function openSheetInView(page: ActionPage, key: ApprovalSheetKey): Promise<{ dialog: Locator; text: string }> {
  await applyFilters(page, { client: key.client, site: key.site, department: key.department, from: key.date, to: key.date })
  let rows = page.getByTestId('t16-row').filter({ hasText: key.department })
  if (key.client) rows = rows.filter({ hasText: key.client })
  if (key.site) rows = rows.filter({ hasText: key.site })
  const count = await rows.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one approval row for ${key.department} on ${key.date}.`)
  const row = rows.first()
  await row.waitFor({ state: 'visible' })
  await row.getByTestId('t16-open').click()
  const dialog = page.getByTestId('dialog-t16-sheet')
  await dialog.waitFor({ state: 'visible' })
  await dialog.getByTestId('t16-approval-path').waitFor({ state: 'visible' })
  return { dialog, text: (await dialog.innerText()).trim() }
}

export async function openSheet(page: ActionPage, key: ApprovalSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'openSheet', opts, async () => {
    const opened = await openSheetInView(page, key)
    const workers = await page.getByTestId('t16-worker').evaluateAll((rows) => rows.map((row) => ({
      key: row.getAttribute('data-row-key') ?? '',
      cells: Object.fromEntries(Array.from(row.querySelectorAll('td')).map((cell, index) => [cell.getAttribute('data-col-key') ?? String(index), (cell.textContent ?? '').trim()])),
      text: (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    })))
    return { date: key.date, department: key.department, detail: opened.text, workers }
  })
}

async function actOnSheet(
  page: ActionPage,
  key: ApprovalSheetKey,
  route: ApprovalDecisionRoute,
  name: 'approve' | 'resubmit',
  opts: ActionOptions,
) {
  return onScreen(page, 'T-16', name, opts, async () => {
    const { dialog } = await openSheetInView(page, key)
    await dialog.getByTestId('t16-approve-open').click()
    const approval = page.getByTestId('dialog-t16-approve')
    await approval.waitFor({ state: 'visible' })
    await chooseApprovalRoute(page, 't16-route', route)
    return clickAndWaitForApi(approval.getByTestId('dialog-confirm'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/approvals\/[^/]+\/act(?:\?|$)/,
    })
  })
}

export async function approve(page: ActionPage, input: ApprovalSheetKey & { route: ApprovalDecisionRoute }, opts: ActionOptions = {}) {
  return actOnSheet(page, input, input.route, 'approve', opts)
}

export async function resubmit(page: ActionPage, input: ApprovalSheetKey & { route: ApprovalDecisionRoute }, opts: ActionOptions = {}) {
  return actOnSheet(page, input, input.route, 'resubmit', opts)
}

export async function reject(page: ActionPage, input: ApprovalSheetKey & { reason: { code: string; label: string }; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'reject', opts, async () => {
    const { dialog } = await openSheetInView(page, input)
    await dialog.getByTestId('t16-reject-open').click()
    const rejection = page.getByTestId('dialog-t16-reject')
    await rejection.waitFor({ state: 'visible' })
    await chooseWorkflowReason(rejection.getByTestId('t16-reject-reason'), input.reason, 't16-reject-reason-option')
    const noteField = rejection.getByTestId('t16-reject-note')
    if (await noteField.count()) await noteField.fill(input.note)
    const returnsTo = (await rejection.locator('p.rounded').innerText().catch(() => '')).trim()
    const confirm = rejection.getByTestId('dialog-confirm')
    if (!await confirm.isEnabled()) throw new HarnessError('CONFIGURATION', 'The selected rejection reason requires a note or is not valid for this station.')
    const response = await clickAndWaitForApi(confirm, {
      page,
      method: 'POST',
      urlPattern: /\/api\/approvals\/daily_sheet\/[^/]+\/reject(?:\?|$)/,
    })
    return { response, returnsTo }
  })
}

export async function editOnReturn(page: ActionPage, input: ApprovalSheetKey & { worker: string; hours: string; reason: string; note?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'editOnReturn', opts, async () => {
    const { dialog } = await openSheetInView(page, input)
    const worker = dialog.getByTestId('t16-worker').filter({ hasText: input.worker })
    const count = await worker.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify worker ${input.worker} in the returned sheet.`)
    await worker.getByTestId('t16-edit-worker').click()
    const edit = page.getByTestId('dialog-t16-edit')
    await edit.waitFor({ state: 'visible' })
    await edit.getByTestId('t16-edit-hours').fill(input.hours)
    await choose(edit.getByTestId('t16-edit-reason'), input.reason)
    if (input.note) await edit.getByTestId('t16-edit-note').fill(input.note)
    return clickAndWaitForApi(edit.getByTestId('dialog-confirm'), {
      page,
      method: 'PUT',
      urlPattern: /\/api\/attendance\/[^/?]+(?:\?|$)/,
    })
  })
}

export async function batchApprove(page: ActionPage, input: { sheets: ApprovalSheetKey[]; route: ApprovalDecisionRoute; reason?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'batchApprove', opts, async () => {
    if (!input.sheets.length) throw new HarnessError('CONFIGURATION', 'Batch approval needs at least one business-key sheet.')
    const department = input.sheets[0]!.department
    if (input.sheets.some((sheet) => sheet.department !== department)) throw new HarnessError('CONFIGURATION', 'One batch must use a single department.')
    for (const field of ['client', 'site'] as const) {
      const keys = new Set(input.sheets.map((sheet) => sheet[field] ?? ''))
      if (keys.size > 1) throw new HarnessError('CONFIGURATION', `One batch must use a single ${field} filter.`)
    }
    const businessKeys = input.sheets.map((sheet) => `${sheet.date}|${sheet.department}|${sheet.client ?? ''}|${sheet.site ?? ''}`)
    if (new Set(businessKeys).size !== businessKeys.length) throw new HarnessError('CONFIGURATION', 'Batch approval received a duplicate sheet key.')
    const dates = input.sheets.map((sheet) => sheet.date).sort()
    const from = dates[0]!
    const to = dates.at(-1)!
    await applyFilters(page, { client: input.sheets[0]!.client, site: input.sheets[0]!.site, department, from, to })
    const requested = new Set(input.sheets.map((sheet) => {
      const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sheet.date) ?? []
      if (!year || !month || !day) throw new HarnessError('CONFIGURATION', `Invalid batch date ${sheet.date}; expected YYYY-MM-DD.`)
      return `${day}/${month}/${year}`
    }))
    const rows = await readTable(page.getByTestId('t16-waiting'))
    const matchingRows = rows.filter((row) => requested.has(row.date ?? '') && (row.department ?? '').includes(department))
    if (matchingRows.length !== input.sheets.length) throw new HarnessError('SELECTOR_AMBIGUOUS', 'The visible pending rows do not match the requested batch keys exactly.')
    const stationLabel = matchingRows[0]?.station
    if (!stationLabel) throw new HarnessError('SELECTOR_NOT_FOUND', 'No pending sheet matches the requested batch business keys.')
    await choose(page.getByTestId('t16-station'), stationLabel)
    await page.waitForLoadState('networkidle')
    const eligibleRows = await readTable(page.getByTestId('t16-waiting'))
    const eligibleMatching = eligibleRows.filter((row) => requested.has(row.date ?? '') && (row.department ?? '').includes(department))
    if (eligibleMatching.length !== input.sheets.length) throw new HarnessError('SELECTOR_NOT_FOUND', 'The selected station no longer shows the exact requested batch keys.')

    const begin = page.getByTestId('t16-batch')
    try {
      await page.waitForFunction(() => {
        const button = document.querySelector<HTMLButtonElement>('[data-testid="t16-batch"]')
        return button !== null && !button.disabled
      }, null, { timeout: 15_000 })
    } catch {
      throw new HarnessError('CONFIGURATION', 'T-16 batch approval needs an exact department, station, and date range.')
    }
    await begin.click()
    const batch = page.getByTestId('dialog-t16-batch')
    await batch.waitFor({ state: 'visible' })
    await chooseApprovalRoute(page, 't16-batch-route', input.route)
    await batch.getByTestId('t16-batch-reason').fill(input.reason ?? 'اعتماد كشوف الدفعة')
    return clickAndWaitForApi(batch.getByTestId('dialog-confirm'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/approvals\/[^/]+\/batch(?:\?|$)/,
      timeoutMs: 120_000,
    })
  })
}

export async function readPath(page: ActionPage, key: ApprovalSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'readPath', opts, async () => {
    const { dialog } = await openSheetInView(page, key)
    const path = dialog.getByTestId('t16-approval-path')
    return { text: (await path.innerText()).trim() }
  })
}

export async function readHistory(page: ActionPage, key: ApprovalSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'readHistory', opts, async () => {
    const { dialog } = await openSheetInView(page, key)
    const history = dialog.getByTestId('t16-history')
    await history.waitFor({ state: 'visible' })
    return { entries: await dialog.getByTestId('t16-history-row').allInnerTexts(), text: (await history.innerText()).trim() }
  })
}

export async function readChanges(page: ActionPage, key: ApprovalSheetKey, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'readChanges', opts, async () => {
    const { dialog } = await openSheetInView(page, key)
    const changes = dialog.getByTestId('t16-changes')
    if (!await changes.count()) return { changes: [] as string[] }
    const toggle = dialog.getByTestId('t16-changes-toggle')
    if (await toggle.count()) await toggle.click()
    return { changes: [(await changes.innerText()).trim()].filter(Boolean) }
  })
}
