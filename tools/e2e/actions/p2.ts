import { randomUUID } from 'node:crypto'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError, ProductError } from '../errors.js'
import { businessRow, onScreen, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import type { Locator } from 'playwright-core'

export interface PayrollScope { month: string; scope: string }
export interface PayCycleScope { cycleId: string }

async function runSequenceFromResponseOrVisibleRow(page: ActionPage, runId: string, payload: Record<string, unknown>, timeoutMs: number): Promise<number> {
  const run = payload.run && typeof payload.run === 'object' ? payload.run as Record<string, unknown> : {}
  const responseSequence = Number(payload.sequence ?? run.sequence)
  if (Number.isSafeInteger(responseSequence) && responseSequence > 0) return responseSequence

  await page.waitForFunction((wanted) => [...document.querySelectorAll('[data-testid="p2-row"]')]
    .some((candidate) => candidate.getAttribute('data-row-key') === wanted), runId, { timeout: timeoutMs })
  const visibleRow = await businessRow(page, 'p2-row', runId)
  const rawSequence = (await visibleRow.locator('[data-col-key="sequence"]').innerText()).trim()
  const normalized = rawSequence.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[^0-9]/g, '')
  const sequence = Number(normalized)
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new HarnessError('AUTOMATION', `P-2 visible run ${runId} did not show a positive sequence.`)
  }
  return sequence
}

/** Run the selected free-date payroll cycle through P-2's visible cycle picker. */
export async function runPayCycle(page: ActionPage, input: PayCycleScope & { stage: 'audit' | 'post_audit' | 'payment' }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'runPayCycle', opts, async () => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.cycleId)) {
      throw new HarnessError('CONFIGURATION', 'P-2 cycle run needs a valid visible cycle id.')
    }
    const period = page.getByTestId('p2-period')
    await period.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const value = `cycle:${input.cycleId}`
    try {
      await page.waitForFunction((wanted) => [...(document.querySelector('[data-testid="p2-period"]') as HTMLSelectElement | null)?.options ?? []]
        .some((option) => (option as HTMLOptionElement).value === wanted), value, { timeout: opts.config?.timeoutMs ?? 30_000 })
    } catch (cause) {
      const availableCycles = await period.locator('option').evaluateAll((options) => options
        .map((option) => (option as HTMLOptionElement).value)
        .filter((option) => option.startsWith('cycle:')))
      throw new ProductError('VISIBLE_ERROR', `P-2 does not offer the requested pay cycle; available cycle options: ${availableCycles.join(', ')}.`, {
        payload: { code: 'pay_cycle_unavailable', requestedCycleId: input.cycleId, availableCycles },
        cause,
      })
    }
    await period.selectOption(value)
    await page.getByTestId('p2-version-kind').selectOption(input.stage)
    const response = await clickAndWaitForApi<Record<string, unknown>>(
      page.getByTestId('p2-start-run'),
      { page, method: 'POST', urlPattern: '/api/payroll/runs', timeoutMs: 120_000 },
    )
    const id = String(response.json.run_id ?? response.json.id ?? '')
    if (!id) throw new HarnessError('AUTOMATION', 'P-2 cycle run response omitted its run id.')
    await page.waitForFunction(() => /مكتمل|محجوب|فشل|مجمَّد/.test(document.querySelector('[data-testid="p2-run-status"]')?.textContent ?? ''), undefined, { timeout: 300_000 })
    const sequence = await runSequenceFromResponseOrVisibleRow(page, id, response.json, opts.config?.timeoutMs ?? 30_000)
    return {
      id,
      cycleId: input.cycleId,
      sequence,
      status: await page.getByTestId('p2-run-status').innerText(),
      halts: await readBlockers(page, {}, { ...opts, evidence: 'none' }),
      response: response.json,
    }
  })
}

async function selectPeriodOnPage(page: ActionPage, input: PayrollScope, opts: ActionOptions = {}) {
    const monthPicker = page.getByTestId('p2-month')
    await monthPicker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 })
    const availableMonths = await monthPicker.locator('option').evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value).filter(Boolean),
    )
    if (!availableMonths.includes(input.month)) {
      throw new ProductError(
        'VISIBLE_ERROR',
        `P-2 does not offer payroll month ${input.month}; available months: ${availableMonths.join(', ')}.`,
        { payload: { code: 'payroll_month_unavailable', requestedMonth: input.month, availableMonths } },
      )
    }
    await monthPicker.selectOption(input.month)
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
}

export async function selectPeriod(page: ActionPage, input: PayrollScope, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'selectPeriod', opts, async () => selectPeriodOnPage(page, input, opts))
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
    const sequence = await runSequenceFromResponseOrVisibleRow(page, id, response.json, opts.config?.timeoutMs ?? 30_000)
    return { id, sequence, status: await page.getByTestId('p2-run-status').innerText(), halts: await readBlockers(page, {}, { ...opts, evidence: 'none' }), response: response.json }
  })
}

