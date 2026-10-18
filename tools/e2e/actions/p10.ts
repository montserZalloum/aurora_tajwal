import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { businessRow, onScreen, readTable, withEvidence } from './_ui.js'
import { gotoScreen } from '../nav.js'
import type { ActionOptions, ActionPage } from './types.js'

export type Channel = 'bank' | 'cash' | 'wallet' | 'exchange'
const labels: Record<Channel, string> = { bank: 'بنك', cash: 'نقد', wallet: 'محفظة', exchange: 'صراف' }
async function enter(page: ActionPage, scope: string, channel: Channel) {
  await page.getByTestId('p10-scope').selectOption(scope)
  await page.getByTestId('p10-channel-tab').filter({ hasText: labels[channel] }).first().click()
  await page.waitForLoadState('networkidle')
}
export async function readInstructions(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'readInstructions', opts, async () => {
    await enter(page, input.scope, input.channel)
    const card = page.locator('section.card').filter({ hasText: 'تعليمات الدفع' }).last()
    const table = card.locator('table').first()
    return { scope: input.scope, channel: input.channel, rows: await table.count() ? await readTable(table) : [] }
  })
}
export async function fillChannelData(page: ActionPage, input: { scope: string; channel: Channel; instruction: string; fields: Record<string, string> }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'fillChannelData', opts, async () => {
    await enter(page, input.scope, input.channel)
    const row = await businessRow(page, 'p10-row', input.instruction)
    await row.getByTestId('p10-open-channel-editor').click()
    const dialog = page.getByTestId('dialog-p10-channel-editor')
    for (const [field, value] of Object.entries(input.fields)) {
      const control = dialog.getByTestId(`p10-channel-${field}`)
      if (await control.evaluate((node) => node.tagName.toLowerCase()) === 'select') await control.selectOption(value)
      else await control.fill(value)
    }
    return clickAndWaitForApi(dialog.getByTestId('p10-save-channel'), { page, method: 'PUT', urlPattern: '/channel-data' })
  })
}
export async function generateFile(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'generateFile', opts, async () => {
    await enter(page, input.scope, input.channel)
    return clickAndWaitForApi(page.getByTestId('p10-export'), { page, method: 'POST', urlPattern: '/api/payments/files' })
  })
}
function parseCsv(source: string): Array<Record<string, string>> {
  const records: string[][] = []
  let field = ''; let row: string[] = []; let quoted = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '"') { if (quoted && source[i + 1] === '"') { field += '"'; i++ } else quoted = !quoted }
    else if (char === ',' && !quoted) { row.push(field); field = '' }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[i + 1] === '\n') i++
      row.push(field); field = ''; if (row.some(Boolean)) records.push(row); row = []
    } else field += char
  }
  row.push(field); if (row.some(Boolean)) records.push(row)
  const headers = records.shift() ?? []
  return records.map((values) => Object.fromEntries(headers.map((header, i) => [header, values[i] ?? ''])))
}
export async function downloadFile(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'downloadFile', opts, async () => {
    await enter(page, input.scope, input.channel)
    const downloadPromise = page.waitForEvent('download').then((download) => ({ download, error: null as unknown }), (error: unknown) => ({ download: null, error }))
    const responsePromise = page.waitForResponse((response) => response.request().method() === 'GET' && /\/api\/payments\/files\/[^/]+\/export$/.test(new URL(response.url()).pathname)).then((response) => ({ response, error: null as unknown }), (error: unknown) => ({ response: null, error }))
    await page.getByTestId('p10-download').click()
    const answer = await responsePromise
    if (!answer.response) throw answer.error
    const response = answer.response
    if (!response.ok()) {
      throw new ProductError('API_NON_2XX', `Payment file export returned HTTP ${response.status()}.`, { status: response.status(), payload: await response.text() })
    }
    const { download, error } = await downloadPromise
    if (!download) throw error
    const config = opts.config ?? loadConfig()
    const dir = path.join(config.runDir, 'downloads')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const savedPath = path.join(dir, download.suggestedFilename())
    await download.saveAs(savedPath)
    return { savedPath, rows: parseCsv(readFileSync(savedPath, 'utf8')) }
  })
}
export async function transmit(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'transmitFile', opts, async () => {
    await enter(page, input.scope, input.channel)
    await page.getByTestId('p10-transmit-file').waitFor({ state: 'visible' })
    return clickAndWaitForApi(page.getByTestId('p10-transmit-file'), { page, method: 'POST', urlPattern: '/transmit' })
  })
}

