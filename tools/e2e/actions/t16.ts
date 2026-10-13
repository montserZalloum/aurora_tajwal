import type { Locator } from 'playwright-core'
import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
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
export type ReturnedSegmentInput = {
  in_at: string
  out_at: string
  ends_next_day?: boolean
  starts_next_day?: boolean
}

let returnedEditorCheckpointSequence = 0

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

/** Read the device-only correction guidance and, when available, follow its T-6 person/day link. */
export async function inspectDeviceGuidance(
  page: ActionPage,
  input: ApprovalSheetKey & { worker: string; expectedPersonId?: string; followLink?: boolean },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'T-16', 'inspectDeviceGuidance', opts, async () => {
    const { dialog } = await openSheetInView(page, input)
    const rows = dialog.getByTestId('t16-worker').filter({ hasText: input.worker })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify worker ${input.worker} in the returned sheet.`)
    const worker = rows.first()
    const guidanceById = worker.getByTestId('t16-device-guidance')
    const guidance = (await guidanceById.count())
      ? guidanceById.first()
      : worker.getByText('هذا الحضور مستند إلى بصمات الجهاز.', { exact: false }).first()
    const guidanceVisible = await guidance.count() > 0 && await guidance.isVisible().catch(() => false)
    const linkById = worker.getByTestId('t16-punch-inspector-link')
    const link = (await linkById.count())
      ? linkById.first()
      : worker.getByRole('link', { name: 'فتح فاحص البصمات لهذا العامل واليوم', exact: false }).first()
    const linkCount = await link.count()
    if (linkCount > 1) throw new HarnessError('SELECTOR_AMBIGUOUS', `Worker ${input.worker} has more than one punch-inspector link.`)
    const linkVisible = linkCount === 1 && await link.isVisible().catch(() => false)
    const guidanceText = guidanceVisible ? (await guidance.innerText()).trim() : null
    let linkedPersonId: string | null = null
    let linkedDate: string | null = null
    if (linkVisible) {
      const href = await link.getAttribute('href')
      if (!href) throw new HarnessError('SELECTOR_NOT_FOUND', `Worker ${input.worker} has a punch-inspector link without an href.`)
      const target = new URL(href, page.url())
      linkedPersonId = target.searchParams.get('person_id')
      linkedDate = target.searchParams.get('date')
    }
    if (!guidanceVisible || !linkVisible || input.followLink !== true) {
      return {
        worker: input.worker, date: input.date, guidanceVisible, guidanceText, linkVisible,
        linkPersonIdPresent: Boolean(linkedPersonId), linkDateMatchesSheet: linkedDate === input.date, followed: false,
        destination: null, selectedPersonMatchesLink: false, selectedDateMatchesLink: false,
        ...(input.expectedPersonId === undefined ? {} : {
          linkedPersonMatchesExpected: linkedPersonId === input.expectedPersonId,
          selectedPersonMatchesExpected: false,
        }),
      }
    }

    await link.click()
    await page.waitForURL((url) => url.pathname.endsWith('/attendance/punch-inspector'), { waitUntil: 'domcontentloaded' })
    const person = page.getByTestId('t6-person')
    const day = page.getByTestId('t6-date')
    await person.waitFor({ state: 'visible' })
    await day.waitFor({ state: 'visible' })
    if (linkedPersonId && linkedDate) {
      await page.waitForFunction(({ personId, date }) => {
        const personSelect = document.querySelector('[data-testid="t6-person"]') as HTMLSelectElement | null
        const dateInput = document.querySelector('[data-testid="t6-date"]') as HTMLInputElement | null
        return personSelect?.value === personId && dateInput?.value === date
      }, { personId: linkedPersonId, date: linkedDate })
    }
    const selectedPersonId = await person.inputValue()
    const selectedPersonMatchesLink = Boolean(linkedPersonId) && selectedPersonId === linkedPersonId
    const selectedDateMatchesLink = Boolean(linkedDate) && await day.inputValue() === linkedDate
    return {
      worker: input.worker, date: input.date, guidanceVisible, guidanceText, linkVisible,
      linkPersonIdPresent: Boolean(linkedPersonId), linkDateMatchesSheet: linkedDate === input.date,
      followed: true, destination: 'T-6', selectedPersonMatchesLink, selectedDateMatchesLink,
      ...(input.expectedPersonId === undefined ? {} : {
        linkedPersonMatchesExpected: linkedPersonId === input.expectedPersonId,
        selectedPersonMatchesExpected: selectedPersonId === input.expectedPersonId,
      }),
    }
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

export async function reject(page: ActionPage, input: ApprovalSheetKey & { reason: { label: string }; note: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-16', 'reject', opts, async () => {
    const { dialog } = await openSheetInView(page, input)
    await dialog.getByTestId('t16-reject-open').click()
    const rejection = page.getByTestId('dialog-t16-reject')
    await rejection.waitFor({ state: 'visible' })
    await chooseWorkflowReason(rejection.getByTestId('t16-reject-reason'), input.reason)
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

async function openReturnedWorkerEditor(page: ActionPage, key: ApprovalSheetKey, workerName: string): Promise<Locator> {
  let sheet = page.getByTestId('dialog-t16-sheet')
  if (!await sheet.isVisible().catch(() => false)) {
    const opened = await openSheetInView(page, key)
    sheet = opened.dialog
  }
  const worker = sheet.getByTestId('t16-worker').filter({ hasText: workerName })
  const count = await worker.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify worker ${workerName} in the returned sheet.`)
  const deviceGuidance = worker.getByTestId('t16-device-guidance').or(worker.getByText('هذا الحضور مستند إلى بصمات الجهاز.', { exact: false }))
  if (await deviceGuidance.count()) throw new HarnessError('CONFIGURATION', 'Device-only attendance is corrected in فاحص البصمات by an authorized site supervisor; this row does not offer the returned-segment editor.')
  const editButton = worker.getByTestId('t16-edit-worker')
  if (!await editButton.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `Worker ${workerName} has no returned-sheet edit control at this station.`)
  await editButton.click()
  const edit = page.getByTestId('dialog-t16-edit')
  await edit.waitFor({ state: 'visible' })
  return edit
}