export interface ConcurrentPayrollAttempt {
  httpStatus: number
  errorCode: string | null
  retryable: boolean
  runId: string | null
  sequence: number | null
  runStatus: string | null
  terminal: boolean
  readStatus: number | null
}

/**
 * G-27 API-only probe: send exactly two simultaneous starts from this authenticated
 * owner session, with distinct idempotency keys. It never retries either POST; successful
 * starts are read by id until terminal so a halted run remains visible as halted.
 */
export async function probeDirectConcurrentStarts(
  page: ActionPage,
  input: PayrollScope & { versionKind: 'audit' | 'post_audit' | 'payment'; pollTimeoutMs?: number },
  opts: ActionOptions = {},
) {
  return withEvidence(page, opts, {
    name: 'probeDirectConcurrentStarts',
    screen: 'P-2',
    expected: 'two same-owner API starts use distinct idempotency keys and return separate run outcomes',
  }, async () => {
    const pollTimeoutMs = input.pollTimeoutMs ?? 120_000
    if (!Number.isSafeInteger(pollTimeoutMs) || pollTimeoutMs < 1_000 || pollTimeoutMs > 300_000) {
      throw new HarnessError('CONFIGURATION', 'P-2 concurrent-start poll timeout must be between 1000 and 300000 ms.')
    }
    const selected = await selectPeriod(page, input, { ...opts, evidence: 'none' })
    const [departmentId, selectedMonth] = selected.value.split('|')
    if (!departmentId || selectedMonth !== input.month || !/^[A-Za-z0-9_-]+$/.test(departmentId)) {
      throw new HarnessError('AUTOMATION', 'P-2 did not resolve the selected department/month to a usable API scope.')
    }

    const idempotencyKeys: [string, string] = [randomUUID(), randomUUID()]
    const body = { department_id: departmentId, year_month: input.month, version_kind: input.versionKind }
    const requestBase = new URL(page.url()).origin
    const request = page.request
    const attempts = await Promise.all(idempotencyKeys.map(async (key) => {
      let status = 0
      let responseBody: Record<string, unknown> = { code: 'NetworkError', retryable: true }
      try {
        const response = await request.post(`${requestBase}/api/payroll/runs`, {
          data: body,
          headers: { 'Idempotency-Key': key },
          timeout: opts.config?.timeoutMs ?? 30_000,
        })
        status = response.status()
        const json: unknown = await response.json().catch(() => ({}))
        responseBody = json && typeof json === 'object' ? json as Record<string, unknown> : {}
      } catch {
        // A transport failure remains an explicit failed attempt; the probe never retries.
      }
      const error = responseBody.error && typeof responseBody.error === 'object'
        ? responseBody.error as Record<string, unknown>
        : {}
      const runId = typeof responseBody.run_id === 'string' ? responseBody.run_id : null
        const accepted = status >= 200 && status < 300
        let sequence: number | null = null
        let runStatus: string | null = null
        let terminal = false
        let readStatus: number | null = null

        if (accepted && runId) {
          const deadline = Date.now() + pollTimeoutMs
          do {
            let payload: Record<string, unknown> = {}
            try {
              const read = await request.get(`${requestBase}/api/payroll/runs/${encodeURIComponent(runId)}`, {
                timeout: opts.config?.timeoutMs ?? 30_000,
              })
              readStatus = read.status()
              const json: unknown = await read.json().catch(() => ({}))
              payload = json && typeof json === 'object' ? json as Record<string, unknown> : {}
              if (!read.ok()) break
            } catch {
              readStatus = 0
              break
            }
            const run = payload.run && typeof payload.run === 'object'
              ? payload.run as Record<string, unknown>
              : {}
            const rawSequence = run.sequence
            sequence = typeof rawSequence === 'number' && Number.isSafeInteger(rawSequence)
              ? rawSequence
              : typeof rawSequence === 'string' && Number.isSafeInteger(Number(rawSequence))
                ? Number(rawSequence)
                : null
            runStatus = typeof run.status === 'string' ? run.status : null
            terminal = runStatus === 'halted' || runStatus === 'completed' || runStatus === 'failed' || runStatus === 'frozen'
            if (terminal || Date.now() >= deadline) break
            await new Promise((resolve) => setTimeout(resolve, 250))
          } while (Date.now() < deadline)
        }

        const code = typeof responseBody.code === 'string' ? responseBody.code : typeof error.code === 'string' ? error.code : null
        return {
          httpStatus: status,
          errorCode: code,
          retryable: status === 503 || responseBody.retryable === true || error.retryable === true,
          runId,
          sequence,
          runStatus,
          terminal,
          readStatus,
        }
    }))

    if (attempts.length !== 2) throw new HarnessError('AUTOMATION', 'P-2 concurrent-start probe did not return both API attempts.')
    if (attempts.some((attempt) => attempt.httpStatus >= 200 && attempt.httpStatus < 300 && !attempt.runId)) {
      throw new HarnessError('AUTOMATION', 'A successful P-2 start response did not include its run id.')
    }
    const started = attempts.filter((attempt) => attempt.runId !== null)
    const sequences = started.map((attempt) => attempt.sequence).filter((sequence): sequence is number => sequence !== null)
    const uniqueSequences = new Set(sequences)
    const outcome = started.length === 2
      ? sequences.length === 2 && uniqueSequences.size === 2 ? 'two-distinct-sequences' : 'two-starts-sequence-unresolved-or-duplicate'
      : started.length === 1 ? 'one-start-one-refusal' : 'both-refused'
    return {
      month: input.month,
      scope: input.scope,
      versionKind: input.versionKind,
      distinctIdempotencyKeys: idempotencyKeys[0] !== idempotencyKeys[1],
      outcome,
      attempts,
    }
  })
}

