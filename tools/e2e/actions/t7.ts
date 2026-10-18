import { clickAndWaitForApi, gotoScreen, HarnessError, loadConfig, ProductError, step } from '../index.js'
import type { ActionOptions, ActionPage } from './types.js'

export interface QueueItem { id: string; kind: string; person_name_ar?: string; subject?: string; status?: string; evidence?: Record<string, unknown>; candidates?: unknown[]; [key: string]: unknown }

async function evidence<T>(page: ActionPage, opts: ActionOptions, label: string, run: () => Promise<T>): Promise<T> {
  if (!opts.evidence || opts.evidence === 'none') return run()
  if (!opts.evidenceKey) throw new HarnessError('CONFIGURATION', 'evidenceKey is required')
  if (opts.evidence === 'full') return step(page, { name: label, actor: 'current', screen: 'T-7', action: label, expected: 'UI action outcome recorded' }, run, opts.config ?? loadConfig(), { evidence: 'full', evidenceKey: opts.evidenceKey })
  const result = await run()
  await page.screenshot({ path: `${(opts.config ?? loadConfig()).runDir}/screenshots/${opts.evidenceKey}.png`, fullPage: true })
  return result
}

function apiResponse(page: ActionPage, suffix: string, predicate: (url: URL) => boolean = () => true) {
  return page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(suffix) && predicate(new URL(r.url())), { timeout: 30000 })
}

async function resolveSiteOption(page: ActionPage, input: { siteId?: string; siteName?: string }, opts: ActionOptions): Promise<string> {
  const select = page.getByTestId('t7-site-filter')
  await select.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
  const findMatches = () => select.locator('option').evaluateAll((nodes, target) => {
    const options = nodes.map(node => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }))
    if (target.siteId) return options.filter(option => option.value === target.siteId)
    return target.siteName ? options.filter(option => option.text.includes(target.siteName!)) : []
  }, { siteId: input.siteId, siteName: input.siteName })
  let matches = await findMatches()
  if (!matches.length) {
    try {
      await page.waitForFunction(({ siteId, siteName }) => [...document.querySelectorAll('[data-testid="t7-site-filter"] option')]
        .some(option => siteId ? (option as HTMLOptionElement).value === siteId : !!siteName && option.textContent?.includes(siteName)),
      { siteId: input.siteId, siteName: input.siteName }, { timeout: opts.config?.timeoutMs ?? 15_000 })
    } catch (cause) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 site ${input.siteName ?? input.siteId} absent`, { cause })
    }
    matches = await findMatches()
  }
  if (matches.length !== 1) {
    throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `T-7 site ${input.siteName ?? input.siteId} matched ${matches.length} options.`)
  }
  return matches[0]!.value
}

type QueueListResponse = { rows?: QueueItem[]; kinds?: unknown[]; total_row_count?: number }
type QueueOverviewResponse = {
  rows?: QueueItem[]
  kinds?: Array<{ kind: string; open_count?: number; overdue_count?: number; detector_shipped?: boolean; [key: string]: unknown }>
  total_row_count?: number
  totals?: { open?: number; overdue?: number; deferred?: number; escalated?: number; blocks_close?: number; unassigned?: number }
}
const itemResponses = new WeakMap<ActionPage, Map<string, QueueItem>>()

function rememberItemResponse(page: ActionPage, id: string, response: QueueItem): void {
  let cache = itemResponses.get(page)
  if (!cache) { cache = new Map(); itemResponses.set(page, cache) }
  cache.set(id, response)
}

function hasLegacySelectedClass(className: string): boolean {
  return className.split(/\s+/).includes('bg-blue-50')
}

async function collectQueuePages(
  page: ActionPage,
  response: Awaited<ReturnType<typeof apiResponse>>,
  first: QueueListResponse,
  site: string | null,
): Promise<{ rows: QueueItem[]; kinds: unknown[]; site: string | null }> {
  const rows = [...(first.rows ?? [])]
  const kinds = first.kinds ?? []
  const total = Number(first.total_row_count ?? rows.length)
  let currentPage = Number(new URL(response.url()).searchParams.get('page') ?? '1')
  while (rows.length < total) {
    const next = page.getByTestId('t7-pager-next')
    if (!await next.count() || await next.isDisabled()) {
      throw new HarnessError('TIMEOUT', `T-7 pager stopped at ${rows.length} of ${total} ${rows.length === 1 ? 'item' : 'items'}.`)
    }
    const nextPage = currentPage + 1
    const nextResponse = apiResponse(page, '/review-queue', url => Number(url.searchParams.get('page') ?? '1') === nextPage)
    await next.click()
    const result = await nextResponse
    if (result.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 list HTTP ${result.status()}`)
    const data = await result.json() as QueueListResponse
    rows.push(...(data.rows ?? []))
    currentPage = nextPage
  }
  return { rows, kinds, site }
}

