import path from 'node:path'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import type { Locator } from 'playwright-core'
import { byTestIdOrText, choosePerson, onScreen, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type LeaveRequestResponse = { id?: string; request?: { id?: string }; leave_request?: { id?: string } }
type LeaveCorrectionResponse = {
  id?: string
  correction?: { id?: string; status?: string; kind?: 'cancel' | 'replace'; ranges?: Array<{ from_date: string; to_date: string }> }
}
type UploadResponse = { status: number; json: unknown }

function field(dialog: Locator, testId: string, label: string): Locator {
  const fallback = dialog.locator('label').filter({ hasText: label }).last().locator('xpath=..').locator('input, select, textarea').first()
  return dialog.getByTestId(testId).or(dialog.getByLabel(label, { exact: true })).or(fallback).first()
}

function leaveDialog(page: ActionPage, kind: 'request' | 'approve'): Locator {
  const title = kind === 'request' ? 'طلب إجازة جديد' : 'اعتماد طلب إجازة'
  const testId = kind === 'request' ? 'dialog-p5-request' : 'dialog-p5-approve'
  return page.getByTestId(testId)
    .or(page.getByRole('dialog', { name: title }))
    .or(page.locator('.fixed.inset-0.z-50 > div').filter({ hasText: title }))
    .first()
}

function asOfInput(page: ActionPage): Locator {
  return page.getByTestId('p5-as-of').or(page.locator('input[type="date"]')).first()
}

async function requestRow(page: ActionPage, input: { requestId?: string; leaveType?: string; status?: 'requested' | 'approved' | 'rejected' | 'cancelled' | 'superseded' }, timeoutMs = 30_000): Promise<{ row: Locator; requestId: string }> {
  let row: Locator
  if (input.requestId) {
    const escaped = input.requestId.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
    const preferred = page.locator(`[data-testid="p5-request-row"][data-row-key="${escaped}"]`)
    const fallback = page.locator(`main table tbody tr[data-row-key="${escaped}"]`)
    row = preferred.or(fallback).first()
  } else if (input.leaveType) {
    const preferred = page.getByTestId('p5-request-row')
    const fallback = page.locator('main table tbody tr')
    const statusText = input.status === 'requested' ? 'بانتظار الموافقة'
      : input.status === 'approved' ? 'معتمدة'
        : input.status === 'rejected' ? 'مرفوضة'
          : input.status === 'cancelled' ? 'ملغاة'
            : input.status === 'superseded' ? 'استبدلت بتصحيح معتمد' : undefined
    const filterRows = (rows: Locator) => {
      let selected = rows.filter({ hasText: input.leaveType! })
      if (statusText) selected = selected.filter({ hasText: statusText })
      return selected
    }
    const preferredRows = filterRows(preferred)
    const fallbackRows = filterRows(fallback)
    const rows = await preferredRows.count() ? preferredRows : fallbackRows
    await rows.first().waitFor({ state: 'visible', timeout: timeoutMs })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one P-5 request for leave type ${input.leaveType}.`)
    row = rows.first()
  } else {
    throw new HarnessError('CONFIGURATION', 'P-5 request decision needs a request ID or a leave type business key.')
  }
  await row.waitFor({ state: 'visible' })
  const requestId = input.requestId ?? await row.getAttribute('data-row-key')
  if (!requestId) throw new HarnessError('SELECTOR_NOT_FOUND', 'The P-5 request row has no key for its UI decision step.')
  return { row, requestId }
}

async function uploadEvidence(page: ActionPage, file: string): Promise<UploadResponse> {
  const upload = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'POST' && /\/api\/persons\/[^/]+\/documents(?:\?|$)/.test(url.pathname + url.search)
  }, { timeout: 30_000 })
  const dialog = leaveDialog(page, 'request')
  await field(dialog, 'p5-request-document', 'وثيقة مساندة (اختياري)').setInputFiles(file)
  const response = await upload
  const body = await response.json().catch(() => ({})) as unknown
  if (!response.ok()) throw new ProductError('API_NON_2XX', `Leave document upload returned HTTP ${response.status()}.`, { status: response.status(), payload: body })
  await page.getByText('مستند مرفوع', { exact: false }).waitFor({ state: 'visible' })
  return { status: response.status(), json: body }
}

async function chooseLeavePerson(page: ActionPage, person: string, timeoutMs = 30_000) {
  await choosePerson(page, person, 'p5-person-input', 'p5-person-option')
  await page.waitForLoadState('networkidle', { timeout: timeoutMs })
}

export async function readSummary(page: ActionPage, input: { person?: string; asOf?: string; leaveType?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'readSummary', opts, async () => {
    await page.getByTestId('p5-status').or(page.getByText('طلبات الإجازات', { exact: true })).first().waitFor({ state: 'visible' })
    if (input.person) await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) await asOfInput(page).fill(input.asOf)
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.getByTestId('p5-new-request').or(page.getByRole('button', { name: 'طلب إجازة جديد', exact: true })).first().waitFor({ state: 'visible' })
    const balanceRows = page.getByTestId('p5-balance-row')
    const selectedBalanceRows = input.leaveType ? balanceRows.filter({ hasText: input.leaveType }) : balanceRows
    const balances = await selectedBalanceRows.evaluateAll(function (items) {
      const rows: { leaveType: string; asOf: string; contractYearAnchor: string; opening: string; accrued: string; taken: string; adjusted: string; available: string; source: string }[] = []
      for (const item of items) {
        rows.push({
          leaveType: item.querySelector('[data-col-key="type"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          asOf: item.querySelector('[data-col-key="asOf"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          contractYearAnchor: item.querySelector('[data-col-key="anchor"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          opening: item.querySelector('[data-col-key="opening"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          accrued: item.querySelector('[data-col-key="accrued"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          taken: item.querySelector('[data-col-key="taken"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          adjusted: item.querySelector('[data-col-key="adjusted"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          available: item.querySelector('[data-col-key="available"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          source: item.querySelector('[data-col-key="source"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        })
      }
      return rows
    })
    return {
      requestRows: await page.getByTestId('p5-request-row').count().then(async (count) => count || page.locator('main table').first().locator('tbody tr').count()),
      balanceRows: balances.length,
      balances,
    }
  })
}

/** Read request rows for the selected person without returning their name or any row text. */
export async function readRequests(page: ActionPage, input: { person?: string; asOf?: string } = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'readRequests', opts, async () => {
    if (input.person) await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) await asOfInput(page).fill(input.asOf)
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    const preferred = page.getByTestId('p5-request-row')
    const rows = await preferred.count()
      ? preferred
      : page.locator('main table').first().locator('tbody tr')
    return rows.evaluateAll(function (items) {
      const result: { requestId: string; leaveType: string; dateRange: string; status: string; unpaidLabel: string | null }[] = []
      for (const item of items) {
        const requestId = item.getAttribute('data-row-key') ?? ''
        if (!requestId) continue
        const cells = item.querySelectorAll('td')
        const rawStatus = cells[5]?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        const status = rawStatus.includes('بانتظار الموافقة') ? 'requested'
          : rawStatus.includes('معتمدة') ? 'approved'
            : rawStatus.includes('مرفوضة') ? 'rejected'
              : rawStatus.includes('ملغاة') ? 'cancelled'
                : rawStatus.includes('استبدلت بتصحيح معتمد') ? 'superseded' : 'unknown'
        result.push({
          requestId,
          leaveType: cells[1]?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          dateRange: cells[2]?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          status,
          unpaidLabel: item.querySelector('[data-testid="p5-unpaid-days"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        })
      }
      return result
    })
  })
}

/** Read the visible actions for one request without returning employee names or row text. */
export async function inspectRequestActions(page: ActionPage, input: { person: string; requestId: string; asOf?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'inspectRequestActions', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) {
      await asOfInput(page).fill(input.asOf)
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const selected = await requestRow(page, { requestId: input.requestId }, opts.config?.timeoutMs)
    const buttons = selected.row.getByRole('button')
    const labels = (await buttons.allTextContents()).map((label) => label.replace(/\s+/g, ' ').trim()).filter(Boolean)
    const status = await selected.row.getByText('معتمدة', { exact: true }).count()
      ? 'approved'
      : await selected.row.getByText('بانتظار الموافقة', { exact: true }).count()
        ? 'requested'
        : 'other'
    const cancelControlCount = await buttons.filter({ hasText: /إلغاء|عكس|cancel|reverse/i }).count()
    return { requestId: input.requestId, status, buttonLabels: labels, cancelControlCount }
  })
}

export async function createRequest(page: ActionPage, input: {
  person: string
  leaveType: string
  from: string
  to?: string
  contract?: string
  document?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'createRequest', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    await byTestIdOrText(page, 'p5-new-request', 'button', 'طلب إجازة جديد').click()
    const dialog = leaveDialog(page, 'request')
    await dialog.waitFor({ state: 'visible' })
    const type = field(dialog, 'p5-leave-type', 'نوع الإجازة')
    await type.waitFor({ state: 'visible' })
    await type.selectOption({ label: input.leaveType })
    await field(dialog, 'p5-from-date', 'من').fill(input.from)
    await field(dialog, 'p5-to-date', 'إلى').fill(input.to ?? input.from)
    const contract = field(dialog, 'p5-contract', 'العقد')
    await contract.waitFor({ state: 'visible' })
    if (input.contract) await contract.selectOption({ label: input.contract })
    if (input.document) await uploadEvidence(page, input.document)
    const response = await clickAndWaitForApi(byTestIdOrText(page, 'p5-submit-request', 'button', 'إرسال الطلب'), {
      page, method: 'POST', urlPattern: /\/api\/leave-requests(?:\?|$)/,
    })
    const payload = response.json as LeaveRequestResponse
    const requestId = payload.request?.id ?? payload.leave_request?.id ?? payload.id
    if (!requestId) throw new HarnessError('AUTOMATION', 'P-5 create response did not include a request key for the UI decision step.')
    return { status: response.status, requestId, from: input.from, to: input.to ?? input.from }
  })
}

export async function approveRequest(page: ActionPage, input: {
  person: string
  requestId?: string
  leaveType?: string
  status?: 'requested' | 'approved' | 'rejected' | 'cancelled'
  asOf?: string
  conditionKind?: '' | 'hospitalised' | 'medical_committee'
  note?: string
  document?: string
  /** Accept the owner-defined 409 response for an approved paid-leave/attendance overlap. */
  expectSickAttendanceConflict?: boolean
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'approveRequest', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) {
      await asOfInput(page).fill(input.asOf)
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const selected = await requestRow(page, input, opts.config?.timeoutMs)
    const { row, requestId } = selected
    await row.getByTestId('p5-approve').or(row.getByRole('button', { name: 'اعتماد', exact: true })).first().click()
    const dialog = leaveDialog(page, 'approve')
    await dialog.waitFor({ state: 'visible' })
    await field(dialog, 'p5-condition', 'الشرط الذي تدعمه الوثيقة').selectOption(input.conditionKind ?? '')
    if (input.note) await field(dialog, 'p5-note', 'ملاحظة (اختياري)').fill(input.note)
    if (input.document) {
      const upload = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/persons\/[^/]+\/documents/.test(new URL(response.url()).pathname), { timeout: 30_000 })
      await field(dialog, 'p5-approval-document', 'وثيقة الشرط').setInputFiles(input.document)
      const uploaded = await upload
      const body = await uploaded.json().catch(() => ({}))
      if (!uploaded.ok()) throw new ProductError('API_NON_2XX', `Leave approval document returned HTTP ${uploaded.status()}.`, { status: uploaded.status(), payload: body })
      await dialog.getByText('مستند مرفوع', { exact: false }).waitFor({ state: 'visible' })
    }
    const approveButton = byTestIdOrText(page, 'p5-confirm-approve', 'button', 'اعتماد الطلب')
    if (input.expectSickAttendanceConflict) {
      return submitSickAttendanceConflictApproval(page, requestId, { ...opts, evidence: 'none' })
    }
    const result = await clickAndWaitForApi(approveButton, {
      page, method: 'POST', urlPattern: new RegExp(`/api/leave-requests/${requestId}/approve(?:\\?|$)`),
    })
    const payload = result.json as Record<string, unknown>
    const request = typeof payload['request'] === 'object' && payload['request'] !== null
      ? payload['request'] as Record<string, unknown>
      : {}
    return {
      status: result.status,
      requestId,
      tierApplied: Array.isArray(payload['tier_applied']) ? payload['tier_applied'] : [],
      cappedAtBalance: typeof payload['capped_at_balance'] === 'boolean' ? payload['capped_at_balance'] : null,
      entitlementDaysTaken: typeof request['entitlement_days_taken'] === 'string' ? request['entitlement_days_taken'] : null,
      unpaidDays: typeof request['unpaid_days'] === 'string' ? request['unpaid_days'] : null,
    }
  })
}

/** Submit approval and require the stable paid-leave attendance 409 response. */
export async function submitSickAttendanceConflictApproval(page: ActionPage, requestId: string, opts: ActionOptions = {}) {
  return withEvidence(page, opts, { name: 'submitSickAttendanceConflictApproval', screen: 'P-5', expected: 'the server refuses a paid-leave approval with its stable attendance-conflict code' }, async () => {
    const urlPattern = new RegExp(`/api/leave-requests/${requestId}/approve(?:\\?|$)`)
    const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && urlPattern.test(response.url()), { timeout: opts.config?.timeoutMs ?? 30_000 })
    void responsePromise.catch(() => undefined)
    await byTestIdOrText(page, 'p5-confirm-approve', 'button', 'اعتماد الطلب').click()
    const response = await responsePromise
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>
    if (response.status() !== 409 || payload['code'] !== 'SickLeaveAttendanceConflict') {
      throw new ProductError('API_NON_2XX', `Expected paid-leave attendance conflict refusal, received HTTP ${response.status()}.`, { status: response.status(), payload })
    }
    await page.getByTestId('p5-approval-error').or(page.getByText('لا يمكن اعتماد طلب', { exact: false })).first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    return {
      status: response.status(),
      requestId,
      conflict: true,
      errorCode: String(payload['code']),
      messageAr: typeof payload['message_ar'] === 'string' ? payload['message_ar'] : '',
      details: payload['details'] ?? null,
    }
  })
}

/** Read the P-5 approval refusal after the server has rejected a paid-leave overlap. */
export async function readSickAttendanceRefusal(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return withEvidence(page, opts, { name: 'readSickAttendanceRefusal', screen: 'P-5', expected: 'the refusal preserves R8 hours-reduction guidance and points genuine-work cases to the second-user approved-leave correction workflow' }, async () => {
    const alert = page.getByTestId('p5-approval-error').or(page.getByText('لا يمكن اعتماد طلب', { exact: false })).first()
    await alert.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    const messageAr = (await alert.innerText()).replace(/\s+/g, ' ').trim()
    const dates = [...messageAr.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((match) => match[0])
    return {
      messageAr,
      dates,
      r8HoursReductionGuidance: messageAr.includes('خفّض ساعات الأجر') && messageAr.includes('تسجيل السبب'),
      leaveCorrectionGuidance: messageAr.includes('تصحيح إجازة معتمدة') && messageAr.includes('موافقة مستخدم ثانٍ'),
      actionable: messageAr.includes('شبكة الدوام الشهرية')
        && messageAr.includes('خفّض ساعات الأجر')
        && messageAr.includes('تصحيح إجازة معتمدة')
        && messageAr.includes('موافقة مستخدم ثانٍ'),
      containsInternalScreenCode: /(?:T|P)-\d/.test(messageAr),
    }
  })
}

export async function rejectRequest(page: ActionPage, input: { person: string; requestId?: string; leaveType?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'rejectRequest', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    const selected = await requestRow(page, input, opts.config?.timeoutMs)
    const { row, requestId } = selected
    const button = row.getByTestId('p5-reject').or(row.getByRole('button', { name: 'رفض', exact: true })).first()
    const response = await clickAndWaitForApi(button, {
      page, method: 'POST', urlPattern: new RegExp(`/api/leave-requests/${requestId}/reject(?:\\?|$)`),
    })
    return { status: response.status, requestId }
  })
}

/** Propose the controlled, reason-coded correction from an approved P-5 request row. */
export async function proposeLeaveCorrection(page: ActionPage, input: {
  person: string
  requestId: string
  kind: 'cancel' | 'replace'
  ranges?: Array<{ from: string; to?: string }>
  reason: string
  note: string
  asOf?: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'proposeLeaveCorrection', opts, async () => {
    if (input.kind === 'replace' && (!input.ranges || input.ranges.length === 0)) {
      throw new HarnessError('CONFIGURATION', 'A replacement correction needs at least one retained date range.')
    }
    if (input.kind === 'cancel' && input.ranges?.length) {
      throw new HarnessError('CONFIGURATION', 'A full cancellation cannot include retained date ranges.')
    }
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) {
      await asOfInput(page).fill(input.asOf)
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const selected = await requestRow(page, { requestId: input.requestId, status: 'approved' }, opts.config?.timeoutMs)
    const previewUrl = `/api/leave-requests/${input.requestId}/correction-preview`
    const previewPromise = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'GET' && url.pathname === previewUrl
    }, { timeout: opts.config?.timeoutMs ?? 30_000 })
    const opener = selected.row.getByTestId(`p5-correction-open-${input.requestId}`)
      .or(page.getByTestId(`p5-correction-open-${input.requestId}`))
      .or(selected.row.getByRole('button', { name: 'تصحيح إجازة معتمدة', exact: true })).first()
    await opener.click()
    const previewResponse = await previewPromise
    const preview = await previewResponse.json().catch(() => ({})) as { attended_dates?: string[]; non_working_dates?: string[] }
    if (!previewResponse.ok()) throw new ProductError('API_NON_2XX', `Leave correction preview returned HTTP ${previewResponse.status()}.`)
    const dialog = page.getByTestId('dialog-p5-leave-correction')
      .or(page.getByRole('dialog', { name: 'تصحيح إجازة معتمدة' })).first()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('p5-correction-kind').selectOption(input.kind)

    const ranges = input.ranges ?? []
    if (input.kind === 'replace') {
      await dialog.getByTestId('p5-correction-range-from-0').waitFor({ state: 'visible' })
      const rangeRows = dialog.locator('[data-testid^="p5-correction-range-row-"]')
      let rangeCount = await rangeRows.count()
      while (rangeCount < ranges.length) {
        await dialog.getByTestId('p5-correction-add-range').click()
        rangeCount = await rangeRows.count()
      }
      while (rangeCount > ranges.length) {
        await rangeRows.nth(rangeCount - 1).getByRole('button', { name: 'حذف', exact: true }).click()
        rangeCount = await rangeRows.count()
      }
      for (const [index, range] of ranges.entries()) {
        await dialog.getByTestId(`p5-correction-range-from-${index}`).fill(range.from)
        await dialog.getByTestId(`p5-correction-range-to-${index}`).fill(range.to ?? range.from)
      }
    }
    await dialog.getByTestId('p5-correction-reason').selectOption({ label: input.reason })
    await dialog.getByTestId('p5-correction-note').fill(input.note)
    // The Modal renders its footer beside the content node carrying
    // `dialog-p5-leave-correction`, so the submit control is a sibling of
    // `dialog`, not its descendant. Keep the stable test id first and a
    // visible Arabic label fallback for environments that omit test ids.
    const submit = page.getByTestId('p5-correction-submit')
      .or(page.getByRole('button', { name: 'إرسال طلب التصحيح للمراجعة', exact: true })).first()
    const result = await clickAndWaitForApi(submit, {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/leave-requests/${input.requestId}/corrections(?:\\?|$)`),
    })
    const payload = result.json as LeaveCorrectionResponse
    const correctionId = payload.correction?.id ?? payload.id
    if (!correctionId) throw new HarnessError('AUTOMATION', 'P-5 correction response did not include its correction key.')
    return {
      status: result.status,
      correctionId,
      kind: input.kind,
      ranges,
      attendedDates: preview.attended_dates ?? [],
      nonWorkingDates: preview.non_working_dates ?? [],
    }
  })
}