function segmentPairIds(index: number, total: number): { inAt: string; outAt: string } {
  return total === 1
    ? { inAt: 't16-edit-segment-in', outAt: 't16-edit-segment-out' }
    : { inAt: `t16-segment-in-${index + 1}`, outAt: `t16-segment-out-${index + 1}` }
}

function assertClock(value: string, field: string): void {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new HarnessError('CONFIGURATION', `${field} must be a 24-hour HH:mm clock.`)
}

async function setChecked(control: Locator, checked: boolean): Promise<void> {
  const current = await control.isChecked()
  if (current !== checked) await control.click()
}

async function captureReturnedEditorCheckpoint(
  edit: Locator,
  segmentCount: number,
  opts: ActionOptions,
): Promise<void> {
  if (!opts.evidence || opts.evidence === 'none') return
  const evidenceKey = opts.evidenceKey ?? `read-returned-segments-${++returnedEditorCheckpointSequence}`
  const stem = evidenceKey.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'read-returned-segments'
  const screenshotPath = path.join((opts.config ?? loadConfig()).runDir, 'screenshots', `${stem}-editor-open.png`)
  for (let index = 0; index < segmentCount; index += 1) {
    const row = edit.getByTestId(`t16-segment-row-${index + 1}`)
    const ids = segmentPairIds(index, segmentCount)
    await row.getByTestId(ids.inAt).waitFor({ state: 'visible' })
    await row.getByTestId(ids.outAt).waitFor({ state: 'visible' })
  }
  mkdirSync(path.dirname(screenshotPath), { recursive: true, mode: 0o700 })
  await edit.screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
  chmodSync(screenshotPath, 0o600)
}