/** Read the T-7 no-kind overview. The response includes the all-kind rail and the
 * current unfiltered item page/totals. The screen auto-selects the first rail entry
 * after the initial no-kind response; that automatic selection is not an explicit
 * kind selection and must not be reported as selectedList. */
export async function readQueueOverview(
  page: ActionPage,
  input: { siteId?: string; siteName?: string } = {},
  opts: ActionOptions = {},
): Promise<{
  kinds: NonNullable<QueueOverviewResponse['kinds']>
  uiKinds: Array<{ kind: string; label: string }>
  rows: QueueItem[]
  total_row_count: number
  totals: NonNullable<QueueOverviewResponse['totals']>
  requestKind: string | null
  selectedKind: string | null
  listScope: 'overview-only' | 'selected-kind'
  selectedList: { kind: string; rows: QueueItem[]; totalRowCount: number } | null
  site: string | null
}> {
  return evidence(page, opts, 'T-7 queue overview', async () => {
    const unfilteredResponse = apiResponse(page, '/review-queue', url => !url.searchParams.has('kind') && !url.searchParams.has('site'))
    await gotoScreen(page, 'T-7', {}, { config: opts.config })
    const first = await unfilteredResponse
    if (first.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 overview HTTP ${first.status()}`)
    const initial = await first.json() as QueueOverviewResponse
    await page.getByTestId('t7-site-filter').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await page.getByTestId('t7-kind').first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })

    let site: string | null = null
    let response = first
    let result = initial
    if (input.siteId || input.siteName) {
      const option = await resolveSiteOption(page, input, opts)
      site = option
      const filteredResponse = apiResponse(page, '/review-queue', url => url.searchParams.get('site') === option)
      const select = page.getByTestId('t7-site-filter')
      await select.selectOption(option)
      response = await filteredResponse
      if (response.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 site overview HTTP ${response.status()}`)
      result = await response.json() as QueueOverviewResponse
    }

    const kinds = result.kinds ?? initial.kinds ?? []
    const uiKinds = await page.getByTestId('t7-kind').evaluateAll(nodes => nodes.map(node => ({
      kind: (node as HTMLElement).dataset.rowKey ?? '',
      label: (node as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    })))
    // Preserve the exact response page. The T-7 screen auto-selects the first rail
    // entry after the initial answer, so a site refresh can carry that implicit kind
    // in its URL; expose it as requestKind without calling it an explicit selection.
    const selectedKind = null
    const rows = result.rows ?? []
    const totalRowCount = result.total_row_count ?? rows.length
    const requestKind = new URL(response.url()).searchParams.get('kind')
    return {
      kinds,
      uiKinds,
      rows,
      total_row_count: totalRowCount,
      totals: result.totals ?? {},
      requestKind,
      selectedKind,
      listScope: selectedKind ? 'selected-kind' : 'overview-only',
      selectedList: selectedKind ? { kind: selectedKind, rows, totalRowCount } : null,
      site,
    }
  })
}

