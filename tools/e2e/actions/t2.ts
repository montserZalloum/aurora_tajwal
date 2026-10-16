import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { gotoScreen } from '../nav.js'
import { choose, chooseApprovalRoute, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import type { Locator } from 'playwright-core'
import type { SegmentInput } from '@tajwal/contracts'
import { acceptOutOfRosterViaDailySheet, matchingT2WorkerRows, type T2WorkerReference } from './t1.js'

/** Positive T-2 out-of-roster acceptance remains implemented by the existing shared action. */
export { acceptOutOfRosterViaDailySheet }

export type DailySheetScope = { date: string; site: string; department: string; /** Legacy caller hint; the current T-2 picker exposes names only. */ departmentCode?: string }
export type DailySheetSelectionOptions = { allowEmpty?: boolean }

/** Edit the complete segment set of a T-2 cell that an internal returned station may edit. */
export async function editReturnedCellSegments(page: ActionPage, input: DailySheetScope & T2WorkerReference & {
  segments: SegmentInput[]
  reason: string
  note?: string
  contractId?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'editReturnedCellSegments', opts, async () => {
    if (!input.segments.length) throw new HarnessError('CONFIGURATION', 'T-2 segment edit needs at least one complete segment.')
    await selectDailySheet(page, input)
    const matchingRows = await matchingT2WorkerRows(page, input)
    const eligible: Array<{ row: Locator; edit: Locator }> = []
    let editControlCount = 0
    for (const row of matchingRows) {
      const rowKey = await row.getAttribute('data-row-key') ?? ''
      const contractId = rowKey.split(':').at(-1) ?? ''
      if (input.contractId && contractId !== input.contractId) continue
      const edit = row.getByTestId('t2-segment-edit')
      if (!await edit.count()) continue
      editControlCount += 1
      if (!await edit.isDisabled()) eligible.push({ row, edit })
    }
    if (eligible.length !== 1) {
      const kind = eligible.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND'
      throw new HarnessError(kind, `Expected one enabled T-2 segment editor for the requested worker; rows=${matchingRows.length}; editControls=${editControlCount}; enabled=${eligible.length}.`)
    }

    const row = eligible[0]!.row
    const reason = page.getByTestId('t2-manual-reason')
    await choose(reason, input.reason)
    const note = page.getByTestId('t2-manual-note')
    if (input.note && await note.count()) await note.fill(input.note)
    if (await note.count() && !input.note) {
      throw new HarnessError('CONFIGURATION', 'The selected T-2 segment-edit reason requires a note.')
    }

    await row.scrollIntoViewIfNeeded()
    await eligible[0]!.edit.scrollIntoViewIfNeeded()
    await eligible[0]!.edit.click()
    const dialog = page.getByTestId('dialog-t2-segments')
    await dialog.waitFor({ state: 'visible' })
    let rows = dialog.getByTestId('t2-segment-row')
    let count = await rows.count()
    while (count < input.segments.length) {
      await dialog.getByTestId('t2-segment-add').click()
      count += 1
    }
    while (count > input.segments.length) {
      await rows.nth(count - 1).getByTestId('t2-segment-remove').click()
      count -= 1
    }

    for (let index = 0; index < input.segments.length; index += 1) {
      const segment = input.segments[index]!
      const segmentRow = rows.nth(index)
      await segmentRow.getByTestId('t2-segment-in').fill(segment.in_at)
      await segmentRow.getByTestId('t2-segment-out').fill(segment.out_at)
      const endsNextDay = segmentRow.getByTestId('t2-segment-ends-next-day')
      if (await endsNextDay.isChecked() !== (segment.ends_next_day === true)) await endsNextDay.click()
      const startsNextDay = segmentRow.getByTestId('t2-segment-starts-next-day')
      if (await startsNextDay.count()) {
        if (await startsNextDay.isChecked() !== (segment.starts_next_day === true)) await startsNextDay.click()
      } else if (segment.starts_next_day === true) {
        throw new HarnessError('CONFIGURATION', 'T-2 did not offer the requested starts-next-day segment flag.')
      }
    }

    return clickAndWaitForApi(dialog.getByTestId('dialog-confirm'), {
      page,
      method: 'PUT',
      urlPattern: /\/api\/attendance\/[^/?]+\/segments(?:\?|$)/,
    })
  })
}

async function selectDailySheet(page: ActionPage, input: DailySheetScope, options: DailySheetSelectionOptions = {}): Promise<void> {
  await page.getByTestId('t2-date').fill(input.date)
  const site = page.getByTestId('t2-site')
  await site.selectOption({ label: input.site }).catch(async () => site.selectOption(input.site))
  const department = page.getByTestId('t2-department')
  try {
    await page.waitForFunction(department => [...document.querySelectorAll('[data-testid="t2-department"] option')]
      .some(option => option.textContent?.trim() === department || option.textContent?.includes(department)),
    input.department, { timeout: 15_000 })
  } catch {
    throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 department ${input.department} did not load after selecting its site.`)
  }
  const availableOptions = await department.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: node.getAttribute('value') ?? '',
    text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
  })))
  const exactMatches = availableOptions.filter(option => option.text === input.department)
  const matches = exactMatches.length ? exactMatches : availableOptions.filter(option => option.text.includes(input.department))
  if (matches.length !== 1) {
    throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
      `T-2 department ${input.department} matched ${matches.length} options.`)
  }
  if (!matches[0]?.value) throw new HarnessError('SELECTOR_NOT_FOUND', `T-2 department ${input.department} has no selectable value.`)
  await department.selectOption(matches[0].value)
  if (!options.allowEmpty) {
    await page.getByTestId('t2-row').first().waitFor({ state: 'visible' })
    return
  }
  await page.waitForFunction(() => {
    if (document.querySelector('[data-testid="t2-row"]')) return true
    return Array.from(document.querySelectorAll('main *')).some((element) =>
      element.children.length === 0 && element.textContent?.trim() === 'لا توجد صفوف')
  }, null, { timeout: 30_000 })
}

export async function readDailySheet(page: ActionPage, input: DailySheetScope & DailySheetSelectionOptions, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheet', opts, async () => {
    await selectDailySheet(page, input, { allowEmpty: input.allowEmpty })
    const hasBusinessRows = await page.getByTestId('t2-row').count() > 0
    const rows = hasBusinessRows ? await readTable(page.locator('main table').first()) : []
    return { date: input.date, sheet: { date: input.date, site: input.site, department: input.department }, rows }
  })
}

/** Inspect the no-holder warning on T-2 and in the send dialog without signing the sheet. */
export async function inspectUnstaffedClientStationWarning(page: ActionPage, input: DailySheetScope & DailySheetSelectionOptions & {
  route?: readonly string[] | 'final'
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'inspectUnstaffedClientStationWarning', opts, async () => {
    let phase = 'select-sheet'
    let dialog: Locator | null = null
    const captureDialog = async () => {
      if (opts.evidence !== 'shot') return
      if (!opts.evidenceKey) throw new HarnessError('CONFIGURATION', 'evidenceKey is required for T-2 warning-dialog evidence.')
      const config = opts.config ?? loadConfig()
      const stem = opts.evidenceKey.replace(/[^A-Za-z0-9_-]/g, '-')
      const screenshotPath = path.join(config.runDir, 'screenshots', `${stem}-dialog.png`)
      mkdirSync(path.dirname(screenshotPath), { recursive: true, mode: 0o700 })
      try {
        await dialog!.screenshot({ path: screenshotPath, animations: 'disabled', timeout: 15_000 })
      } catch (cause) {
        throw new HarnessError('EVIDENCE', 'Could not capture the T-2 no-holder send-dialog checkpoint.', { cause })
      }
    }
    try {
      await selectDailySheet(page, input, { allowEmpty: input.allowEmpty })
      phase = 'read-page-warning'
      const pageWarning = page.getByTestId('t2-unstaffed-client-station-warning')
      const pageWarningVisible = await pageWarning.count() === 1 && await pageWarning.isVisible().catch(() => false)
      const pageWarningText = pageWarningVisible ? (await pageWarning.innerText()).replace(/\s+/g, ' ').trim() : null

      phase = 'open-send-dialog'
      await page.getByTestId('t2-sign-off').click()
      dialog = page.getByTestId('dialog-sign-off-attendance')
      phase = 'wait-send-dialog'
      await dialog.waitFor({ state: 'visible' })
      phase = 'read-dialog-warning'
      const dialogWarning = dialog.getByTestId('t2-sign-unstaffed-client-station-warning')
      const dialogWarningVisible = await dialogWarning.count() === 1 && await dialogWarning.isVisible().catch(() => false)
      const dialogWarningText = dialogWarningVisible ? (await dialogWarning.innerText()).replace(/\s+/g, ' ').trim() : null
      // Capture the warning surface before route selection so a route-picker failure cannot
      // erase the UI evidence needed to diagnose the separate send control.
      phase = 'capture-warning-dialog'
      await captureDialog()
      phase = 'choose-send-route'
      if (input.route) await chooseApprovalRoute(page, 't2-route', input.route)
      phase = 'measure-send-enabled'
      const sendEnabled = await dialog.getByTestId('t2-confirm-sign-off').isEnabled()
      phase = 'cancel-inspection-dialog'
      await dialog.getByTestId('dialog-cancel')
        .or(dialog.getByRole('button', { name: 'تراجع', exact: true })).first().click()
      await dialog.waitFor({ state: 'hidden' })
      return { pageWarningVisible, pageWarningText, dialogWarningVisible, dialogWarningText, sendEnabled }
    } catch (error) {
      if (dialog && await dialog.isVisible().catch(() => false)) {
        if (opts.evidence === 'shot') await captureDialog().catch(() => undefined)
        await dialog.getByTestId('dialog-cancel')
          .or(dialog.getByRole('button', { name: 'تراجع', exact: true })).first().click().catch(() => undefined)
        await dialog.waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => undefined)
      }
      const kind = error instanceof HarnessError ? error.kind
        : error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'AUTOMATION'
      throw new HarnessError(kind, `inspectUnstaffedClientStationWarning phase=${phase}`, { cause: error })
    }
  })
}

/** Read one employee/day cell from the same T-2 grid the station renders, without exposing row identity. */
export async function readDailySheetGridCell(page: ActionPage, input: DailySheetScope & { worker: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheetGridCell', opts, async () => {
    await selectDailySheet(page, input)
    const departmentId = await page.getByTestId('t2-department').inputValue()
    const probe = await page.evaluate(async ({ departmentId, period, date, worker }) => {
      const response = await fetch(`/api/attendance/grid?${new URLSearchParams({ department: departmentId, period })}`, { credentials: 'include' })
      if (!response.ok) return { status: response.status, cell: null }
      const body = await response.json() as {
        groups?: Array<{ name_ar?: string; rows?: Array<{ cells?: Array<Record<string, unknown>> }> }>
      }
      const group = (body.groups ?? []).find((item) => item.name_ar === worker)
      const cell = (group?.rows ?? []).flatMap((row) => row.cells ?? []).find((item) => item.date === date)
      if (!cell) return { status: response.status, cell: null }
      return {
        status: response.status,
        cell: {
          recordPresent: Boolean(cell.record_id),
          hours: typeof cell.hours === 'string' ? cell.hours : null,
          locked: typeof cell.locked === 'boolean' ? cell.locked : null,
          segmentCount: Array.isArray(cell.segments) ? cell.segments.length : 0,
          segments: Array.isArray(cell.segments) ? cell.segments.map((segment) => {
            const value = segment as { in_at?: unknown; out_at?: unknown; origin?: unknown; crosses_midnight?: unknown }
            return {
              in_at: typeof value.in_at === 'string' ? value.in_at : null,
              out_at: typeof value.out_at === 'string' ? value.out_at : null,
              origin: typeof value.origin === 'string' ? value.origin : null,
              crosses_midnight: value.crosses_midnight === true,
            }
          }) : [],
        },
      }
    }, { departmentId, period: input.date.slice(0, 7), date: input.date, worker: input.worker })
    if (probe.status !== 200) throw new ProductError('API_NON_2XX', `T-2 grid read returned HTTP ${probe.status}.`, { status: probe.status })
    if (!probe.cell) throw new HarnessError('SELECTOR_NOT_FOUND', `No T-2 grid cell was available for the selected employee on ${input.date}.`)
    return { date: input.date, ...probe.cell }
  })
}

/** Send the T-2 segment write against a current, locked cell and require the server's final-sheet guard. */
export async function assertDailySheetImmutable(page: ActionPage, input: DailySheetScope & { worker: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'assertDailySheetImmutable', opts, async () => {
    await selectDailySheet(page, input)
    const departmentId = await page.getByTestId('t2-department').inputValue()
    const probe = await page.evaluate(async ({ departmentId, period, date, worker }) => {
      const gridResponse = await fetch(`/api/attendance/grid?${new URLSearchParams({ department: departmentId, period })}`, { credentials: 'include' })
      if (!gridResponse.ok) return { status: gridResponse.status, cell: null, reasonCodeId: null, requiresNote: false }
      const grid = await gridResponse.json() as {
        groups?: Array<{ name_ar?: string; rows?: Array<{ cells?: Array<{ date?: string; locked?: boolean; record_id?: string | null; version?: number | null; segments?: Array<{ in_at: string; out_at: string; crosses_midnight?: boolean }> }> }> }>
      }
      const matches = (grid.groups ?? []).filter((group) => group.name_ar === worker)
      const cells = matches.flatMap((group) => (group.rows ?? []).flatMap((row) => row.cells ?? [])).filter((cell) => cell.date === date)
      const cell = cells.find((candidate) => candidate.locked && candidate.record_id && candidate.version && candidate.segments?.length)
      const reasonsResponse = await fetch('/api/attendance/correction-reasons', { credentials: 'include' })
      if (!reasonsResponse.ok) return { status: reasonsResponse.status, cell: cell ?? null, reasonCodeId: null, requiresNote: false }
      const reasons = await reasonsResponse.json() as { rows?: Array<{ id: string; requires_note: boolean }> }
      const reason = (reasons.rows ?? []).find((item) => !item.requires_note) ?? reasons.rows?.[0]
      return { status: gridResponse.status, cell: cell ?? null, reasonCodeId: reason?.id ?? null, requiresNote: reason?.requires_note ?? false }
    }, { departmentId, period: input.date.slice(0, 7), date: input.date, worker: input.worker })
    if (probe.status !== 200) throw new ProductError('API_NON_2XX', `T-2 immutable-write setup read returned HTTP ${probe.status}.`, { status: probe.status })
    if (!probe.cell?.locked || !probe.cell.record_id || !probe.cell.version || !probe.cell.segments?.length) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `No recorded locked T-2 cell was available for the requested worker on ${input.date}.`)
    }
    if (!probe.reasonCodeId) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-2 has no active attendance correction reason for the immutable-write probe.')

    const segments = probe.cell.segments.map((segment, index, all) => {
      const localParts = (instant: string) => {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant))
        const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
        return { date: `${values.year}-${values.month}-${values.day}`, clock: `${values.hour}:${values.minute}` }
      }
      const start = localParts(segment.in_at)
      const end = localParts(segment.out_at)
      const previousStartDate = index > 0 ? localParts(all[index - 1]!.in_at).date : input.date
      const startsNextDay = start.date > previousStartDate
      const endsNextDay = segment.crosses_midnight === true && start.clock === end.clock
      return {
        in_at: start.clock,
        out_at: end.clock,
        ...(startsNextDay ? { starts_next_day: true } : {}),
        ...(endsNextDay ? { ends_next_day: true } : {}),
      }
    })
    const result = await page.evaluate(async ({ recordId, expectedVersion, reasonCodeId, requiresNote, segments }) => {
      const response = await fetch(`/api/attendance/${encodeURIComponent(recordId)}/segments`, {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segments, reason_code_id: reasonCodeId, note: requiresNote ? 'اختبار قفل الكشف المعتمد' : null, expected_version: expectedVersion }),
      })
      let body: { code?: string } = {}
      try { body = await response.json() as { code?: string } } catch { /* HTTP status is still evidence */ }
      return { status: response.status, code: body.code ?? '' }
    }, { recordId: probe.cell.record_id, expectedVersion: probe.cell.version, reasonCodeId: probe.reasonCodeId, requiresNote: probe.requiresNote, segments })
    if (result.status !== 409 || result.code !== 'DailySheetImmutable') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 direct write returned HTTP ${result.status} ${result.code}; expected 409 DailySheetImmutable.`, { status: result.status, payload: result })
    }
    return { date: input.date, locked: true, status: result.status, code: result.code, segmentCount: segments.length }
  })
}