async function runRowBySequence(page: ActionPage, sequence: number): Promise<Locator> {
  const rows = page.getByTestId('p2-row')
  const matches: Locator[] = []
  for (let index = 0; index < await rows.count(); index += 1) {
    const row = rows.nth(index)
    const sequenceCell = row.locator('[data-col-key="sequence"]')
    if (await sequenceCell.count() && (await sequenceCell.innerText()).trim() === String(sequence)) matches.push(row)
  }
  if (matches.length !== 1) {
    throw new HarnessError(
      matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
      `Could not identify one P-2 payment run with sequence ${sequence}.`,
    )
  }
  return matches[0]!
}

/** Freeze the selected latest payment run through P-2, using its visible sequence as the business key. */
export async function freezeRun(page: ActionPage, input: {
  runId?: string
  sequence: number
  reason: string
  month?: string
  scope?: string
  expectRefusal?: { status: number; reason: string; messageArIncludes?: string }
}, opts: ActionOptions = {}) {
  return onScreen(page, 'P-2', 'freezeRun', opts, async () => {
    if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) {
      throw new HarnessError('CONFIGURATION', 'A positive payment-run sequence is required.')
    }
    if (Boolean(input.month) !== Boolean(input.scope)) {
      throw new HarnessError('CONFIGURATION', 'P-2 freeze period selection requires both month and scope.')
    }
    if (input.month && input.scope) await selectPeriodOnPage(page, { month: input.month, scope: input.scope }, opts)
    const row = input.runId
      ? await businessRow(page, 'p2-row', input.runId)
      : await runRowBySequence(page, input.sequence)
    await row.click()
    const button = page.getByTestId('p2-freeze')
    await button.waitFor({ state: 'visible' })
    await button.click()
    const dialog = page.getByTestId('dialog-p2-freeze')
    await dialog.getByTestId('p2-freeze-reason').fill(input.reason)
    let response: { status: number; json: Record<string, unknown> }
    try {
      response = await clickAndWaitForApi<Record<string, unknown>>(
        dialog.getByTestId('p2-confirm-freeze'),
        { page, method: 'POST', urlPattern: /\/api\/payroll\/runs\/[^/]+\/freeze$/ },
      )
    } catch (error) {
      if (!input.expectRefusal || !(error instanceof ProductError) || error.status !== input.expectRefusal.status) throw error
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
      const refusalReason = String(details.reason ?? payload.reason ?? '')
      const messageAr = String(payload.messageAr ?? payload.message_ar ?? '')
      if (refusalReason !== input.expectRefusal.reason
        || (input.expectRefusal.messageArIncludes && !messageAr.includes(input.expectRefusal.messageArIncludes))) throw error
      return {
        runId: input.runId,
        reason: input.reason,
        status: 'refused' as const,
        httpStatus: error.status,
        refusalReason,
        messageAr,
        response: payload,
      }
    }
    if (input.expectRefusal) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-2 accepted a freeze that was expected to be refused.', {
        status: response.status,
        payload: response.json,
      })
    }
    await page.getByTestId('p2-freeze-status').waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('[data-testid="p2-freeze-status"]')?.textContent?.includes('نسخة الدفع مجمّدة') ?? false)
    return { runId: input.runId, reason: input.reason, status: 'frozen', response: response.json }
  })
}