export async function listQueueByKind(page: ActionPage, input: { kind: string; siteId?: string; siteName?: string }, opts: ActionOptions = {}): Promise<{ rows: QueueItem[]; kinds: unknown[]; site: string | null }> {
  return evidence(page, opts, `T-7 list ${input.kind}`, async () => {
    await gotoScreen(page, 'T-7', {}, { config: opts.config })
    await page.getByTestId('t7-kind').first().waitFor({ state: 'visible', timeout: 30_000 })
    await page.waitForFunction(kind => [...document.querySelectorAll('[data-testid="t7-kind"]')]
      .some(element => element.getAttribute('data-row-key') === kind), input.kind, { timeout: 30_000 })
    let site: string | null = null
    if (input.siteId || input.siteName) {
      const select = page.getByTestId('t7-site-filter')
      await select.waitFor({ state: 'visible' })
      const siteOption = await resolveSiteOption(page, input, opts)
      site = siteOption
      const p = apiResponse(page, '/review-queue', u => u.searchParams.get('site') === siteOption)
      await select.selectOption(siteOption)
      await p
    }
    const rail = page.getByTestId('t7-kind').and(page.locator(`[data-row-key="${input.kind}"]`))
    const fallback = page.locator(`aside button[data-row-key="${input.kind}"]`)
    await rail.or(fallback).first().waitFor({ state: 'visible', timeout: 15_000 })
    const button = await rail.count() ? rail.first() : fallback.first()
    if (!await button.count()) {
      const all = page.getByTestId('t7-kind')
      const candidate = all.filter({ hasText: input.kind })
      if (!await candidate.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 kind ${input.kind} absent`)
      const p = apiResponse(page, '/review-queue', u => u.searchParams.get('kind') === input.kind)
      await candidate.first().click(); const r = await p
      if (r.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 list HTTP ${r.status()}`)
      const data = await r.json() as QueueListResponse
      return collectQueuePages(page, r, data, site)
    }
    if ((await button.getAttribute('class') ?? '').includes('bg-blue-600')) {
      const kinds = page.getByTestId('t7-kind')
      const count = await kinds.count()
      let alternate = null
      for (let i = 0; i < count; i++) {
        const candidate = kinds.nth(i)
        if (await candidate.getAttribute('data-row-key') !== input.kind && !await candidate.isDisabled()) { alternate = candidate; break }
      }
      if (alternate) {
        const other = await alternate.getAttribute('data-row-key')
        const previous = apiResponse(page, '/review-queue', u => u.searchParams.get('kind') === other)
        await alternate.click(); await previous
      }
    }
    const p = apiResponse(page, '/review-queue', u => u.searchParams.get('kind') === input.kind)
    await button.click(); const r = await p
    if (r.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 list HTTP ${r.status()}`)
    const data = await r.json() as QueueListResponse
    return collectQueuePages(page, r, data, site)
  })
}

/** Reads T-7's site filter labels without selecting a site or changing queue state. */
export async function inspectSiteFilterOptions(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return evidence(page, opts, 'T-7 inspect site filter options', async () => {
    await gotoScreen(page, 'T-7', {}, { config: opts.config })
    const select = page.getByTestId('t7-site-filter')
    await select.waitFor({ state: 'visible', timeout: 30_000 })
    return await select.locator('option').evaluateAll(nodes => nodes.map(node => ({
      value: (node as HTMLOptionElement).value,
      text: (node.textContent ?? '').trim(),
    })).filter(option => option.value !== ''))
  })
}

export async function openItem(page: ActionPage, input: { id: string }, opts: ActionOptions = {}): Promise<QueueItem> {
  return evidence(page, opts, 'T-7 queue item detail', async () => {
    // Match the keyed queue row itself. A descendant-only `has` filter misses
    // rows whose key is on the row element, while a global key fallback can
    // select stale or hidden content left by a different queue filter.
    const target = page.getByTestId('t7-row').and(page.locator(`[data-row-key="${input.id}"]`))
    if (!await target.count() || !await target.isVisible().catch(() => false)) {
      return openDeepLinkedItemOnPage(page, input.id, opts)
    }
    const selectedAttribute = await target.getAttribute('aria-selected')
    const selected = selectedAttribute === 'true' || (selectedAttribute === null && hasLegacySelectedClass(await target.getAttribute('class') ?? ''))
    const panel = page.locator(`[data-testid="t7-detail"][data-item-id="${input.id}"]`)
    const alreadyOpen = await panel.count() > 0
    if (selected && alreadyOpen && !itemResponses.get(page)?.has(input.id)) {
      return openDeepLinkedItemOnPage(page, input.id, opts)
    }
    const responsePromise = selected && alreadyOpen
      ? null
      : apiResponse(page, `/review-queue/${encodeURIComponent(input.id)}`)
    // The row click or selection wait can fail before this request is awaited.
    // Observe rejection immediately so context cleanup cannot mask that failure
    // with an unhandled page-closed rejection from the pending response waiter.
    if (responsePromise) void responsePromise.catch(() => undefined)
    if (!selected) {
      try {
        await target.click()
      } catch (cause) {
        const kind = cause instanceof Error && cause.name === 'TimeoutError' ? 'TIMEOUT' : 'AUTOMATION'
        throw new HarnessError(kind, 'T-7 queue row click failed.', { cause })
      }
    }
    let result = itemResponses.get(page)?.get(input.id)
    if (responsePromise) {
      const response = await responsePromise
      if (response.status() !== 200) {
        let payload: unknown = null
        try { payload = await response.json() } catch { /* status carries a non-JSON response */ }
        throw new ProductError('API_NON_2XX', `T-7 detail HTTP ${response.status()}`, { status: response.status(), payload })
      }
      result = await response.json() as QueueItem
      rememberItemResponse(page, input.id, result)
    }
    if (!result) throw new HarnessError('TIMEOUT', `T-7 detail response for ${input.id} was not captured from the page.`)
    const detailPanel = page.locator(`[data-testid="t7-detail"][data-item-id="${input.id}"]`)
    try {
      await detailPanel.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    } catch (cause) {
      throw new HarnessError('TIMEOUT', `T-7 detail panel for ${input.id} did not render.`, { cause })
    }
    if (result.id !== input.id) throw new HarnessError('AUTOMATION', 'T-7 detail response did not match the requested queue item.')
    const renderedText = await detailPanel.innerText()
    return { ...result, renderedText }
  })
}

async function openDeepLinkedItemOnPage(page: ActionPage, id: string, opts: ActionOptions): Promise<QueueItem> {
  const responsePromise = apiResponse(page, `/review-queue/${encodeURIComponent(id)}`)
  // Navigation/read failures must remain the primary error if the context closes
  // before the page-owned detail response can arrive.
  void responsePromise.catch(() => undefined)
  await gotoScreen(page, 'T-7', { item: id }, { config: opts.config })
  const panel = page.locator(`[data-testid="t7-detail"][data-item-id="${id}"]`)
  try {
    await panel.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await Promise.any([
      page.getByTestId('t7-resolve').first().waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
      page.getByTestId('t7-assigned-contract-confirm').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
      page.getByTestId('t7-midnight-ph-decide').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
      page.getByTestId('t7-sick-leave-attendance-conflict').waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 }),
    ])
  } catch (cause) {
    throw new HarnessError('TIMEOUT', `T-7 deep-linked item ${id} detail and decision controls did not load.`, { cause })
  }
  const response = await responsePromise
  if (response.status() !== 200) {
    let payload: unknown = null
    try { payload = await response.json() } catch { /* status carries a non-JSON response */ }
    throw new ProductError('API_NON_2XX', `T-7 detail HTTP ${response.status()}`, { status: response.status(), payload })
  }
  const result = await response.json() as QueueItem
  if (result.id !== id) throw new HarnessError('AUTOMATION', 'T-7 detail response did not match the requested queue item.')
  rememberItemResponse(page, id, result)
  return { ...result, renderedText: await panel.innerText() }
}

/** Open a T-7 item directly through its supported `?item=` deep link. */
export async function openDeepLinkedItem(page: ActionPage, input: { id: string }, opts: ActionOptions = {}): Promise<QueueItem> {
  return evidence(page, opts, 'T-7 deep-linked queue item', () => openDeepLinkedItemOnPage(page, input.id, opts))
}

/** Read the resolution controls currently rendered for the selected queue item. */
export async function readResolutionControls(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}): Promise<string[]> {
  return evidence(page, opts, 'T-7 resolution controls', async () =>
    (await page.getByTestId('t7-resolve').allTextContents()).map((label) => label.replace(/\s+/g, ' ').trim()),
  )
}

/** Read both R8 and approved-leave correction guidance; T-7 has no manual settlement controls. */
export async function readSickLeaveAttendanceConflict(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  return evidence(page, opts, 'T-7 R8 and approved-leave correction guidance', async () => {
    const guidance = page.getByTestId('t7-sick-leave-attendance-conflict')
    await guidance.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    const text = (await guidance.innerText()).replace(/\s+/g, ' ').trim()
    const t1 = page.getByTestId('t7-sick-leave-attendance-conflict-t1')
    const link = await t1.count() ? await t1.getAttribute('href') : null
    return {
      text,
      t1Link: link,
      r8HoursReductionGuidance: text.includes('خفّض ساعات الأجر') && text.includes('تسجيل السبب'),
      leaveCorrectionGuidance: text.includes('تصحيح إجازة معتمدة') && text.includes('موافقة مستخدم ثانٍ'),
      resolveControlCount: await page.getByTestId('t7-resolve').count(),
      deferControlCount: await page.getByTestId('t7-defer').count(),
      escalationControlCount: await page.getByTestId('t7-escalate').count(),
    }
  })
}

/** Assigns one explicitly selected active contract to an attribution-ambiguous person-day. */
export async function assignAttributionCandidate(
  page: ActionPage,
  input: { itemId: string; contractLabel: string },
  opts: ActionOptions = {},
): Promise<{ status: number; itemId: string; contractId: string; contractLabel: string; json: unknown }> {
  return evidence(page, opts, 'T-7 assign attribution candidate', async () => {
    const detail = await openDeepLinkedItemOnPage(page, input.itemId, opts)
    if (detail.id !== input.itemId || detail.kind !== 'attribution_ambiguous') {
      throw new HarnessError('CONFIGURATION', `T-7 item ${input.itemId} is not an attribution_ambiguous item.`)
    }
    const candidates = Array.isArray(detail.contract_candidates)
      ? detail.contract_candidates as Array<{ employment_contract_id?: string; label_ar?: string }>
      : []
    const matches = candidates.filter((candidate) => candidate.label_ar === input.contractLabel && candidate.employment_contract_id)
    if (matches.length !== 1) {
      throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
        `T-7 contract label ${input.contractLabel} matched ${matches.length} active candidates for ${input.itemId}.`)
    }
    const selected = matches[0]!
    const contractId = selected.employment_contract_id!
    const candidateIndex = candidates.findIndex((candidate) => candidate.employment_contract_id === contractId)
    const picker = page.getByTestId('t7-contract-candidate')
    await picker.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    await picker.selectOption(String(candidateIndex))
    if (await picker.inputValue() !== String(candidateIndex)) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-7 did not select the candidate ${input.contractLabel}.`)
    }
    const result = await clickAndWaitForApi(page.getByTestId('t7-assigned-contract-confirm'), {
      page, method: 'POST', urlPattern: /\/review-queue\/[^/]+\/resolve$/,
    })
    return { status: result.status, itemId: input.itemId, contractId, contractLabel: input.contractLabel, json: result.json }
  })
}