/** Read the P-10 refusal shown after a frozen payment run's inputs changed. */
export async function readOutdatedFrozenRefusal(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return withEvidence(page, opts, {
    name: 'readOutdatedFrozenRefusal',
    screen: 'P-10',
    expected: 'the generated or transmitted refusal retains the Arabic new-sequence recovery copy',
  }, async () => {
    const screen = page.getByTestId('screen-p10')
    if (!await screen.count()) await gotoScreen(page, 'P-10', {}, { config: opts.config })
    const scope = page.getByTestId('p10-scope')
    await scope.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
    const tab = page.getByTestId('p10-channel-tab').filter({ hasText: labels[input.channel] }).first()
    const currentScope = await scope.inputValue()
    const activeTab = (await tab.getAttribute('class') ?? '').includes('border-blue-600')
    if (currentScope !== input.scope || !activeTab) await enter(page, input.scope, input.channel)

    const generated = page.getByTestId('p10-outdated-frozen-refusal')
      .or(page.getByText(/تغيّرت بيانات الرواتب بعد تجميد نسخة الدفع/)).first()
    const transmitted = page.getByTestId('p10-outdated-frozen-transmit-refusal')
      .or(page.getByText(/تغيّرت بيانات الرواتب بعد تجميد النسخة/)).first()
    await page.waitForFunction(() => {
      const generatedText = document.querySelector('[data-testid="p10-outdated-frozen-refusal"]')?.textContent ?? ''
      const transmittedText = document.querySelector('[data-testid="p10-outdated-frozen-transmit-refusal"]')?.textContent ?? ''
      return generatedText.includes('نسخة دفع جديدة') || transmittedText.includes('نسخة دفع جديدة')
    }, undefined, { timeout: opts.config?.timeoutMs ?? 15_000 }).catch(() => undefined)
    const generatedVisible = await generated.isVisible().catch(() => false)
    const transmittedVisible = await transmitted.isVisible().catch(() => false)
    return {
      generatedVisible,
      generatedCopy: generatedVisible ? (await generated.innerText()).replace(/\s+/g, ' ').trim() : null,
      transmittedVisible,
      transmittedCopy: transmittedVisible ? (await transmitted.innerText()).replace(/\s+/g, ' ').trim() : null,
      remedyVisible: (generatedVisible ? await generated.innerText() : '')
        .concat(' ', transmittedVisible ? await transmitted.innerText() : '')
        .includes('نسخة دفع جديدة'),
    }
  })
}

/** Read a transmitted-difference refusal for file generation or transmission. */
export async function readTransmittedDifferenceRefusal(page: ActionPage, input: { scope: string; channel: Channel }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'readTransmittedDifferenceRefusal', opts, async () => {
    await enter(page, input.scope, input.channel)
    const generated = page.getByTestId('p10-transmitted-difference-refusal')
      .or(page.getByText(/فرق تحويل سابق بانتظار الإقرار|أُقرّ أن التحويل السابق يغطي|يبقى التحويل السابق كما أُرسل/)).first()
    const transmitted = page.getByTestId('p10-transmitted-difference-transmit-refusal')
      .or(page.getByText(/فرق تحويل سابق بانتظار الإقرار|أُقرّ أن التحويل السابق يغطي|يبقى التحويل السابق كما أُرسل/)).last()
    const generatedVisible = await generated.isVisible().catch(() => false)
    const transmittedVisible = await transmitted.isVisible().catch(() => false)
    return {
      generatedVisible,
      generatedCopy: generatedVisible ? (await generated.innerText()).replace(/\s+/g, ' ').trim() : null,
      transmittedVisible,
      transmittedCopy: transmittedVisible ? (await transmitted.innerText()).replace(/\s+/g, ' ').trim() : null,
      remedyVisible: (generatedVisible ? await generated.innerText() : '')
        .concat(' ', transmittedVisible ? await transmitted.innerText() : '')
        .includes('فروقات'),
    }
  })
}