/** Direct API probe for a freeze refusal when the selected run does not expose a usable UI control. */
export async function probeFreezeRefusal(page: ActionPage, input: {
  month: string
  scope: string
  sequence: number
  runId?: string
  reason: string
  expectRefusal: { status: number; code: string; reason?: string; messageArIncludes?: string }
}, opts: ActionOptions = {}) {
  return withEvidence(page, opts, {
    name: 'probeFreezeRefusal',
    screen: 'P-2',
    expected: 'the selected payment run is refused by the freeze API with its expected domain reason and Arabic message',
  }, async () => {
    const root = page.getByTestId('screen-p2')
    await root.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const monthPicker = page.getByTestId('p2-month')
    const periodPicker = page.getByTestId('p2-period')
    await monthPicker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const selectedMonth = await monthPicker.inputValue()
    const selectedPeriod = await periodPicker.inputValue()
    const selectedLabel = (await periodPicker.locator('option:checked').textContent())?.trim() ?? ''
    if (selectedMonth !== input.month
      || !selectedPeriod.endsWith('|' + input.month)
      || (!selectedPeriod.startsWith(input.scope) && !selectedLabel.includes(input.scope))) {
      throw new HarnessError('AUTOMATION', 'P-2 is not showing the requested month and scope for the freeze probe.')
    }
    const rows = page.locator('table').first().getByTestId('p2-row')
    const matches: Locator[] = []
    for (let index = 0; index < await rows.count(); index += 1) {
      const row = rows.nth(index)
      const sequenceText = (await row.locator('[data-col-key="sequence"]').innerText()).trim()
      const normalized = sequenceText.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[^0-9]/g, '')
      if (Number(normalized) === input.sequence) matches.push(row)
    }
    if (input.runId) {
      const byId: Locator[] = []
      for (const row of matches) {
        if (await row.getAttribute('data-row-key') === input.runId) byId.push(row)
      }
      matches.splice(0, matches.length, ...byId)
    }
    if (matches.length !== 1) {
      throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', 'P-2 did not identify one payment run by sequence.')
    }
    const runId = await matches[0]!.getAttribute('data-row-key')
    if (!runId || !/^[A-Za-z0-9_-]{8,64}$/.test(runId)) {
      throw new HarnessError('AUTOMATION', 'P-2 selected row did not expose a usable payment-run reference.')
    }

    const requestBase = new URL(page.url()).origin
    const response = await page.request.post(`${requestBase}/api/payroll/runs/${encodeURIComponent(runId)}/freeze`, {
      data: { reason: input.reason },
      timeout: opts.config?.timeoutMs ?? 30_000,
    })
    const body: unknown = await response.json().catch(() => ({}))
    const payload = body && typeof body === 'object' ? body as Record<string, unknown> : {}
    const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
    const code = String(payload.code ?? '')
    const refusalReason = String(details.reason ?? payload.reason ?? '')
    const messageAr = String(payload.messageAr ?? payload.message_ar ?? '')
    if (response.status() !== input.expectRefusal.status
      || code !== input.expectRefusal.code
      || (input.expectRefusal.reason !== undefined && refusalReason !== input.expectRefusal.reason)
      || (input.expectRefusal.messageArIncludes && !messageAr.includes(input.expectRefusal.messageArIncludes))) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-2 freeze API refusal did not match the expected status, domain reason, and Arabic message.', {
        status: response.status(),
        payload,
      })
    }
    return {
      runId,
      httpStatus: response.status(),
      code,
      refusalReason,
      messageAr,
    }
  })
}

/** Backward-compatible name for the original stale-allowance freeze refusal probe. */
export async function probeStaleFreezeRefusal(page: ActionPage, input: {
  month: string
  scope: string
  sequence: number
  runId?: string
  reason: string
  expectRefusal: { status: number; reason: string; messageArIncludes?: string }
}, opts: ActionOptions = {}) {
  return probeFreezeRefusal(page, {
    ...input,
    expectRefusal: { ...input.expectRefusal, code: 'ValidationFailed' },
  }, opts)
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
  return onScreen(page, 'P-2', 'readRuns', opts, async () => {
    const table = page.locator('table').first()
    // DataTable's empty-state message is a tbody row, but is not a payroll run.
    if (await table.getByTestId('p2-row').count() === 0) return []
    const rows = await readTable(table)
    const visibleRows = table.getByTestId('p2-row')
    return Promise.all(rows.map(async (row, index) => {
      const visible = visibleRows.nth(index)
      const runId = await visible.getAttribute('data-row-key')
      const staleBadge = visible.getByTestId('p2-allowance-stale-row')
      const stale = await staleBadge.count() > 0
        || /تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/.test(await visible.innerText())
      const outdatedFrozen = await visible.getByTestId('p2-outdated-frozen-row').count() > 0
        || /تغيّرت المدخلات بعد التجميد/.test(await visible.innerText())
      if (!stale && !outdatedFrozen) return { ...row, runId }
      return {
        ...row,
        runId,
        ...(row['status'] ? { status: row['status'].replace(/\s*تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/, '').trim() } : {}),
        ...(stale ? { allowance_stale: true } : {}),
        ...(outdatedFrozen ? { input_outdated_after_freeze: true } : {}),
      }
    }))
  })
}