export async function decideMidnightPh(page: ActionPage, input: { source: 'overtime_first' | 'basic_first'; reasonCode: string }, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return evidence(page, opts, `T-7 midnight choice ${input.source}`, async () => {
    const choice = page.getByTestId(`t7-midnight-ph-candidate-${input.source}`)
    await choice.click()
    const reason = page.getByTestId('t7-midnight-ph-reason')
    const value = await reason.locator('option').evaluateAll((nodes, code) => nodes.find(n => n.textContent?.includes(code as string))?.getAttribute('value') ?? null, input.reasonCode)
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `Reason ${input.reasonCode} absent`)
    await reason.selectOption(value)
    const result = await clickAndWaitForApi(page.getByTestId('t7-midnight-ph-decide'), { page, method: 'POST', urlPattern: /\/classification\/midnight-ph\/[^/]+\/decide$/ })
    return { status: result.status, json: result.json }
  })
}

export async function resolveItem(page: ActionPage, input: { resolution: string; reference?: string; reason?: string }, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return evidence(page, opts, `T-7 resolve ${input.resolution}`, async () => {
    const label: Record<string, string> = { discarded: 'استبعاد', acknowledged: 'إقرار', corrected: 'تصحيح', authorisation_attached: 'إرفاق تفويض', accepted_unauthorised: 'قبول غير مفوَّض', candidate_chosen: 'اختيار الاحتساب', paired: 'اقتران' }
    const controls = page.getByTestId('t7-resolve')
    const named = controls.filter({ hasText: label[input.resolution] ?? input.resolution })
    const namedCount = await named.count()
    const genericAcknowledgement = controls.filter({ hasText: /^\s*حل\s*$/ })
    const genericCount = input.resolution === 'acknowledged' ? await genericAcknowledgement.count() : 0
    const visibleResolutionCount = await controls.count()
    const useGenericAcknowledgement = input.resolution === 'acknowledged' && namedCount === 0 && genericCount === 1 && visibleResolutionCount === 1
    if (!namedCount && !useGenericAcknowledgement) {
      throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 does not offer ${input.resolution} for this item; follow the owning-screen route shown in the queue detail.`)
    }
    const button = namedCount ? named.first() : genericAcknowledgement.first()
    if (input.resolution === 'discarded') {
      const reasonText = input.reason?.trim() ?? ''
      if (reasonText.length < 3) {
        throw new HarnessError('CONFIGURATION', 'T-7 discard requires a reason of at least three characters.')
      }
      await button.click()
      const reason = page.getByTestId('t7-discard-reason')
      await reason.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
      await reason.fill(reasonText)
      const result = await clickAndWaitForApi(page.getByTestId('t7-confirm-resolution'), { page, method: 'POST', urlPattern: /\/review-queue\/[^/]+\/resolve$/ })
      return { status: result.status, json: result.json }
    }
    if (input.reference) {
      await button.click()
      const reference = page.getByTestId('t7-resolution-ref')
      await reference.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
      await reference.fill(input.reference)
      const result = await clickAndWaitForApi(page.getByTestId('t7-confirm-resolution'), { page, method: 'POST', urlPattern: /\/review-queue\/[^/]+\/resolve$/ })
      return { status: result.status, json: result.json }
    }
    const result = await clickAndWaitForApi(button, { page, method: 'POST', urlPattern: /\/review-queue\/[^/]+\/resolve$/ })
    return { status: result.status, json: result.json }
  })
}

/** Submit one T-7 resolution through the authenticated browser session, even when
 * the visible control is disabled. This is reserved for proving server-side
 * guards; normal reviewer decisions must use resolveItem's UI control. */
export async function submitResolutionViaBrowserSession(
  page: ActionPage,
  input: { id: string; resolution: string; reference?: string },
  opts: ActionOptions = {},
): Promise<{ status: number; json: unknown; channel: 'browser-session-direct' }> {
  return evidence(page, opts, `T-7 guarded direct submit ${input.resolution}`, async () => {
    const result = await page.evaluate(async ({ id, resolution, reference }) => {
      const response = await fetch(`/api/review-queue/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ resolution_kind: resolution, resolution_ref: reference ?? null }),
      })
      const text = await response.text()
      let json: unknown = null
      try { json = text ? JSON.parse(text) : null } catch { json = { response_text: text.slice(0, 1000) } }
      return { status: response.status, json }
    }, { id: input.id, resolution: input.resolution, reference: input.reference ?? null })
    return { ...result, channel: 'browser-session-direct' as const }
  })
}