export async function recall(page: ActionPage, input: { scope: string; channel: Channel; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'recallFile', opts, async () => {
    await enter(page, input.scope, input.channel)
    await page.getByTestId('p10-recall-reason').waitFor({ state: 'visible' })
    await page.getByTestId('p10-recall-reason').selectOption({ label: input.reason })
    return clickAndWaitForApi(page.getByTestId('p10-recall'), { page, method: 'POST', urlPattern: '/recall' })
  })
}
export async function voidFile(page: ActionPage, input: { scope: string; channel: Channel; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'voidFile', opts, async () => {
    await enter(page, input.scope, input.channel)
    await page.getByTestId('p10-void-file').waitFor({ state: 'visible' })
    await page.getByTestId('p10-void-file').click()
    const dialog = page.getByTestId('dialog-p10-void-file').or(page.locator('.fixed.inset-0.z-50 > div').filter({ hasText: 'إلغاء ملف الدفع المُولَّد' })).first()
    await dialog.getByTestId('p10-void-reason').or(dialog.locator('select').last()).selectOption({ label: input.reason })
    return clickAndWaitForApi(dialog.getByTestId('p10-confirm-void').or(dialog.getByRole('button', { name: 'تأكيد الإلغاء' })), { page, method: 'POST', urlPattern: '/void' })
  })
}
export async function hold(page: ActionPage, input: { scope: string; channel: Channel; instruction: string; reason: string }, opts: ActionOptions = {}) {
  try {
    return await onScreen(page, 'P-10', 'holdInstruction', opts, async () => {
      await enter(page, input.scope, input.channel)
      const row = await businessRow(page, 'p10-row', input.instruction)
      await row.getByTestId('p10-hold').click()
      const dialog = page.getByTestId('dialog-p10-hold')
      await dialog.getByTestId('p10-hold-reason').selectOption({ label: input.reason })
      return clickAndWaitForApi(dialog.getByTestId('p10-confirm-hold'), { page, method: 'POST', urlPattern: '/hold' })
    })
  } catch (error) {
    // For a refusal screenshot, keep only the dialog: the surrounding P-10
    // instruction table can contain names and bank account details.
    if (opts.evidence === 'shot' && opts.evidenceKey && error instanceof ProductError && error.status === 409) {
      await page.getByTestId('dialog-p10-hold').screenshot({
        path: path.join((opts.config ?? loadConfig()).runDir, 'screenshots', `${opts.evidenceKey}.png`),
        animations: 'disabled',
      })
    }
    throw error
  }
}

export async function releaseInstruction(page: ActionPage, input: { scope: string; channel: Channel; instruction: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'P-10', 'releaseInstruction', opts, async () => {
    await enter(page, input.scope, input.channel)
    const card = page.locator('section.card').filter({ hasText: 'قائمة «موقف» — الموظفون المحجوز صافيهم' }).first()
    const rows = card.getByTestId('p10-row').filter({ hasText: input.instruction })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one held P-10 instruction for ${input.instruction}.`)
    const row = rows.first()
    const button = row.getByTestId('p10-release').or(row.getByRole('button', { name: /رفع الحجز/ })).first()
    return clickAndWaitForApi(button, { page, method: 'POST', urlPattern: '/release' })
  })
}