/** Read the selected frozen run's immutable stale marker, recorded causes, and recovery copy. */
export async function readOutdatedFrozenState(
  page: ActionPage,
  input: PayrollScope & { runId: string },
  opts: ActionOptions = {},
) {
  return withEvidence(page, opts, {
    name: 'readOutdatedFrozenState',
    screen: 'P-2',
    expected: 'the frozen run is marked outdated, its source changes are visible, and the new-sequence remedy is clear',
  }, async () => {
    await selectPeriod(page, input, { ...opts, evidence: 'none' })
    const row = await businessRow(page, 'p2-row', input.runId)
    await row.click()
    const marker = row.getByTestId('p2-outdated-frozen-row')
    const markerVisible = await marker.count() > 0
      || /تغيّرت المدخلات بعد التجميد/.test(await row.innerText())
    const calloutById = page.getByTestId('p2-outdated-frozen')
    const legacyHeading = page.getByText(/نسخة الدفع المجمّدة أصبحت قديمة/).first()
    const callout = await calloutById.count() ? calloutById : legacyHeading.locator('xpath=..')
    await callout.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 }).catch(() => undefined)
    const recoveryCopy = page.getByText(/تغيّرت بيانات الرواتب بعد تجميد هذه النسخة/).first()
    await recoveryCopy.waitFor({ state: 'visible', timeout: Math.max(opts.config?.timeoutMs ?? 15_000, 30_000) }).catch(() => undefined)
    const calloutVisible = await callout.isVisible().catch(() => false)
    const eventsById = page.getByTestId('p2-input-change-event')
    const events = await eventsById.count()
      ? await eventsById.evaluateAll((items) => items.map((item) => (item.textContent ?? '').replace(/\s+/g, ' ').trim()))
      : await page.getByText(/^(?:تصحيح إجازة معتمدة|بدل في العقد|تغيير بدل) ·/).evaluateAll((items) => items.map((item) => (item.textContent ?? '').replace(/\s+/g, ' ').trim()))
    const remedy = calloutVisible
      ? `${(await callout.innerText()).replace(/\s+/g, ' ').trim()} ${(await recoveryCopy.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()}`.trim()
      : ''
    return {
      runId: input.runId,
      outdatedFrozen: markerVisible && calloutVisible,
      markerVisible,
      calloutVisible,
      remedy,
      events,
      hasNewPaymentSequenceRemedy: /نسخة دفع جديدة/.test(remedy) && /جمّدها/.test(remedy),
    }
  })
}

/** Select one payment run and read its stale allowance state and visible recovery copy. */
export async function readAllowanceStaleState(
  page: ActionPage,
  input: PayrollScope & { runId: string; sequence: number; expectStale?: boolean },
  opts: ActionOptions = {},
) {
  return withEvidence(page, opts, {
    name: 'readAllowanceStaleState',
    screen: 'P-2',
    expected: 'the selected run retains its lifecycle status and shows the Arabic allowance-stale recovery message',
  }, async () => {
    await selectPeriod(page, input, { ...opts, evidence: 'none' })
    const row = await businessRow(page, 'p2-row', input.runId)
    await row.click()
    const staleCallout = page.getByTestId('p2-allowance-stale')
    if (input.expectStale !== false) {
      await staleCallout.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    }
    const calloutVisible = await staleCallout.isVisible().catch(() => false)
    if (input.expectStale !== false && !calloutVisible) {
      throw new HarnessError('AUTOMATION', 'P-2 did not show the allowance-stale recovery callout for the selected run.')
    }
    const callout = calloutVisible ? (await staleCallout.innerText()).replace(/\s+/g, ' ').trim() : null
    const runTable = row.locator('xpath=ancestor::table[1]')
    const visibleRows = runTable.getByTestId('p2-row')
    const runs = await Promise.all(Array.from({ length: await visibleRows.count() }, async (_, index) => {
      const visible = visibleRows.nth(index)
      const sequence = (await visible.locator('[data-col-key="sequence"]').innerText()).trim()
      const status = (await visible.locator('[data-col-key="status"]').innerText())
        .replace(/\s*تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/, '')
        .trim()
      return {
        id: await visible.getAttribute('data-row-key') ?? '',
        sequence,
        version: (await visible.locator('[data-col-key="version"]').innerText()).trim(),
        status,
        allowance_stale: await visible.getByTestId('p2-allowance-stale-row').count() > 0
          || /تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/.test(await visible.innerText()),
      }
    }))
    const selectedSequence = (await row.locator('[data-col-key="sequence"]').innerText()).trim()
    const selectedStatus = (await row.locator('[data-col-key="status"]').innerText())
      .replace(/\s*تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/, '')
      .trim()
    const selectedVersion = (await row.locator('[data-col-key="version"]').innerText()).trim()
    const selectedStale = await row.getByTestId('p2-allowance-stale-row').count() > 0
      || /تغيّرت البدلات\s*[—-]\s*أعد احتساب الرواتب/.test(await row.innerText())
    return { month: input.month, sequence: selectedSequence, version: selectedVersion, status: selectedStatus, allowance_stale: selectedStale, callout, runs }
  })
}

