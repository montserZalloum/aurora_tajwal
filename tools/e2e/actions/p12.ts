import { clickAndWaitForApi } from '../act.js'
import { gotoScreen } from '../nav.js'
import { chooseMonth, choosePerson, monthPicker, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'
import { HarnessError } from '../errors.js'

export interface SettlementInstruction { person: string; settlement: unknown; instruction: unknown }

interface AssemblyResponse {
  settlement?: {
    id?: string
    status?: string
    net?: string
    payslip_ids?: string[]
  }
}

interface SettleResponse {
  settlement?: { status?: string }
  payment_instruction_id?: string
}

interface AssemblyResult {
  settlementId: string
  httpStatus: number
  settlementStatus: string
  net: string | null
  payslipRows: number
  apiClickToResponseMs: number
  fullActionMs: number
}

interface SettleResult {
  httpStatus: number
  settlementStatus: string
  paymentInstructionCreated: boolean
  apiClickToResponseMs: number
}

function p12Evidence<T>(
  page: ActionPage,
  opts: ActionOptions,
  spec: { name: string; screen: string; expected: string },
  action: () => Promise<T>,
): Promise<T> {
  let privacyStyle: Awaited<ReturnType<ActionPage['addStyleTag']>> | undefined
  return (async () => {
    try {
      return await withEvidence(page, opts, spec, async () => {
        const result = await action()
        if (opts.evidence === 'shot') privacyStyle = await addP12ScreenshotMask(page)
        return result
      })
    } finally {
      if (privacyStyle) await privacyStyle.evaluate((element) => element.parentNode?.removeChild(element)).catch(() => undefined)
    }
  })()
}

async function addP12ScreenshotMask(page: ActionPage) {
  // P-12 shows a person's name in the picker and each slip row. Mask those rendered
  // regions for evidence while leaving the product DOM and values untouched.
  return page.addStyleTag({ content: `
    [data-testid="p12-person"] { position: relative !important; }
    [data-testid="p12-person"]::after,
    [data-testid="p12-slip-row"] > td:first-child::after {
      content: "" !important;
      position: absolute !important;
      inset: 0 !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
      background: #111827 !important;
    }
    [data-testid="p12-slip-row"] > td:first-child { position: relative !important; }
  ` })
}

async function selectPersonMonth(page: ActionPage, input: { person: string; month: string }, opts: ActionOptions) {
  await gotoScreen(page, 'P-12', {}, { config: opts.config })
  await choosePerson(page, input.person, 'p12-person-input', 'p12-person-option')
  await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
}

async function assembleSelected(page: ActionPage, opts: ActionOptions): Promise<Omit<AssemblyResult, 'fullActionMs'>> {
  const button = page.getByTestId('p12-assemble').or(page.getByRole('button', { name: 'تجميع قسائم الشخص' })).first()
  const clickStartedAt = performance.now()
  let responseAt: number | null = null
  const captureResponse = (response: import('playwright-core').Response) => {
    if (response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/settlements') {
      responseAt = performance.now()
    }
  }
  page.on('response', captureResponse)
  let response
  try {
    response = await clickAndWaitForApi<AssemblyResponse>(button, {
      page,
      method: 'POST',
      urlPattern: /\/api\/settlements\/?(?:\?.*)?$/,
      timeoutMs: opts.config?.timeoutMs ?? 30_000,
    })
  } finally {
    page.off('response', captureResponse)
  }
  const settlement = response.json.settlement
  if (!settlement?.id || typeof settlement.status !== 'string' || !Array.isArray(settlement.payslip_ids)) {
    throw new HarnessError('AUTOMATION', 'P-12 assembly response omitted the settlement id, status, or payslip rows.')
  }
  return {
    settlementId: settlement.id,
    httpStatus: response.status,
    settlementStatus: settlement.status,
    net: settlement.net ?? null,
    payslipRows: settlement.payslip_ids.length,
    apiClickToResponseMs: responseAt === null ? performance.now() - clickStartedAt : responseAt - clickStartedAt,
  }
}

async function settleById(page: ActionPage, settlementId: string, opts: ActionOptions): Promise<SettleResult> {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(settlementId)) {
    throw new HarnessError('CONFIGURATION', 'P-12 settlement id is invalid.')
  }
  const button = page.getByTestId('p12-settle').or(page.getByRole('button', { name: 'اعتماد تعليمة الصرف' })).first()
  const clickStartedAt = performance.now()
  let responseAt: number | null = null
  const captureResponse = (response: import('playwright-core').Response) => {
    if (response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/settlements/${settlementId}/settle`) {
      responseAt = performance.now()
    }
  }
  page.on('response', captureResponse)
  let response
  try {
    response = await clickAndWaitForApi<SettleResponse>(button, {
      page,
      method: 'POST',
      urlPattern: new RegExp(`/api/settlements/${settlementId}/settle(?:\\?.*)?$`),
      timeoutMs: opts.config?.timeoutMs ?? 30_000,
    })
  } finally {
    page.off('response', captureResponse)
  }
  const settlement = response.json.settlement
  if (typeof settlement?.status !== 'string' || typeof response.json.payment_instruction_id !== 'string') {
    throw new HarnessError('AUTOMATION', 'P-12 settle response omitted the settlement status or payment-instruction id.')
  }
  return {
    httpStatus: response.status,
    settlementStatus: settlement.status,
    paymentInstructionCreated: Boolean(response.json.payment_instruction_id),
    apiClickToResponseMs: responseAt === null ? performance.now() - clickStartedAt : responseAt - clickStartedAt,
  }
}

/** Assemble one selected person's current frozen-month slips and time the P-12 API round trip. */
export async function assemblePerson(page: ActionPage, input: { person: string; month: string }, opts: ActionOptions = {}): Promise<AssemblyResult> {
  return p12Evidence(page, opts, {
    name: 'assemblePerson', screen: 'P-12', expected: 'one settlement whose slips match the selected frozen-month payslips',
  }, async () => {
    const startedAt = performance.now()
    await selectPersonMonth(page, input, opts)
    const assembly = await assembleSelected(page, opts)
    return { ...assembly, fullActionMs: performance.now() - startedAt }
  })
}

/** Assemble and settle one selected person's current frozen-month slips on P-12. */
export async function settlePerson(page: ActionPage, input: { person: string; month: string }, opts: ActionOptions = {}) {
  return p12Evidence(page, opts, {
    name: 'settlePerson', screen: 'P-12', expected: 'the selected frozen-month slips are assembled into one settled payment instruction',
  }, async () => {
    const assemblyResult = await assemblePerson(page, input, { ...opts, evidence: 'none' })
    await page.getByTestId('p12-settle').or(page.getByRole('button', { name: 'اعتماد تعليمة الصرف' })).first()
      .waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const settlement = await settleById(page, assemblyResult.settlementId, opts)
    const { settlementId: _settlementId, ...publicAssembly } = assemblyResult
    return { assembly: publicAssembly, settlement }
  })
}

/** Assemble and settle one person's slips for an exact P-9 free-date cycle. */
export async function settlePersonCycle(page: ActionPage, input: { person: string; cycleId: string; month?: string }, opts: ActionOptions = {}) {
  return p12Evidence(page, opts, {
    name: 'settlePersonCycle', screen: 'P-12', expected: 'the selected cycle slips are assembled into one settled payment instruction',
  }, async () => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.cycleId)) {
      throw new HarnessError('CONFIGURATION', 'P-12 cycle settlement needs a valid cycle id.')
    }
    await gotoScreen(page, 'P-12', {}, { config: opts.config })
    await choosePerson(page, input.person, 'p12-person-input', 'p12-person-option')
    if (input.month) await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
    const cycle = page.getByTestId('p12-cycle').or(page.getByLabel('الدورة')).first()
    await cycle.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    try {
      await page.waitForFunction((wanted) => [...(document.querySelector('[data-testid="p12-cycle"]') as HTMLSelectElement | null)?.options ?? []]
        .some((option) => (option as HTMLOptionElement).value === wanted), input.cycleId, { timeout: opts.config?.timeoutMs ?? 30_000 })
    } catch (cause) {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'P-12 did not render the requested cycle option for settlement.', { cause })
    }
    await cycle.selectOption(input.cycleId)
    const assembly = await assembleSelected(page, opts)
    await page.getByTestId('p12-settle').or(page.getByRole('button', { name: 'اعتماد تعليمة الصرف' })).first()
      .waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const settlement = await settleById(page, assembly.settlementId, opts)
    return { assembly, settlement }
  })
}

/** Read P-12's current freeze gate for one person/month without mutating settlement state. */
export async function readRunReadiness(page: ActionPage, input: { person: string; month: string }, opts: ActionOptions = {}) {
  return p12Evidence(page, opts, { name: 'readRunReadiness', screen: 'P-12', expected: 'visible freeze gate and settlement control state' }, async () => {
    const timeoutMs = opts.config?.timeoutMs ?? 30_000
    const runsResponse = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false
      const url = new URL(response.url())
      return url.pathname.endsWith('/api/payroll/runs') && url.searchParams.get('period') === input.month
    }, { timeout: timeoutMs }).then(() => true, () => false)
    await gotoScreen(page, 'P-12', {}, { config: opts.config })
    await choosePerson(page, input.person, 'p12-person-input', 'p12-person-option')
    await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
    const readiness = page.getByTestId('p12-run-readiness')
    await readiness.waitFor({ state: 'visible', timeout: timeoutMs })
    await runsResponse
    await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => undefined)
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-testid="p12-run-readiness"]')?.textContent ?? ''
      return text.length > 0 && !text.includes('جارٍ التحقق من نسخة الدفع للفترة')
    }, undefined, { timeout: timeoutMs })
    let readinessText = ''
    let previousText = ''
    let stableReads = 0
    const stableDeadline = Date.now() + timeoutMs
    while (Date.now() < stableDeadline && stableReads < 2) {
      readinessText = (await readiness.innerText()).replace(/\s+/g, ' ').trim()
      if (readinessText && readinessText === previousText
        && !readinessText.includes('جارٍ التحقق من نسخة الدفع للفترة')) {
        stableReads += 1
      } else {
        stableReads = 0
        previousText = readinessText
      }
      if (stableReads < 2) await page.waitForTimeout(200)
    }
    if (stableReads < 2) throw new HarnessError('TIMEOUT', 'P-12 readiness did not settle after the payroll-run refresh.')
    const outdatedFrozen = /تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع/.test(readinessText)
    const assemble = page.getByTestId('p12-assemble')
    const settle = page.getByTestId('p12-settle')
    const assembleControlPresent = (await assemble.count()) > 0
    const settleControlPresent = (await settle.count()) > 0
    return {
      readinessVisible: true,
      readinessText,
      outdatedFrozen,
      outdatedFrozenRemedy: outdatedFrozen ? readinessText : null,
      assembleControlPresent,
      settleControlPresent,
      assembleEnabled: assembleControlPresent && await assemble.isEnabled(),
      settleEnabled: settleControlPresent && await settle.isEnabled(),
    }
  })
}

/** Read the Arabic P-12 refusal when a transmitted amount already covers the successor slips. */
export async function readTransmittedDifferenceRefusal(page: ActionPage, input: { person: string; month: string }, opts: ActionOptions = {}) {
  return p12Evidence(page, opts, {
    name: 'readTransmittedDifferenceRefusal', screen: 'P-12', expected: 'visible transmitted-difference remedy for assembly or settlement',
  }, async () => {
    await selectPersonMonth(page, input, opts)
    const refusal = page.getByTestId('p12-transmitted-difference-refusal')
      .or(page.getByText(/فرق تحويل سابق بانتظار الإقرار|أُقرّ أن التحويل السابق يغطي/)).first()
    const visible = await refusal.isVisible().catch(() => false)
    const copy = visible ? (await refusal.innerText()).replace(/\s+/g, ' ').trim() : null
    return { visible, copy, remedyVisible: copy?.includes('فروقات') ?? false }
  })
}

/** Read P-12's freeze gate for one free-date cycle without assembling or settling. */
export async function readCycleReadiness(page: ActionPage, input: { person: string; cycleId: string; month?: string }, opts: ActionOptions = {}) {
  return p12Evidence(page, opts, { name: 'readCycleReadiness', screen: 'P-12', expected: 'the selected free-date cycle freeze gate and settlement control state' }, async () => {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.cycleId)) {
      throw new HarnessError('CONFIGURATION', 'P-12 cycle readiness needs a valid cycle id.')
    }
    await gotoScreen(page, 'P-12', {}, { config: opts.config })
    await choosePerson(page, input.person, 'p12-person-input', 'p12-person-option')
    if (input.month) await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
    const cycle = page.getByTestId('p12-cycle').or(page.getByLabel('الدورة')).first()
    await cycle.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    try {
      await page.waitForFunction((wanted) => [...(document.querySelector('[data-testid="p12-cycle"]') as HTMLSelectElement | null)?.options ?? []]
        .some((option) => (option as HTMLOptionElement).value === wanted), input.cycleId, { timeout: opts.config?.timeoutMs ?? 30_000 })
    } catch (cause) {
      throw new HarnessError('SELECTOR_NOT_FOUND', 'P-12 did not render the requested cycle option for readiness.', { cause })
    }
    await cycle.selectOption(input.cycleId)
    const readiness = page.getByTestId('p12-run-readiness')
    await readiness.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    try {
      await page.waitForFunction(() => {
        const text = document.querySelector('[data-testid="p12-run-readiness"]')?.textContent ?? ''
        return !text.includes('جارٍ التحقق')
      }, undefined, { timeout: opts.config?.timeoutMs ?? 30_000 })
    } catch (cause) {
      throw new HarnessError('TIMEOUT', 'P-12 cycle freeze readiness did not finish loading.', { cause })
    }
    const assemble = page.getByTestId('p12-assemble')
    const settle = page.getByTestId('p12-settle')
    const assembleControlPresent = (await assemble.count()) > 0
    const settleControlPresent = (await settle.count()) > 0
    return {
      readinessVisible: true,
      readinessText: (await readiness.innerText()).replace(/\s+/g, ' ').trim(),
      assembleControlPresent,
      settleControlPresent,
      assembleEnabled: assembleControlPresent && await assemble.isEnabled(),
      settleEnabled: settleControlPresent && await settle.isEnabled(),
    }
  })
}

async function peopleForAll(page: ActionPage, opts: ActionOptions): Promise<string[]> {
  await gotoScreen(page, 'E-1', {}, { config: opts.config })
  const keys: string[] = []
  for (;;) {
    await page.getByTestId('e1-row').first().waitFor({ state: 'visible' })
    keys.push(...await page.getByTestId('e1-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key') ?? '').filter(Boolean)))
    const next = page.getByTestId('e1-pager-next')
    if (!await next.count() || await next.isDisabled()) break
    await next.click()
  }
  return [...new Set(keys)]
}

export async function settle(page: ActionPage, input: { month: string; aliases: string[] | 'all' }, opts: ActionOptions = {}): Promise<SettlementInstruction[]> {
  return p12Evidence(page, opts, { name: 'settle', screen: 'P-12', expected: 'One instruction per settled person' }, async () => {
    const people = input.aliases === 'all' ? await peopleForAll(page, opts) : input.aliases
    const results: SettlementInstruction[] = []
    for (const person of people) {
      await gotoScreen(page, 'P-12', {}, { config: opts.config })
      await choosePerson(page, person, 'p12-person-input', 'p12-person-option')
      await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
      const slips = await readTable(page.locator('table').first())
      if (!slips.length && input.aliases === 'all') continue
      const assembly = await clickAndWaitForApi(page.getByTestId('p12-assemble').or(page.getByRole('button', { name: 'تجميع قسائم الشخص' })), { page, method: 'POST', urlPattern: '/api/settlements' })
      const instruction = await clickAndWaitForApi(page.getByTestId('p12-settle').or(page.getByRole('button', { name: 'اعتماد تعليمة الصرف' })), { page, method: 'POST', urlPattern: '/settle' })
      results.push({ person, settlement: assembly.json, instruction: instruction.json })
    }
    return results
  })
}
