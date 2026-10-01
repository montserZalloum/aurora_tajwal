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

export async function listQueueByKind(page: ActionPage, input: { kind: string; siteCode?: string; siteName?: string }, opts: ActionOptions = {}): Promise<{ rows: QueueItem[]; kinds: unknown[]; site: string | null }> {
  return evidence(page, opts, `T-7 list ${input.kind}`, async () => {
    await gotoScreen(page, 'T-7', {}, { config: opts.config })
    await page.getByTestId('t7-kind').first().waitFor({ state: 'visible', timeout: 30_000 })
    await page.waitForFunction(kind => [...document.querySelectorAll('[data-testid="t7-kind"]')]
      .some(element => element.getAttribute('data-row-key') === kind), input.kind, { timeout: 30_000 })
    let site: string | null = null
    if (input.siteCode) {
      const select = page.getByTestId('t7-site-filter')
      await select.waitFor({ state: 'visible' })
      const option = await select.locator('option').evaluateAll((nodes, target) => {
        const match = nodes.find(node => (target.siteName && node.textContent?.includes(target.siteName)) || node.getAttribute('value') === target.siteCode)
        return match?.getAttribute('value') ?? null
      }, { siteCode: input.siteCode, siteName: input.siteName })
      if (!option) {
        await page.waitForFunction(({ siteCode, siteName }) => [...document.querySelectorAll('[data-testid="t7-site-filter"] option')]
          .some(item => (!!siteName && item.textContent?.includes(siteName)) || item.getAttribute('value') === siteCode), { siteCode: input.siteCode, siteName: input.siteName })
      }
      const resolvedOption = option ?? await select.locator('option').evaluateAll((nodes, target) => {
        const match = nodes.find(node => (target.siteName && node.textContent?.includes(target.siteName)) || node.getAttribute('value') === target.siteCode)
        return match?.getAttribute('value') ?? null
      }, { siteCode: input.siteCode, siteName: input.siteName })
      if (!resolvedOption) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 site ${input.siteName ?? input.siteCode} absent`)
      site = resolvedOption
      const p = apiResponse(page, '/review-queue', u => u.searchParams.get('site') === resolvedOption)
      await select.selectOption(resolvedOption)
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
      const data = await r.json(); return { rows: data.rows ?? [], kinds: data.kinds ?? [], site }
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
    const data = await r.json(); return { rows: data.rows ?? [], kinds: data.kinds ?? [], site }
  })
}

export async function openItem(page: ActionPage, input: { id: string }, opts: ActionOptions = {}): Promise<QueueItem> {
  return evidence(page, opts, `T-7 item ${input.id}`, async () => {
    const row = page.getByTestId('t7-row').filter({ has: page.locator(`[data-row-key="${input.id}"]`) })
    const fallback = page.locator(`[data-row-key="${input.id}"]`)
    const target = await row.count() ? row.first() : fallback.first()
    if (!await target.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 row ${input.id} absent`)
    const p = apiResponse(page, `/review-queue/${input.id}`)
    await target.click(); const r = await p
    if (r.status() !== 200) throw new ProductError('API_NON_2XX', `T-7 detail HTTP ${r.status()}`)
    return await r.json() as QueueItem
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

export async function resolveItem(page: ActionPage, input: { resolution: string; reference?: string }, opts: ActionOptions = {}): Promise<{ status: number; json: unknown }> {
  return evidence(page, opts, `T-7 resolve ${input.resolution}`, async () => {
    const label: Record<string,string> = { discarded:'استبعاد', acknowledged:'إقرار', corrected:'تصحيح', authorisation_attached:'إرفاق تفويض', accepted_unauthorised:'قبول غير مفوَّض', candidate_chosen:'اختيار الاحتساب', paired:'اقتران' }
    const named = page.getByTestId('t7-resolve').filter({ hasText: label[input.resolution] ?? input.resolution })
    const button = await named.count() ? named : (await page.getByTestId('t7-resolve').count() === 1 ? page.getByTestId('t7-resolve') : named)
    if (!await button.count()) throw new HarnessError('SELECTOR_NOT_FOUND', `Resolution ${input.resolution} absent`)
    if (input.reference) {
      await button.click()
      await page.getByTestId('t7-resolution-ref').fill(input.reference)
      const result = await clickAndWaitForApi(page.getByTestId('t7-confirm-resolution'), { page, method:'POST', urlPattern:/\/review-queue\/[^/]+\/resolve$/ })
      return { status: result.status, json: result.json }
    }
    const result = await clickAndWaitForApi(button, { page, method:'POST', urlPattern:/\/review-queue\/[^/]+\/resolve$/ })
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