/** Start the next payment-run sequence from P-2's allowance-stale recovery control. */
export async function recomputeAllowance(
  page: ActionPage,
  input: PayrollScope & { runId: string; sequence: number },
  opts: ActionOptions = {},
) {
  return withEvidence(page, opts, {
    name: 'recomputeAllowance',
    screen: 'P-2',
    expected: 'P-2 creates a fresh payment-run sequence from the selected stale run',
  }, async () => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.runId) || !Number.isSafeInteger(input.sequence) || input.sequence < 1) {
      throw new HarnessError('CONFIGURATION', 'P-2 allowance recompute needs a returned run id and positive sequence.')
    }
    await selectPeriod(page, input, { ...opts, evidence: 'none' })
    const row = await businessRow(page, 'p2-row', input.runId)
    const visibleSequence = (await row.locator('[data-col-key="sequence"]').innerText()).trim()
    if (visibleSequence !== String(input.sequence)) {
      throw new HarnessError('AUTOMATION', `P-2 run ${input.runId} shows sequence ${visibleSequence}; expected ${input.sequence}.`)
    }
    await row.click()
    const staleCallout = page.getByTestId('p2-allowance-stale')
    await staleCallout.waitFor({ state: 'visible' })
    const callout = (await staleCallout.innerText()).replace(/\s+/g, ' ').trim()
    if (!callout.includes('تغيّرت بيانات البدلات')) {
      throw new HarnessError('AUTOMATION', 'P-2 allowance-stale recovery callout omitted its Arabic stale message.')
    }
    const recompute = page.getByTestId('p2-recompute-allowance')
      .or(page.getByRole('button', { name: 'أعد احتساب الرواتب', exact: true })).first()
    const response = await clickAndWaitForApi<Record<string, unknown>>(recompute, {
      page,
      method: 'POST',
      urlPattern: '/api/payroll/runs',
      timeoutMs: 120_000,
    })
    const id = String(response.json.run_id ?? response.json.id ?? '')
    if (!id) throw new HarnessError('AUTOMATION', 'P-2 allowance recompute response omitted its run id.')
    await page.waitForFunction(() => /مكتمل|محجوب|فشل|مجمَّد/.test(document.querySelector('[data-testid="p2-run-status"]')?.textContent ?? ''), undefined, { timeout: 300_000 })
    const sequence = await runSequenceFromResponseOrVisibleRow(page, id, response.json, opts.config?.timeoutMs ?? 30_000)
    return {
      priorRunId: input.runId,
      priorSequence: input.sequence,
      id,
      sequence,
      status: (await page.getByTestId('p2-run-status').innerText()).trim(),
      response: response.json,
    }
  })
}