export async function deferItem(page: ActionPage, input: { reasonCode?: string; until?: string; note?: string }, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return evidence(page, opts, 'T-7 defer', async () => {
    await page.getByTestId('t7-defer').click()
    if (input.until) await page.getByTestId('t7-defer-until').fill(input.until)
    if (input.reasonCode) {
      const reason=page.getByTestId('t7-defer-reason')
      const value=await reason.locator('option').evaluateAll((xs,code)=>xs.find(x=>x.textContent?.includes(code as string))?.getAttribute('value')??null,input.reasonCode)
      if(!value)throw new HarnessError('SELECTOR_NOT_FOUND',`T-7 defer reason ${input.reasonCode} absent`)
      await reason.selectOption(value)
    }
    if (input.note) await page.getByTestId('t7-defer-note').fill(input.note)
    const result = await clickAndWaitForApi(page.getByTestId('t7-confirm-defer'), { page, method:'POST', urlPattern:/\/review-queue\/[^/]+\/defer$/ })
    return { status:result.status, json:result.json }
  })
}

export async function escalateItem(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return evidence(page, opts, 'T-7 escalate', async () => {
    const result = await clickAndWaitForApi(page.getByTestId('t7-escalate'), { page, method:'POST', urlPattern:/\/review-queue\/[^/]+\/escalate$/ })
    return { status:result.status, json:result.json }
  })
}

/** Attach an A-17 grant through the T-7 resolution control. The item must still be open. */
export async function attachAuthorisation(page: ActionPage, input: { authorisationId: string }, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return resolveItem(page, { resolution: 'authorisation_attached', reference: input.authorisationId }, opts)
}