/** Decide a pending correction as the currently signed-in, eligible second user. */
export async function decideLeaveCorrection(page: ActionPage, input: {
  person: string
  correctionId: string
  decision: 'approve' | 'reject'
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'decideLeaveCorrection', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    const action = input.decision === 'approve' ? 'approve' : 'reject'
    const button = page.getByTestId(`p5-correction-${action}-${input.correctionId}`)
    await button.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    if (await button.isDisabled()) {
      throw new ProductError('VISIBLE_ERROR', 'A correction proposer cannot approve or reject their own correction.')
    }
    const result = await clickAndWaitForApi(button, {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/leave-corrections/${input.correctionId}/${action}(?:\\?|$)`),
    })
    const payload = result.json as LeaveCorrectionResponse
    return { status: result.status, correctionId: payload.correction?.id ?? input.correctionId, decision: input.decision }
  })
}

/** Let the original proposer withdraw their own pending correction. */
export async function withdrawLeaveCorrection(page: ActionPage, input: {
  person: string
  correctionId: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'withdrawLeaveCorrection', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    const button = page.getByTestId(`p5-withdraw-correction-${input.correctionId}`)
    await button.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    if (await button.isDisabled()) {
      throw new ProductError('VISIBLE_ERROR', 'The pending leave correction cannot be withdrawn by this user.')
    }
    const result = await clickAndWaitForApi(button, {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/leave-corrections/${input.correctionId}/withdraw(?:\\?|$)`),
    })
    const payload = result.json as LeaveCorrectionResponse
    return { status: result.status, correctionId: payload.correction?.id ?? input.correctionId, decision: 'withdrawn' }
  })
}