/** Open one existing payroll run by its visible period/kind/sequence and read the rendered payslip summary. */
export async function readExistingRunSummary(
  page: ActionPage,
  input: PayrollScope & { versionKind: 'audit' | 'post_audit' | 'payment'; sequence: number; returnedRunId?: string },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'P-2', 'readExistingRunSummary', opts, async () => {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(input.month) || !input.scope.trim() || !Number.isSafeInteger(input.sequence) || input.sequence < 1) {
      throw new HarnessError('CONFIGURATION', 'P-2 summary read needs a month, department scope, version kind, and positive run sequence.')
    }
    if (input.returnedRunId && !/^[A-Za-z0-9_-]{8,64}$/.test(input.returnedRunId)) {
      throw new HarnessError('CONFIGURATION', 'P-2 summary returned run id has an invalid shape.')
    }
    const selected = await selectPeriod(page, input, { ...opts, evidence: 'none' })
    const [selectedDepartmentId, selectedMonth, ...extra] = selected.value.split('|')
    if (!selectedDepartmentId || !/^[A-Za-z0-9_-]{8,64}$/.test(selectedDepartmentId)
      || selectedMonth !== input.month || extra.length) {
      throw new HarnessError('AUTOMATION', 'P-2 did not resolve the selected department/month to a valid period key.')
    }
    if (input.scope !== selectedDepartmentId) {
      const selectedLabel = (await page.getByTestId('p2-period').locator('option:checked').innerText()).trim()
      const suffix = ` · ${input.month}`
      const visibleDepartment = selectedLabel.endsWith(suffix) ? selectedLabel.slice(0, -suffix.length).trim() : ''
      if (visibleDepartment !== input.scope) {
        throw new HarnessError('AUTOMATION', 'P-2 selected a different department than the requested business scope.')
      }
    }

    const versionLabel: Record<typeof input.versionKind, string> = {
      audit: 'تدقيق',
      post_audit: 'ما بعد التدقيق',
      payment: 'الصرف',
    }
    const tables = page.locator('table')
    let runTable: Locator | null = null
    for (let index = 0; index < await tables.count(); index += 1) {
      const candidate = tables.nth(index)
      if (await candidate.locator('tbody td[data-col-key="version"]').count()) {
        runTable = candidate
        break
      }
    }
    if (!runTable) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-2 did not render a payroll-run table after period selection.')
    const visibleRows = runTable.locator('tbody tr[data-testid="p2-row"]')
    await visibleRows.first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const matches: Locator[] = []
    for (let index = 0; index < await visibleRows.count(); index += 1) {
      const row = visibleRows.nth(index)
      const sequence = (await row.locator('td[data-col-key="sequence"]').innerText()).trim()
      const version = (await row.locator('td[data-col-key="version"]').innerText()).trim()
      if (sequence === String(input.sequence) && version === versionLabel[input.versionKind]) {
        const rowRunId = await row.getAttribute('data-row-key')
        if (!input.returnedRunId || rowRunId === input.returnedRunId) matches.push(row)
      }
    }
    if (matches.length !== 1) {
      const reason = matches.length
        ? 'Several runs share the visible kind and sequence; supply the run id returned by the product.'
        : input.returnedRunId
          ? 'The supplied run id did not match the requested exact kind and sequence in P-2.'
          : 'No run matched the requested exact kind and sequence.'
      throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `P-2 ${reason}`)
    }
    const selectedRunId = await matches[0]!.getAttribute('data-row-key')
    if (!selectedRunId || !/^[A-Za-z0-9_-]{8,64}$/.test(selectedRunId)) {
      throw new HarnessError('AUTOMATION', 'P-2 selected run row did not expose its business record key.')
    }
    const payslipsResponsePromise = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false
      try { return new URL(response.url()).pathname === `/api/payroll/runs/${selectedRunId}/payslips` } catch { return false }
    }, { timeout: opts.config?.timeoutMs ?? 30_000 })
    await matches[0]!.click()
    const payslipsResponse = await payslipsResponsePromise
    if (!payslipsResponse.ok()) {
      throw new ProductError('API_NON_2XX', `P-2 payslip list returned HTTP ${payslipsResponse.status()}.`, { status: payslipsResponse.status() })
    }
    const apiPayload = await payslipsResponse.json() as {
      rows?: Array<Record<string, unknown>>
      total_row_count?: number
      totals?: Record<string, unknown>
    }
    const apiRows = (apiPayload.rows ?? []).map((row) => {
      const personName = typeof row.person_name_ar === 'string' ? row.person_name_ar : ''
      return {
        alias: personName.match(/\bE\d{2}\b/)?.[0] ?? null,
        gross: typeof row.gross === 'string' ? row.gross : null,
        deductions: typeof row.deductions === 'string' ? row.deductions : null,
        net: typeof row.net === 'string' ? row.net : null,
        status: typeof row.status === 'string' ? row.status : null,
      }
    })
    const apiTotals = apiPayload.totals ?? {}
    const status = page.getByTestId('p2-run-status')
    await status.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.waitForFunction(() => [...document.querySelectorAll('table')].some((table) =>
      table.querySelector('tbody td[data-col-key="gross"]')
      && table.querySelector('tbody td[data-col-key="deductions"]')
      && table.querySelector('tbody td[data-col-key="net"]')),
    undefined, { timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.waitForLoadState('networkidle', { timeout: opts.config?.timeoutMs ?? 30_000 }).catch(() => undefined)

    let slipsTable: Locator | null = null
    for (let index = 0; index < await tables.count(); index += 1) {
      const candidate = tables.nth(index)
      if (await candidate.locator('tbody td[data-col-key="gross"]').count()
        && await candidate.locator('tbody td[data-col-key="deductions"]').count()
        && await candidate.locator('tbody td[data-col-key="net"]').count()) {
        slipsTable = candidate
        break
      }
    }
    if (!slipsTable) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-2 did not render the selected run’s gross, deductions, and net columns.')

    const slipRows = slipsTable.locator('tbody tr[data-testid="p2-row"]')
    const rows: Array<{ alias: string | null; gross: string; deductions: string; net: string; status: string }> = []
    for (let index = 0; index < await slipRows.count(); index += 1) {
      const row = slipRows.nth(index)
      const person = await row.locator('td[data-col-key="person"]').innerText().catch(() => '')
      const alias = person.match(/\bE\d{2}\b/)?.[0] ?? null
      rows.push({
        alias,
        gross: (await row.locator('td[data-col-key="gross"]').innerText()).trim(),
        deductions: (await row.locator('td[data-col-key="deductions"]').innerText()).trim(),
        net: (await row.locator('td[data-col-key="net"]').innerText()).trim(),
        status: (await row.locator('td[data-col-key="status"]').innerText()).trim(),
      })
    }
    const footerCells = await slipsTable.locator('tfoot tr').last().locator('td').evaluateAll((cells) => cells.map((cell) => (cell.textContent ?? '').trim()))
    // The run history can fill the viewport. Keep the actual money rows visible
    // for the action's after-screenshot rather than capturing only the run list.
    if (rows.length) await slipRows.first().scrollIntoViewIfNeeded()
    return {
      month: input.month,
      departmentId: selectedDepartmentId,
      selectedRunId,
      versionKind: input.versionKind,
      sequence: input.sequence,
      payslipApi: {
        status: payslipsResponse.status(),
        totalRowCount: apiPayload.total_row_count ?? null,
        rows: apiRows,
        totals: {
          gross: typeof apiTotals.gross === 'string' ? apiTotals.gross : null,
          deductions: typeof apiTotals.deductions === 'string' ? apiTotals.deductions : null,
          net: typeof apiTotals.net === 'string' ? apiTotals.net : null,
        },
      },
      statusText: (await status.innerText()).trim(),
      visibleRows: rows.length,
      rows,
      visibleTotals: { gross: footerCells[2] ?? '', deductions: footerCells[3] ?? '', net: footerCells[4] ?? '' },
      undefinedDisplayFields: rows.filter((row) => [row.gross, row.deductions, row.net].some((value) => /undefined/i.test(value)))
        .map((row) => ({ alias: row.alias, gross: row.gross, deductions: row.deductions, net: row.net })),
    }
  })
}