export async function readReturnedSegments(
  page: ActionPage,
  input: ApprovalSheetKey & { worker: string },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'T-16', 'readReturnedSegments', opts, async () => {
    const edit = await openReturnedWorkerEditor(page, input, input.worker)
    try {
      const count = await edit.locator('[data-testid^="t16-segment-row-"]').count()
      if (count < 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Worker ${input.worker} has no recorded segment editor rows.`)
      const workerRow = page.getByTestId('dialog-t16-sheet').getByTestId('t16-worker').filter({ hasText: input.worker })
      const recordKey = await workerRow.getAttribute('data-row-key')
      if (!recordKey) throw new HarnessError('SELECTOR_NOT_FOUND', `Worker ${input.worker} has no stable T-16 record key.`)
      const segments: ReturnedSegmentInput[] = []
      for (let index = 0; index < count; index += 1) {
        const row = edit.getByTestId(`t16-segment-row-${index + 1}`)
        const ids = segmentPairIds(index, count)
        const ends = row.getByTestId(`t16-segment-ends-next-day-${index + 1}`)
        const starts = row.getByTestId(`t16-segment-starts-next-day-${index + 1}`)
        segments.push({
          in_at: await row.getByTestId(ids.inAt).inputValue(),
          out_at: await row.getByTestId(ids.outAt).inputValue(),
          ends_next_day: await ends.isChecked(),
          starts_next_day: await starts.count() ? await starts.isChecked() : false,
        })
      }
      await captureReturnedEditorCheckpoint(edit, count, opts)
      return { recordKey, segments }
    } finally {
      await edit.getByTestId('dialog-cancel').last().click()
      await edit.waitFor({ state: 'hidden' })
    }
  })
}

export async function editReturnedSegments(
  page: ActionPage,
  input: ApprovalSheetKey & { worker: string; segments: ReturnedSegmentInput[]; reason: string; note?: string },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'T-16', 'editReturnedSegments', opts, async () => {
    if (!input.segments.length) throw new HarnessError('CONFIGURATION', 'A returned-sheet edit needs at least one attendance segment.')
    input.segments.forEach((segment, index) => {
      assertClock(segment.in_at, `segments[${index}].in_at`)
      assertClock(segment.out_at, `segments[${index}].out_at`)
    })
    const edit = await openReturnedWorkerEditor(page, input, input.worker)
    const rows = () => edit.locator('[data-testid^="t16-segment-row-"]')
    let count = await rows().count()
    while (count < input.segments.length) {
      await edit.getByTestId('t16-segment-add').click()
      count = await rows().count()
    }
    while (count > input.segments.length) {
      await edit.getByTestId(`t16-segment-remove-${count}`).click()
      count = await rows().count()
    }
    for (let index = 0; index < input.segments.length; index += 1) {
      const segment = input.segments[index]!
      const row = edit.getByTestId(`t16-segment-row-${index + 1}`)
      const ids = segmentPairIds(index, input.segments.length)
      await row.getByTestId(ids.inAt).fill(segment.in_at)
      await row.getByTestId(ids.outAt).fill(segment.out_at)
      await setChecked(row.getByTestId(`t16-segment-ends-next-day-${index + 1}`), segment.ends_next_day === true)
      const starts = row.getByTestId(`t16-segment-starts-next-day-${index + 1}`)
      if (await starts.count()) await setChecked(starts, segment.starts_next_day === true)
      else if (segment.starts_next_day) throw new HarnessError('CONFIGURATION', 'A segment cannot start the next day with the selected clocks.')
    }
    await choose(edit.getByTestId('t16-edit-reason'), input.reason)
    await edit.getByTestId('t16-edit-note').fill(input.note ?? '')
    return clickAndWaitForApi(edit.getByTestId('dialog-confirm'), {
      page,
      method: 'PUT',
      urlPattern: /\/api\/attendance\/[^/?]+\/segments(?:\?|$)/,
    })
  })
}

/** Backwards-named compatibility entry point; returned attendance is always edited as segments. */
export async function editOnReturn(
  page: ActionPage,
  input: ApprovalSheetKey & { worker: string; segments: ReturnedSegmentInput[]; reason: string; note?: string },
  opts: ActionOptions = {},
) {
  return editReturnedSegments(page, input, opts)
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