/** Read correction decisions alongside the request rows that show the superseded original and replacements. */
export async function readLeaveHistory(page: ActionPage, input: { person: string; asOf?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-5', 'readLeaveHistory', opts, async () => {
    await chooseLeavePerson(page, input.person, opts.config?.timeoutMs)
    if (input.asOf) {
      await asOfInput(page).fill(input.asOf)
      await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const preferredRows = page.getByTestId('p5-request-row')
    const requestRowsLocator = await preferredRows.count()
      ? preferredRows
      : page.locator('main table').first().locator('tbody tr')
    const requestRows = await requestRowsLocator.evaluateAll(function (items) {
      return Array.from(items, (item) => {
        const cells = item.querySelectorAll('td')
        const rawStatus = cells[5]?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        const status = rawStatus.includes('استبدلت بتصحيح معتمد') ? 'superseded'
          : rawStatus.includes('معتمدة') ? 'approved'
            : rawStatus.includes('بانتظار الموافقة') ? 'requested'
              : rawStatus.includes('مرفوضة') ? 'rejected'
                : rawStatus.includes('ملغاة') ? 'cancelled' : 'unknown'
        return {
          requestId: item.getAttribute('data-row-key') ?? '',
          leaveType: cells[1]?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          dateRange: cells[2]?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          status,
        }
      }).filter((row) => row.requestId.length > 0)
    })
    const history = page.getByTestId('p5-correction-history')
    const correctionRows = await history.locator('[data-testid^="p5-correction-history-row-"]').evaluateAll(function (items) {
      return Array.from(items, (item) => ({
        summary: item.querySelector('.font-semibold')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        note: item.querySelector('.text-slate-500')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        retainedRanges: item.querySelector('.mt-1')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        status: item.lastElementChild?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      }))
    })
    return { requestRows, correctionRows }
  })
}

export const defaultDocumentFixture = () => path.join(loadConfig().worktree, 'tools/e2e/fixtures/photo.png')