export async function readBlockers(page: ActionPage, _input: object = {}, opts: ActionOptions = {}): Promise<Array<Record<string, string>>> {
  // A run may have no blockers and therefore no blocker table.
  if (!page.url().includes('/payroll/run')) return onScreen(page, 'P-2', 'readBlockers', opts, async () => readBlockers(page))
  const card = page.getByText('قائمة الحجب — لماذا لا يُحسب النظام قيمة بدلاً منها').locator('xpath=ancestor::*[.//table][1]')
  if (!await card.count()) return []
  return readTable(card.locator('table').first())
}

/** Read the owner-defined P-2 person hold guidance and its T-7 queue link. */
export async function readSickLeaveAttendanceConflict(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return withEvidence(page, opts, { name: 'readSickLeaveAttendanceConflict', screen: 'P-2', expected: 'the conflicted person hold lists dates and zero-pay outcome, retains R8 hours-reduction guidance, points to the second-user approved-leave correction workflow, links to monthly attendance and T-7' }, async () => {
    const message = page.getByTestId('p2-sick-leave-attendance-conflict')
    await message.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    const text = (await message.innerText()).replace(/\s+/g, ' ').trim()
    const row = message.locator('xpath=ancestor::tr[1]')
    const details = row.getByTestId('p2-sick-leave-attendance-conflict-details')
    await details.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    const detailsText = (await details.innerText()).replace(/\s+/g, ' ').trim()
    const queueLink = row.getByTestId('p2-queue-item')
    const queueHrefs = (await queueLink.evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
      .filter((href): href is string => typeof href === 'string' && href.length > 0)
    return {
      text,
      detailsText,
      conflictDates: [...detailsText.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((match) => match[0]),
      zeroPay: detailsText.includes('المبلغ الموقوف لهذا الشخص صفر')
        && detailsText.includes('لا يُحتسب الأساسي ولا أجر الإجازة'),
      queueHref: queueHrefs[0] ?? null,
      queueHrefs,
      r8HoursReductionGuidance: text.includes('خفّض ساعات الأجر') && text.includes('تسجيل السبب'),
      leaveCorrectionGuidance: text.includes('تصحيح إجازة معتمدة') && text.includes('موافقة مستخدم ثانٍ'),
      actionable: text.includes('شبكة الدوام الشهرية')
        && text.includes('خفّض ساعات الأجر')
        && text.includes('تصحيح إجازة معتمدة')
        && text.includes('موافقة مستخدم ثانٍ'),
      monthlyGridHref: await message.getByTestId('p2-sick-leave-attendance-conflict-t1').count()
        ? await message.getByTestId('p2-sick-leave-attendance-conflict-t1').getAttribute('href')
        : null,
    }
  })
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