/** Send a valid manual-attendance create through the authenticated T-2 session and require the final-sheet guard. */
export async function assertManualAttendanceImmutable(page: ActionPage, input: DailySheetScope & { worker: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'assertManualAttendanceImmutable', opts, async () => {
    await selectDailySheet(page, input)
    const row = page.getByTestId('t2-row').filter({ hasText: input.worker })
    if (await row.count() !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not identify one T-2 worker row for ${input.worker}.`)
    const rowKey = await row.getAttribute('data-row-key')
    const contractId = rowKey?.split(':').at(-1) ?? ''
    if (!contractId) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-2 worker row has no contract key for the manual-write probe.')
    const result = await page.evaluate(async ({ contractId, date }) => {
      const reasonsResponse = await fetch('/api/attendance/correction-reasons', { credentials: 'include' })
      if (!reasonsResponse.ok) return { status: reasonsResponse.status, code: '' }
      const reasons = await reasonsResponse.json() as { rows?: Array<{ id: string; requires_note: boolean }> }
      const reason = (reasons.rows ?? []).find(item => !item.requires_note)
      if (!reason) return { status: 200, code: '' }
      const response = await fetch('/api/attendance/manual', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contract_id: contractId, entry_date: date, in_at: '08:00', out_at: '09:00', accepted_suggestion: false, suggested_seconds: null, reason_code_id: reason.id, note: null }),
      })
      let payload: { code?: string } = {}
      try { payload = await response.json() as { code?: string } } catch { /* status remains useful */ }
      return { status: response.status, code: payload.code ?? '' }
    }, { contractId, date: input.date })
    if (result.status !== 409 || result.code !== 'DailySheetImmutable') {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 manual-attendance write returned HTTP ${result.status} ${result.code}; expected 409 DailySheetImmutable.`, { status: result.status, payload: result })
    }
    return { date: input.date, status: result.status, code: result.code }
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
  signControlPresent: boolean
  signDisabled: boolean
  signReason: string
  panelBlockerCount: number
}

function normalizeBlockerText(value: string): string {
  return value.normalize('NFC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
}

/** Read the authoritative API result and the T-2 panel for the selected department/day. */
export async function readDailySheetReadiness(page: ActionPage, input: DailySheetScope & DailySheetSelectionOptions, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'readDailySheetReadiness', opts, async (): Promise<ReadinessResult> => {
    await selectDailySheet(page, input, { allowEmpty: input.allowEmpty })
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
    const expectedRows = response.body.blockers.map((blocker) => ({
      employee: blocker.employee.display_name,
      day: blocker.day.split('-').reverse().join('/'),
      problem: blocker.description,
      href: blocker.resolution?.href ?? null,
    }))
    try {
      await page.waitForFunction(({ ready, expected }) => {
        const panelElement = document.querySelector('[data-testid="t2-readiness"]') as HTMLElement | null
        if (!panelElement) return false
        const text = panelElement.innerText
        const headingReady = ready
          ? text.includes('كشف الدوام جاهز للإرسال') && !text.includes('كشف الدوام غير جاهز للإرسال')
          : text.includes('كشف الدوام غير جاهز للإرسال')
        if (!headingReady) return false
        for (const blocker of expected) {
          const employee = blocker.employee.normalize('NFC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
          const day = blocker.day.normalize('NFC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
          const problem = blocker.problem.normalize('NFC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
          let found = false
          for (const item of panelElement.querySelectorAll('[data-testid="t2-readiness-blocker"]')) {
            const rowText = (item as HTMLElement).innerText.normalize('NFC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()
            if (!rowText.includes(employee) || !rowText.includes(day) || !rowText.includes(problem)) continue
            if (blocker.href !== null) {
              let hrefFound = false
              for (const link of item.querySelectorAll('a[href]')) if (link.getAttribute('href') === blocker.href) hrefFound = true
              if (!hrefFound) continue
            }
            found = true
            break
          }
          if (!found) return false
        }
        return true
      }, { ready: response.body.ready, expected: expectedRows }, { timeout: opts.config?.timeoutMs ?? 30_000 })
    } catch {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 readiness panel did not render the current readiness state and every expected employee/day/problem/link row.')
    }
    const panelRows = await panel.getByTestId('t2-readiness-blocker').evaluateAll((items) => items.map((item) => ({
      text: (item as HTMLElement).innerText.trim(),
      hrefs: [...item.querySelectorAll('a[href]')].map((link) => link.getAttribute('href') ?? ''),
    })))
    const sign = page.getByTestId('t2-sign-off')
    const signControlPresent = (await sign.count()) > 0
    let signDisabled = true
    let signReason = ''
    if (signControlPresent) {
      signDisabled = await sign.isDisabled()
      signReason = (await sign.getAttribute('title')) ?? ''
    } else {
      const completedApproval = page.getByTestId('t2-completed-approval')
      const statusText = (await page.getByTestId('t2-status').innerText().catch(() => '')).trim()
      const completedVisible = await completedApproval.isVisible().catch(() => false)
      const selectedSheetLocked = statusText.includes('مقفل')
      if (!selectedSheetLocked || (!completedVisible && !input.allowEmpty)) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 readiness showed neither a sign control nor the completed, locked-sheet state.')
      }
      signReason = completedVisible ? 'approval_completed' : statusText
    }
    for (const blocker of response.body.blockers) {
      const displayedDay = blocker.day.split('-').reverse().join('/')
      const matchingRow = panelRows.find((row) => normalizeBlockerText(row.text).includes(normalizeBlockerText(blocker.employee.display_name))
        && normalizeBlockerText(row.text).includes(normalizeBlockerText(blocker.description))
        && normalizeBlockerText(row.text).includes(normalizeBlockerText(displayedDay)))
      if (!matchingRow) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 readiness panel omitted employee, day or problem for blocker ${blocker.kind}.`)
      }
      if (blocker.resolution && !matchingRow.hrefs.includes(blocker.resolution.href)) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 readiness panel omitted the resolution link for ${blocker.kind}.`)
      }
    }
    if (!response.body.ready && (!signControlPresent || !signDisabled || !signReason.includes('التوقيع متوقف'))) {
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
      signControlPresent,
      signDisabled,
      signReason,
      panelBlockerCount: panelRows.length,
    }
  })
}

/** Open each distinct linked resolver from T-2 and confirm that its route renders. */
export async function probeReadinessResolutionLinks(page: ActionPage, input: DailySheetScope, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'probeReadinessResolutionLinks', opts, async () => {
    const readOpts = { ...opts, evidence: 'none' as const }
    let readiness = await readDailySheetReadiness(page, input, readOpts)
    const blockersWithLinks = readiness.blockers.filter((blocker) => blocker.resolution)
    if (blockersWithLinks.length !== readiness.blockers.length) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 has ${readiness.blockers.length - blockersWithLinks.length} readiness blocker(s) without a resolver link.`)
    }
    const expectedLinkCount = blockersWithLinks.length
    const visibleLinkCount = await page.getByTestId('t2-readiness-link').count()
    if (visibleLinkCount !== expectedLinkCount) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 rendered ${visibleLinkCount} resolver links for ${expectedLinkCount} linked blockers.`)
    }

    const uniqueHrefs = [...new Set(blockersWithLinks.map((blocker) => blocker.resolution!.href))]
    const opened: Array<{ routePath: string; rendered: boolean }> = []
    for (const href of uniqueHrefs) {
      const linkIndex = await page.getByTestId('t2-readiness-link').evaluateAll((links, target) =>
        links.findIndex((link) => link.getAttribute('href') === target), href)
      if (linkIndex < 0) throw new HarnessError('SELECTOR_NOT_FOUND', 'A T-2 readiness resolver link disappeared before it could be opened.')
      const target = new URL(href, page.url())
      const reached = page.waitForURL((url) => url.pathname === target.pathname && url.search === target.search, {
        timeout: opts.config?.timeoutMs ?? 30_000,
      })
      await page.getByTestId('t2-readiness-link').nth(linkIndex).click()
      await reached
      await page.locator('main').waitFor({ state: 'visible' })
      const current = new URL(page.url())
      const routePath = current.pathname.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, ':key').replace(/\b\d{6,}\b/g, ':key')
      opened.push({ routePath, rendered: await page.locator('main').isVisible() })
      await gotoScreen(page, 'T-2', {}, { config: opts.config })
      readiness = await readDailySheetReadiness(page, input, readOpts)
    }
    return { blockerCount: readiness.blockers.length, linkedBlockerCount: expectedLinkCount, uniqueResolverCount: uniqueHrefs.length, opened }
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
    // The sign control is updated by the readiness request after the sheet list finishes
    // rendering. Read that authoritative UI/API state before judging a disabled control;
    // checking immediately after the status label can race the readiness response.
    const readiness = await readDailySheetReadiness(page, input, {
      config: opts.config ?? loadConfig(),
      evidence: 'none',
    })
    if (!readiness.ready) {
      throw new ProductError(
        'UI_FEEDBACK_MISMATCH',
        `T-2 sheet readiness blocks sign/send for ${input.department} on ${input.date}; blockers=${readiness.blockers.map((blocker) => blocker.kind).join(',') || 'unknown'}.`,
      )
    }
    const signButton = page.getByTestId('t2-sign-off')
    if (readiness.signDisabled || await signButton.isDisabled()) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-2 readiness was clear but sign/send remained disabled for ${input.department} on ${input.date}.`)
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
export async function acceptRosterSuggestion(page: ActionPage, input: DailySheetScope & { worker: string; contractId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'T-2', 'acceptRosterSuggestion', opts, async () => {
    await selectDailySheet(page, input)
    const rows = input.contractId
      ? page.getByTestId('t2-row').and(page.locator(`[data-row-key$=":${input.contractId}"]`)).filter({ hasText: input.worker })
      : page.getByTestId('t2-row').filter({ hasText: input.worker })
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
  input: DailySheetScope & DailySheetSelectionOptions & { route: readonly string[] | 'final' },
  name: string,
  urlPattern: RegExp,
  opts: ActionOptions,
) {
  return onScreen(page, 'T-2', name, opts, async () => {
    await selectDailySheet(page, input, { allowEmpty: input.allowEmpty })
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
export async function signAndSend(page: ActionPage, input: DailySheetScope & DailySheetSelectionOptions & { route: readonly string[] | 'final' }, opts: ActionOptions = {}) {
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
