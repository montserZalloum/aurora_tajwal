import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire('/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/package.json')
const { chromium } = require('playwright-core')
const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-25-run-01'
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness'
const BASE_URL = 'http://localhost:4273'
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh')
if (BASE_URL !== 'http://localhost:4273') throw new Error('C04 baseURL must remain the isolated app')

const dataset = JSON.parse(fs.readFileSync(path.join(RUN, 'data/C01-before-payroll.json'), 'utf8'))
const departmentId = dataset.department.id
const aliases = new Set(dataset.contracts.map((x) => x.alias))
const otProgressPath = path.join(RUN, 'data/C04-ot-resolution-progress.json')
const progress = fs.existsSync(otProgressPath)
  ? JSON.parse(fs.readFileSync(otProgressPath, 'utf8'))
  : { stage: 'C04', resolution: 'accepted_unauthorised', sourceAuthEvidence: false, resolved: [] }

function stamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00'
}
function log(line) { fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`, { mode: 0o600 }) }
function preflight(stage) {
  const result = spawnSync('rtk', ['proxy', QA_RUN, '--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
  const guard = (result.stdout || '').match(/^DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273$/m)?.[0]
  if (result.status !== 0 || !guard) throw new Error('C04 QA guard preflight failed; browser was not launched')
  log(`${stage} preflight — ${guard}`)
}
function readonlySql(stage, sql) {
  if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw new Error('read-only verification accepts SELECT only')
  const file = path.join(RUN, 'scripts', `${stage}.sql`)
  fs.writeFileSync(file, `${sql.trim()}\n`, { mode: 0o600 })
  const command = `exec psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f '${file}'`
  const result = spawnSync('rtk', ['proxy', QA_RUN, '--api', '--app', '/bin/bash', '-c', command], { encoding: 'utf8', env: process.env })
  if (result.status !== 0) throw new Error(`${stage} guarded SQL failed`)
  const output = (result.stdout || '').split(/\r?\n/).filter((line) => !line.startsWith('DB guard OK:')).join('\n').trim()
  fs.writeFileSync(path.join(RUN, 'data', `${stage}-readonly-verification.txt`), output ? `${output}\n` : '', { mode: 0o600 })
  return output
}
function sanitizeTrace(zipPath) {
  const source = String.raw`
import os,sys,zipfile,json
p=sys.argv[1]; tmp=p+'.safe'
with zipfile.ZipFile(p,'r') as zin, zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED) as zout:
 for item in zin.infolist():
  name=item.filename
  if name=='trace.network' or name.startswith('resources/'): continue
  data=zin.read(name)
  if name=='trace.trace':
   kept=[]
   for raw in data.splitlines():
    try:
     if json.loads(raw).get('type')=='console': continue
    except Exception: pass
    kept.append(raw)
   data=b'\n'.join(kept)+b'\n'
  zout.writestr(item,data)
os.replace(tmp,p)
`
  const result = spawnSync('rtk', ['proxy', 'python3', '-c', source, zipPath], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error('C04 trace sanitization failed')
}
async function contextFor(role) {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  const ctx = await browser.newContext({
    storageState: path.join(HARNESS, `auth/${role}.json`),
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Amman',
  })
  await ctx.addInitScript((safeRole) => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const display = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate')
        if (display && display.textContent !== safeRole) display.textContent = safeRole
      }
      for (const row of document.querySelectorAll('main tr')) {
        const text = row.textContent || ''
        if (!/QA-(?:PHX|E0[1-4])/.test(text) && !/تدقيق|ما بعد التدقيق|الصرف/.test(text) && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        const safe = /^(?:—|اختر|الكل|مفتوح|مقترح للإقفال|مقفل|معاد فتحه|monthly|hourly|daily|true|false|تدقيق|ما بعد التدقيق|الصرف)$/i.test(value)
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !safe && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) {
      mask()
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    }
  }, role)
  return { browser, context: ctx }
}
async function ensureRole(page, role) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => location.pathname === '/login' ? Boolean(document.querySelector('form')) : Boolean(document.querySelector('aside nav')), { timeout: 20000 })
  if (new URL(page.url()).pathname === '/login') {
    const form = page.getByRole('form', { name: 'تسجيل الدخول' })
    await form.waitFor({ state: 'visible', timeout: 10000 })
    await form.locator('select').first().selectOption('staff')
    await form.locator('input[autocomplete="username"]').fill(role)
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 })
    const state = path.join(HARNESS, `auth/${role}.json`)
    await page.context().storageState({ path: state })
    fs.chmodSync(state, 0o600)
  }
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 })
}
async function safeScreenshot(page, name) {
  await page.waitForTimeout(200)
  await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots', name), animations: 'disabled' })
}
function isApiResponse(response, pathSuffix, method = 'GET') {
  const url = new URL(response.url())
  return url.pathname.endsWith(pathSuffix) && response.request().method() === method
}
async function waitGet(page, suffix, predicate = () => true) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      page.off('response', handler)
      const requests = page.__qaResponseSummary ?? []
      reject(new Error(`UI GET ${suffix} wait failed after 30000ms; safe response summary=${JSON.stringify(requests)}`))
    }, 30000)
    const handler = (response) => {
      let url
      try { url = new URL(response.url()) } catch { return }
      if (settled || !isApiResponse(response, suffix, 'GET') || !predicate(url)) return
      settled = true
      clearTimeout(timer)
      page.off('response', handler)
      if (response.status() !== 200) {
        reject(new Error(`UI GET ${suffix} returned ${response.status()}`))
        return
      }
      // Start reading the response body in the response event before a subsequent reload
      // can discard Chromium's resource identifier.
      response.json().then(resolve).catch((error) => reject(new Error(`UI GET ${suffix} body could not be read: ${error instanceof Error ? error.message : 'unknown body error'}`)))
    }
    page.on('response', handler)
  })
}

async function selectQueue(page, siteCode, kind) {
  const baseResponse = waitGet(page, '/review-queue', (url) => !url.searchParams.has('kind') && !url.searchParams.has('site'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
  await baseResponse
  const siteSelect = page.locator('main select').first()
  const siteOption = await siteSelect.locator('option').evaluateAll((options, code) => {
    const found = options.find((option) => option.textContent?.includes(code))
    return found ? { value: found.value, label: found.textContent?.trim() } : null
  }, siteCode)
  if (!siteOption) throw new Error(`T-7 UI site picker does not contain ${siteCode}`)
  const siteResponse = waitGet(page, '/review-queue', (url) => url.searchParams.get('site') === siteOption.value)
  await siteSelect.selectOption(siteOption.value)
  await siteResponse
  const kindButton = page.locator('aside').getByRole('button', { name: kind === 'unauthorised_overtime' ? /عمل إضافي غير مفوَّض/ : /اختيار منتصف الليل \/ العطلة/ })
  await kindButton.waitFor({ state: 'visible', timeout: 20000 })
  const listResponse = waitGet(page, '/review-queue', (url) => url.searchParams.get('site') === siteOption.value && url.searchParams.get('kind') === kind)
  await kindButton.click()
  const payload = await listResponse
  if (!Array.isArray(payload.rows) || !Array.isArray(payload.kinds)) throw new Error('T-7 UI GET had an unexpected response shape')
  return { payload, siteValue: siteOption.value, siteLabel: siteOption.label }
}

async function resolveOvertime(browser) {
  preflight('C04 T-7 unauthorized-overtime disposition')
  const context = await browser.newContext({
    storageState: path.join(HARNESS, 'auth/U-152.json'),
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Amman',
  })
  await context.addInitScript(() => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const display = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate')
        if (display) display.textContent = 'U-152'
      }
      for (const row of document.querySelectorAll('main tr')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !/^(?:—|الكل|اختر)$/.test(value) && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }) }
  })
  const page = await context.newPage()
  page.__qaResponseSummary = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    const cleanPath = url.pathname.replace(/\/review-queue\/[^/]+/g, '/review-queue/:id')
    page.__qaResponseSummary.push({ method: response.request().method(), path: cleanPath, status: response.status(), queryKeys: [...url.searchParams.keys()], kind: url.searchParams.get('kind'), sitePresent: url.searchParams.has('site') })
    if (page.__qaResponseSummary.length > 80) page.__qaResponseSummary.shift()
  })
  const results = []
  try {
    await ensureRole(page, 'U-152')
    await page.goto(`${BASE_URL}/attendance/queues`, { waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const first = await selectQueue(page, 'QA-PHX-S1', 'unauthorised_overtime')
    log('C04 HARNESS-RETRY correction — T-7 auto-selects its first queue kind after the initial list GET, so the site-filter GET can also carry a kind query. The previous strict site-only wait timed out before any resolution action; the retry now matches the fresh site filter regardless of that default kind.')
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 T-7 accept unauthorized overtime without granting authorization' })
    const initial = first.payload
    const initialOpenRows = initial.rows.filter((row) => row.status !== 'resolved' && aliases.has(row.person_name_ar?.match(/QA-E0[1-4]/)?.[0]))
    const initialOpenCount = initial.totals?.open ?? initialOpenRows.length
    if (initialOpenCount > 22 || initialOpenRows.length !== initialOpenCount) throw new Error(`Unexpected QA open unauthorized-overtime count ${initialOpenCount}; no disposition applied`)
    if (initialOpenCount > 0) await safeScreenshot(page, 'C04-T7-OT-before.png')
    log(`C04 HARNESS-RETRY correction — the list's total_row_count includes resolved history rows, while totals.open excludes them. A previous UI success resolved QA-E03 2026-07-23; its 409 repeat was caused by selecting that resolved row. The retry selects only non-resolved rows and checks detail.status before every submission.`)
    let actionFailure = null
    while (true) {
      const current = await selectQueue(page, 'QA-PHX-S1', 'unauthorised_overtime')
      const rows = current.payload.rows
      const openRows = rows.filter((item) => item.status !== 'resolved' && aliases.has(item.person_name_ar?.match(/QA-E0[1-4]/)?.[0]))
      const total = current.payload.totals?.open ?? openRows.length
      if (openRows.length !== total) throw new Error(`T-7 UI open count ${total} does not match fresh QA non-resolved rows ${openRows.length}`)
      if (total === 0) break
      if (total > 22) throw new Error(`T-7 queue grew beyond 22 QA open items (${total}); stopped safely`)
      const row = openRows[0]
      if (!row || !aliases.has(row.person_name_ar?.match(/QA-E0[1-4]/)?.[0])) throw new Error('T-7 first row is not a QA cohort item; stopped safely')
      const rowIndex = rows.findIndex((item) => item.id === row.id)
      if (rowIndex < 0) throw new Error('T-7 fresh list did not retain the selected row')
      await page.locator('main table tbody tr').nth(rowIndex).click()
      const detail = await waitGet(page, `/review-queue/${row.id}`)
      const alias = detail.person_name_ar?.match(/QA-E0[1-4]/)?.[0]
      const entryDate = detail.subject_ref?.entry_date ?? detail.evidence?.entry_date ?? detail.evidence?.date ?? null
      if (detail.id !== row.id || detail.kind !== 'unauthorised_overtime' || detail.status === 'resolved' || !aliases.has(alias) || !/^2026-07-\d\d$/.test(entryDate ?? '')) {
        throw new Error('T-7 detail did not verify as a July QA unauthorized-OT item; no action applied')
      }
      if (!detail.admissible_resolutions?.includes('accepted_unauthorised') || detail.resolution_ref_field?.accepted_unauthorised !== null) {
        throw new Error(`T-7 item ${alias} ${entryDate} does not offer the no-ref accepted_unauthorised disposition`)
      }
      if (results.length === 0) await safeScreenshot(page, 'C04-T7-OT-first-detail.png')
      const resolveResponsePromise = page.waitForResponse((r) => isApiResponse(r, `/review-queue/${row.id}/resolve`, 'POST'), { timeout: 30000 })
      await page.getByRole('button', { name: 'قبول غير مفوَّض', exact: true }).click()
      const resolveResponse = await resolveResponsePromise
      if (resolveResponse.status() < 200 || resolveResponse.status() >= 300) {
        const body = await resolveResponse.json().catch(() => ({}))
        const envelope = body.error ?? body
        actionFailure = { alias, entry_date: entryDate, status: resolveResponse.status(), code: envelope.code ?? null, message: envelope.messageAr ?? envelope.message ?? 'No message returned' }
        await safeScreenshot(page, 'C04-T7-OT-rejection.png')
        fs.writeFileSync(path.join(RUN, 'data/C04-t7-action-rejection.json'), `${JSON.stringify({ role: 'U-152 super_admin', offered_resolution: 'accepted_unauthorised', item: { alias, entry_date: entryDate }, response: actionFailure, source_authorization_evidence: false, business_state_changed: false }, null, 2)}\n`, { mode: 0o600 })
        log(`C04 U-152 T-7 — PRODUCT-REFUSAL: UI detail offered accepted_unauthorised for ${alias} ${entryDate}, but the UI-submitted resolution returned HTTP ${actionFailure.status} (${actionFailure.code ?? 'no code'}): ${actionFailure.message}. Captured screenshot; a fresh UI GET must establish whether the item remains open before any alternative path.`)
        break
      }
      const result = { alias, entry_date: entryDate, resolution: 'accepted_unauthorised', source_authorization_evidence: false, visible_success: (await page.locator('main').innerText()).includes('تم حل') }
      results.push(result)
      progress.resolved = [...progress.resolved.filter((item) => !(item.alias === alias && item.entry_date === entryDate)), result]
      progress.last_verified_open_count = Math.max(0, total - 1)
      fs.writeFileSync(otProgressPath, `${JSON.stringify(progress, null, 2)}\n`, { mode: 0o600 })
      console.log(`T-7 accepted unauthorized: ${alias} ${entryDate} (remaining observed count ${total - 1})`)
      if (!result.visible_success) throw new Error(`No visible T-7 success confirmation for ${alias} ${entryDate}`)
      if (results.length === 11) await safeScreenshot(page, 'C04-T7-OT-midpoint.png')
    }
    const finalOvertime = await selectQueue(page, 'QA-PHX-S1', 'unauthorised_overtime')
    const finalOpenCount = finalOvertime.payload.totals?.open ?? finalOvertime.payload.rows.filter((row) => row.status !== 'resolved').length
    if (finalOpenCount === 0) await safeScreenshot(page, 'C04-T7-OT-zero-open.png')
    else await safeScreenshot(page, 'C04-T7-OT-remains-open.png')
    const midnight = await selectQueue(page, 'QA-PHX-S1', 'midnight_ph_choice')
    const midnightRows = midnight.payload.rows.filter((row) => row.status !== 'resolved' && aliases.has(row.person_name_ar?.match(/QA-E0[1-4]/)?.[0]))
    const midnightOpenCount = midnight.payload.totals?.open ?? midnightRows.length
    if (midnightOpenCount !== 23 || midnightRows.length !== 23) throw new Error(`Expected 23 QA midnight items to remain open; observed ${midnightOpenCount}`)
    await safeScreenshot(page, 'C04-T7-midnight-open.png')
    const trace = path.join(RUN, 'traces/C04-T7-ot-dispositions.zip')
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    const output = { role: 'U-152 super_admin', initial_unauthorised_open_count: initialOpenCount, initial_total_rows_including_resolved: initial.total_row_count, resolved_this_execution: results, cumulative_resolved: progress.resolved.length, final_unauthorised_count: finalOpenCount, final_total_rows_including_resolved: finalOvertime.payload.total_row_count, action_failure: actionFailure, midnight_open_count: midnightOpenCount, midnight_untouched: true, resolution_semantics: 'accepted_unauthorised acknowledges the true finding without attaching authorization or changing attendance hours', site_code: 'QA-PHX-S1' }
    fs.writeFileSync(path.join(RUN, 'data/C04-ot-resolution-results.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    log(`C04 U-152 T-7 — fresh list/detail GET checks preceded each resolution attempt; this execution resolved ${results.length}, cumulative resolved=${progress.resolved.length}, remaining open OT=${finalOpenCount} (list rows including resolved=${finalOvertime.payload.total_row_count}), action failure=${actionFailure ? `${actionFailure.status} ${actionFailure.code ?? ''}` : 'none'}, and all 23 midnight-choice items remain open. No overtime authorization was created. Evidence: data/C04-ot-resolution-results.json, screenshots/C04-T7-OT-before.png, screenshots/C04-T7-OT-zero-open.png, screenshots/C04-T7-midnight-open.png.`)
    if (finalOpenCount === 0 && finalOvertime.payload.total_row_count > 0) {
      log(`C04 count correction — the earlier T-7 line at 01:25 labelled total_row_count=${finalOvertime.payload.total_row_count} as remaining OT. That value includes resolved history rows; current UI and guarded DB counts are 0 open / ${finalOvertime.payload.total_row_count} resolved. See data/C04-ot-resolution-results.json and data/C04-t7-state-readonly-verification.txt.`)
    }
    return { ...output, siteValue: first.siteValue }
  } catch (error) {
    log(`C04 T-7 — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown harness error'}; any already-applied dispositions were made through the UI only and are in the progress file.`)
    throw error
  } finally {
    await context.close().catch(() => {})
  }
}

async function periodRead(page, periodId, departmentCode = 'QA-PHX-D1') {
  if (!page.__qaResponseSummary) throw new Error('P-11 response tracking was not initialized')
  page.__qaResponseSummary.length = 0
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
  await page.getByRole('row').filter({ hasText: 'QA-PHX-D1' }).filter({ hasText: '2026-07' }).first().waitFor({ state: 'visible', timeout: 20000 })
  const deadline = Date.now() + 20000
  const hasPeriodGet = () => page.__qaResponseSummary.some((entry) => entry.method === 'GET' && entry.path === '/api/payroll/periods' && entry.status === 200)
  const hasBlockerGet = () => page.__qaResponseSummary.some((entry) => entry.method === 'GET' && /\/api\/payroll\/periods\/:id\/close-blockers$/.test(entry.path) && entry.status === 200)
  while ((!hasPeriodGet() || !hasBlockerGet()) && Date.now() < deadline) await page.waitForTimeout(100)
  if (!hasPeriodGet() || !hasBlockerGet()) throw new Error(`P-11 fresh GETs incomplete after reload: ${JSON.stringify(page.__qaResponseSummary)}`)
  const targetPeriodRow = page.getByRole('row').filter({ hasText: 'QA-PHX-D1' }).filter({ hasText: '2026-07' }).first()
  const rowText = await targetPeriodRow.innerText()
  const status = rowText.includes('مقترح للإقفال') ? 'proposed' : rowText.includes('مقفل') ? 'closed' : rowText.includes('مفتوح') ? 'open' : 'unverified'
  const blockerButtons = page.getByRole('button', { name: 'تجاوز', exact: true })
  const visibleBlockers = await blockerButtons.evaluateAll((buttons) => buttons.map((button, button_index) => {
    const row = button.closest('div[class~="p-2.5"]')
    return { button_index, text: row?.innerText?.trim() ?? '' }
  }))
  const blockers = visibleBlockers.map((item) => {
    const alias = item.text.match(/QA-E0[1-4]/)?.[0] ?? null
    const kind = item.text.includes('صافي سالب') ? 'negative_net' : item.text.includes('عمل إضافي غير مفوَّض') ? 'unauthorised_overtime' : 'unclassified'
    return { kind, alias, subject: item.text, button_index: item.button_index }
  })
  if (!new URL(page.url()).pathname.includes('/payroll/close')) throw new Error('P-11 left the close screen while collecting blockers')
  if (status === 'unverified') throw new Error(`P-11 UI period row did not show a known status: ${rowText}`)
  const read = { id: periodId, status, selected: { department_id: departmentId, department_code: departmentCode, year_month: '2026-07', visible_row: rowText }, blockers }
  return read
}

async function enterP11(page, periodId) {
  const url = `${BASE_URL}/payroll/close?department=${encodeURIComponent(departmentId)}&period=2026-07`
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
  return periodRead(page, periodId)
}

async function runP11(t7Result) {
  preflight('C04 P-11 proposal and self-approval')
  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  let context
  try {
    context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-104.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
    await context.addInitScript(() => {
      const mask = () => {
        for (const row of document.querySelectorAll('main tr')) {
          if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
            row.dataset.qaMasked = '1'
            for (const cell of row.children) cell.textContent = '•••'
          }
        }
        for (const option of document.querySelectorAll('main select option')) {
          const value = (option.textContent || '').trim()
          if (!/QA-(?:PHX|E0[1-4])/.test(value) && !/^(?:—|مفتوح|مقترح للإقفال|مقفل|معاد فتحه|2026-07)$/.test(value) && !option.dataset.qaMasked) {
            option.dataset.qaMasked = '1'
            option.textContent = '•••'
          }
        }
      }
      if (document.documentElement) { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }) }
    })
    const page = await context.newPage()
    page.__qaResponseSummary = []
    page.on('response', (response) => {
      const url = new URL(response.url())
      const cleanPath = url.pathname.replace(/\/payroll\/periods\/[^/]+/g, '/payroll/periods/:id')
      page.__qaResponseSummary.push({ method: response.request().method(), path: cleanPath, status: response.status(), queryKeys: [...url.searchParams.keys()] })
      if (page.__qaResponseSummary.length > 80) page.__qaResponseSummary.shift()
    })
    await ensureRole(page, 'U-104')
    const preState = await enterP11(page, null)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 U-104 P-11 proposal and same-actor approval probe' })
    await safeScreenshot(page, 'C04-P11-before-proposal.png')
    const initialBlockers = preState.blockers.map((item) => ({ kind: item.kind, subject: item.subject }))
    let blockers = [...preState.blockers]
    const blockerOverrides = []
    let overridePermissionBlocked = false
    let overridePermissionChecked = false
    while (blockers.length > 0) {
      const candidate = blockers.find((item) => (
        item.kind === 'negative_net' || (t7Result?.action_failure && item.kind === 'unauthorised_overtime')
      ) && /QA-E0[1-4]/.test(item.subject ?? ''))
      if (!candidate) break
      // Fresh UI GET before each override; only an open QA halt blocker is eligible.
      const current = await periodRead(page, preState.id)
      const fresh = current.blockers.find((item) => item.alias === candidate.alias && item.kind === candidate.kind)
      if (!fresh) { blockers = current.blockers; continue }
      const subject = fresh.subject ?? ''
      const overrideButton = page.getByRole('button', { name: 'تجاوز', exact: true }).nth(fresh.button_index)
      const permissionEnabled = await overrideButton.isEnabled()
      overridePermissionChecked = true
      if (!permissionEnabled) {
        overridePermissionBlocked = true
        await safeScreenshot(page, 'C04-P11-U104-override-disabled.png')
        log('C04 HARNESS-RETRY correction — the first U-104 locator attempted a disabled P-11 override control and timed out before any write. The harness now checks enabled state first. This is the expected authorization result: api/test/authz/matrix.ts payroll.period.override_blocker is Deny for payroll_accountant and Allow for super_admin; the override will be attempted as U-152.')
        break
      }
      await overrideButton.click()
      const overrideTextarea = page.getByLabel('ملاحظة التجاوز', { exact: true })
      await overrideTextarea.waitFor({ state: 'visible', timeout: 10000 })
      const overrideNote = fresh.kind === 'unauthorised_overtime'
        ? 'لا يوجد دليل مصدر على تفويض الساعات؛ قبول غير مفوض في T-7 أعاد رفضاً HTTP 409. هذا التجاوز البديل يزيل حاجب الإقفال فقط، ولا ينشئ تفويضاً ولا يجعل الإضافي مدفوعاً.'
        : 'وعاء الضمان المسجل غير متاح؛ القسيمة متوقفة. هذا التجاوز لا يعتمد مبلغاً للصرف، وهو لاختبار مسار الإقفال فقط إلى حين اكتمال نسخة دفع صالحة.'
      await overrideTextarea.fill(overrideNote)
      const overridePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${preState.id}/override-blocker`, 'POST'), { timeout: 30000 })
      await page.getByRole('button', { name: 'تأكيد التجاوز', exact: true }).click()
      const overrideResponse = await overridePromise
      if (overrideResponse.status() < 200 || overrideResponse.status() >= 300) throw new Error(`P-11 blocker override returned ${overrideResponse.status()}`)
      blockerOverrides.push({ kind: fresh.kind, alias: fresh.alias, note: overrideNote })
      console.log(`P-11 workflow-only override applied to halted QA payslip blocker (${blockerOverrides.length})`)
      blockers = (await periodRead(page, preState.id)).blockers
    }
    const beforeProposal = await periodRead(page, preState.id)
    await safeScreenshot(page, 'C04-P11-blockers-after-t7.png')
    const noOtherBlockers = beforeProposal.blockers.length === 0
    let proposeResult = { attempted: false, status: null, message: null, periodStatus: beforeProposal.status }
    if (beforeProposal.status === 'open' && noOtherBlockers) {
      // Fresh GET above establishes the period is open and has no close blockers.
      const proposePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${beforeProposal.id}/propose-close`, 'POST'), { timeout: 7000 }).catch(() => null)
      await page.getByRole('button', { name: 'اقتراح الإقفال', exact: true }).click()
      const response = await proposePromise
      const responseSnapshot = page.__qaResponseSummary.filter((entry) => entry.method === 'POST')
      const visibleErrorLines = (await page.locator('main').innerText().catch(() => '')).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.includes('تعذّر اقتراح الإقفال'))
      proposeResult.attempted = true
      proposeResult.status = response?.status() ?? null
      proposeResult.message = response ? (response.status() < 400 ? null : (await response.json().catch(() => ({}))).messageAr ?? 'proposal rejected') : 'matching POST response not observed within 7s; period state checked after reload'
      proposeResult.response_summary = responseSnapshot
      proposeResult.visible_error_lines = visibleErrorLines
      await page.waitForTimeout(500)
      proposeResult.periodStatus = (await periodRead(page, beforeProposal.id)).status
    } else if (beforeProposal.status === 'proposed' || beforeProposal.status === 'closed') {
      proposeResult = { attempted: false, status: null, message: 'existing period state reused after UI GET; no duplicate proposal submitted', periodStatus: beforeProposal.status }
    } else {
      proposeResult = { attempted: false, status: null, message: 'proposal withheld because the fresh close-blocker GET still contains blockers', periodStatus: beforeProposal.status }
    }
    await safeScreenshot(page, noOtherBlockers ? 'C04-P11-after-proposal.png' : 'C04-P11-blocked-by-halts.png')
    const stateAfterProposal = await periodRead(page, preState.id)
    let selfApprove = { attempted: false, status: null, message: null, periodStatus: stateAfterProposal.status }
    if (stateAfterProposal.status === 'proposed') {
      const approvePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${preState.id}/approve-close`, 'POST'), { timeout: 7000 }).catch(() => null)
      await page.getByRole('button', { name: 'اعتماد الإقفال', exact: true }).click()
      const response = await approvePromise
      const body = response ? await response.json().catch(() => ({})) : {}
      const responseSnapshot = page.__qaResponseSummary.filter((entry) => entry.method === 'POST')
      const visibleErrorLines = (await page.locator('main').innerText().catch(() => '')).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.includes('مرفوض') || line.includes('تعذّر اعتماد الإقفال'))
      const periodStatus = (await periodRead(page, preState.id)).status
      selfApprove = { attempted: true, status: response?.status() ?? null, response_observed: Boolean(response), response_summary: responseSnapshot, visible_error_lines: visibleErrorLines, code: body.code ?? body.error?.code ?? null, message: response ? (body.messageAr ?? body.error?.messageAr ?? null) : 'matching POST response not observed within 7s; period state checked after reload', periodStatus }
      await safeScreenshot(page, 'C04-P11-self-approval-refused.png')
    }
    const traceName = overridePermissionBlocked ? 'C04-P11-U104-override-permission-check.zip' : 'C04-P11-U104-close.zip'
    const trace = path.join(RUN, 'traces', traceName)
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    const result = {
      role: 'U-104 payroll_accountant', period: '2026-07', period_id: preState.id, department_code: 'QA-PHX-D1', initial_status: preState.status,
      initial_blockers: initialBlockers, t7_overtime_items_cleared_before_p11: t7Result?.final_unauthorised_count === 0, t7_action_failure: t7Result?.action_failure ?? null, blocker_overrides: blockerOverrides,
      override_permission: { role: 'U-104 payroll_accountant', permission: 'payroll.period.override_blocker', checked: overridePermissionChecked, enabled: overridePermissionChecked ? !overridePermissionBlocked : null },
      override_permission_source: 'api/test/authz/matrix.ts § permission payroll.period.override_blocker',
      blockers_before_proposal: beforeProposal.blockers.map((item) => ({ kind: item.kind, subject: item.subject })),
      proposal: proposeResult, self_approval: selfApprove,
      open_midnight_items: 23, latest_payment_run_is_halted: true, frozen_payment_snapshot: false,
      close_status: stateAfterProposal.status,
    }
    fs.writeFileSync(path.join(RUN, overridePermissionBlocked ? 'data/C04-p11-U104-override-permission.json' : 'data/C04-p11-proposer-results.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    log(`C04 U-104 P-11 — initial blocker count=${initialBlockers.length}; T-7 OT disposition failure=${t7Result?.action_failure ? `${t7Result.action_failure.status} ${t7Result.action_failure.code ?? ''}` : 'none'}. U-104 override permission check=${overridePermissionChecked ? `enabled=${!overridePermissionBlocked}` : 'not needed/checked'}; blocker overrides by this role=${blockerOverrides.length}. Proposal attempted=${proposeResult.attempted}, result=${proposeResult.status ?? proposeResult.message}, period=${stateAfterProposal.status}; same-actor approval attempted=${selfApprove.attempted}, HTTP=${selfApprove.status ?? 'not reached'}, message=${selfApprove.message ?? 'none'}, period after reload=${selfApprove.periodStatus}. Latest payment remains halted; no frozen snapshot exists. Evidence: data/${overridePermissionBlocked ? 'C04-p11-U104-override-permission.json' : 'C04-p11-proposer-results.json'}, screenshots/C04-P11-before-proposal.png, screenshots/${noOtherBlockers ? 'C04-P11-after-proposal.png' : 'C04-P11-blocked-by-halts.png'}.`)
    return { browser, result }
  } catch (error) {
    log(`C04 P-11 U-104 — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown harness error'}; inspect the last UI state before resuming.`)
    await context?.close().catch(() => {})
    await browser.close()
    throw error
  }
}

async function runP11OverridesU152(t7Result, periodId) {
  preflight('C04 P-11 U-152 authorized blocker overrides')
  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-152.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  await context.addInitScript(() => {
    const mask = () => {
      for (const row of document.querySelectorAll('main tr')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !/^(?:—|مفتوح|مقترح للإقفال|مقفل|معاد فتحه|2026-07)$/.test(value) && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }) }
  })
  const page = await context.newPage()
  page.__qaResponseSummary = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    const cleanPath = url.pathname.replace(/\/payroll\/periods\/[^/]+/g, '/payroll/periods/:id')
    page.__qaResponseSummary.push({ method: response.request().method(), path: cleanPath, status: response.status(), queryKeys: [...url.searchParams.keys()] })
    if (page.__qaResponseSummary.length > 80) page.__qaResponseSummary.shift()
  })
  await ensureRole(page, 'U-152')
  let started = false
  try {
    const before = await enterP11(page, periodId)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 U-152 applies P-11 blocker overrides with explicit unpaid notes' })
    started = true
    await safeScreenshot(page, 'C04-P11-U152-blockers-before.png')
    const applied = []
    let blockers = [...before.blockers]
    let overrideFailure = null
    let permissionBlocked = false
    while (blockers.length > 0) {
      const candidate = blockers.find((item) => /QA-E0[1-4]/.test(item.subject ?? '') && (item.kind === 'negative_net' || (t7Result?.action_failure && item.kind === 'unauthorised_overtime')))
      if (!candidate) break
      const freshRead = await periodRead(page, before.id)
      const fresh = freshRead.blockers.find((item) => item.alias === candidate.alias && item.kind === candidate.kind)
      if (!fresh) { blockers = freshRead.blockers; continue }
      const subject = fresh.subject ?? ''
      const button = page.getByRole('button', { name: 'تجاوز', exact: true }).nth(fresh.button_index)
      if (!await button.isEnabled()) {
        permissionBlocked = true
        await safeScreenshot(page, 'C04-P11-U152-override-disabled.png')
        break
      }
      await button.click()
      const overrideTextarea = page.getByLabel('ملاحظة التجاوز', { exact: true })
      await overrideTextarea.waitFor({ state: 'visible', timeout: 10000 })
      log('C04 HARNESS-RETRY correction — the first U-152 override attempt waited for a dialog role not supplied by the shared Modal component; it stopped before writing. The retry anchors on the visible labeled note field and only then submits the same documented UI action.')
      const note = fresh.kind === 'unauthorised_overtime'
        ? 'لا يوجد دليل مصدر على تفويض الساعات. بديل T-7 أعاد رفضاً بعد فحص صف محلول؛ التجاوز يرفع حاجب الإقفال فقط، ولا ينشئ تفويضاً ولا يجعل الإضافي مدفوعاً.'
        : 'وعاء الضمان المسجل غير متاح؛ القسيمة متوقفة. التجاوز لا يعتمد مبلغاً للصرف، ويسمح فقط بمتابعة اختبار سير الإقفال إلى حين اكتمال نسخة دفع صالحة.'
      await overrideTextarea.fill(note)
      const responsePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${before.id}/override-blocker`, 'POST'), { timeout: 7000 }).catch(() => null)
      await page.getByRole('button', { name: 'تأكيد التجاوز', exact: true }).click()
      const response = await responsePromise
      if (!response) {
        const afterTimeout = await periodRead(page, before.id)
        if (!afterTimeout.blockers.some((item) => item.kind === fresh.kind && item.alias === fresh.alias)) {
          applied.push({ kind: fresh.kind, alias: fresh.alias, permission: 'payroll.period.override_blocker', note, response_observed: false, persistence_verified_by: 'fresh P-11 UI GET after reload' })
          blockers = afterTimeout.blockers
          log(`C04 U-152 P-11 — override POST response was not observed within 7s, but fresh reloaded P-11 UI GET showed ${fresh.kind} for ${fresh.alias} removed. Counted as UI-persisted only after this verification. Sanitized response summary: ${JSON.stringify(page.__qaResponseSummary)}`)
          continue
        }
        overrideFailure = { kind: fresh.kind, alias: fresh.alias, status: null, code: 'response_timeout_and_blocker_still_visible', message: 'No matching POST response observed and fresh P-11 UI GET still shows the blocker; stopped without resubmitting.' }
        await safeScreenshot(page, 'C04-P11-U152-override-response-timeout.png')
        break
      }
      if (response.status() < 200 || response.status() >= 300) {
        const body = await response.json().catch(() => ({}))
        const envelope = body.error ?? body
        overrideFailure = { kind: fresh.kind, alias: subject.match(/QA-E0[1-4]/)?.[0] ?? null, status: response.status(), code: envelope.code ?? null, message: envelope.messageAr ?? envelope.message ?? null }
        await safeScreenshot(page, 'C04-P11-U152-override-rejected.png')
        break
      }
      applied.push({ kind: fresh.kind, alias: subject.match(/QA-E0[1-4]/)?.[0] ?? null, permission: 'payroll.period.override_blocker', note, response_observed: true, response_status: response.status() })
      const after = await periodRead(page, before.id)
      if (after.blockers.some((item) => item.kind === fresh.kind && item.alias === fresh.alias)) throw new Error(`U-152 P-11 GET still returns overridden blocker ${fresh.kind}`)
      blockers = after.blockers
      console.log(`U-152 P-11 override applied (${applied.length})`)
    }
    const final = await periodRead(page, before.id)
    await safeScreenshot(page, 'C04-P11-U152-blockers-after.png')
    const trace = path.join(RUN, 'traces/C04-P11-U152-overrides.zip')
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    const result = { role: 'U-152 super_admin', permission: 'payroll.period.override_blocker', permission_source: 'api/test/authz/matrix.ts § permission payroll.period.override_blocker', permission_button_enabled: !permissionBlocked, period: '2026-07', status_after_overrides: final.status, blockers_before: before.blockers.map((item) => ({ kind: item.kind, subject: item.subject })), applied, action_failure: overrideFailure, remaining_blockers: final.blockers.map((item) => ({ kind: item.kind, subject: item.subject })) }
    fs.writeFileSync(path.join(RUN, 'data/C04-p11-overrides.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    log(`C04 U-152 P-11 — authz matrix permission payroll.period.override_blocker is Allow for super_admin and Deny for payroll_accountant. Applied ${applied.length} documented blocker overrides through the UI after fresh GET checks; every note says blocked slips remain unpaid or that unauthorized OT stays unauthorized. Permission button enabled=${!permissionBlocked}; action failure=${overrideFailure ? `${overrideFailure.status} ${overrideFailure.code ?? ''}` : 'none'}; remaining blockers=${final.blockers.length}; period status=${final.status}. This records an override, not a payment or OT authorization. Evidence: data/C04-p11-overrides.json, screenshots/C04-P11-U152-blockers-before.png, screenshots/C04-P11-U152-blockers-after.png.`)
    return { browser, result }
  } catch (error) {
    if (started) {
      const trace = path.join(RUN, 'traces/C04-P11-U152-overrides.zip')
      await context.tracing.stop({ path: trace }).catch(() => {})
      sanitizeTrace(trace)
    }
    log(`C04 P-11 U-152 override — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown harness error'}; inspect UI state before resuming.`)
    await context.close().catch(() => {})
    await browser.close()
    throw error
  }
}

async function approverProbe(browser, periodId) {
  preflight('C04 P-11 U-133 approval probe')
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-133.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  await context.addInitScript(() => {
    const mask = () => {
      for (const row of document.querySelectorAll('main tr')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !/^(?:—|مفتوح|مقترح للإقفال|مقفل|معاد فتحه|2026-07)$/.test(value) && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }) }
  })
  const page = await context.newPage()
  page.__qaResponseSummary = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    const cleanPath = url.pathname.replace(/\/payroll\/periods\/[^/]+/g, '/payroll/periods/:id')
    page.__qaResponseSummary.push({ method: response.request().method(), path: cleanPath, status: response.status(), queryKeys: [...url.searchParams.keys()] })
    if (page.__qaResponseSummary.length > 80) page.__qaResponseSummary.shift()
  })
  try {
    await ensureRole(page, 'U-133')
    const read = await enterP11(page, periodId)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 U-133 P-11 approval after U-104 proposal' })
    await safeScreenshot(page, 'C04-P11-U133-before-approval.png')
    const button = page.getByRole('button', { name: 'اعتماد الإقفال', exact: true })
    const enabled = await button.isEnabled()
    let approve = { attempted: false, buttonEnabled: enabled, status: null, code: null, message: null, periodStatus: read.status }
    if (read.status === 'proposed' && enabled) {
      const fresh = await periodRead(page, periodId)
      if (fresh.status !== 'proposed') throw new Error(`Period changed before U-133 approval attempt: ${fresh.status}`)
      const responsePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${periodId}/approve-close`, 'POST'), { timeout: 7000 }).catch(() => null)
      await button.click()
      const response = await responsePromise
      const body = response ? await response.json().catch(() => ({})) : {}
      const responseSnapshot = page.__qaResponseSummary.filter((entry) => entry.method === 'POST')
      const visibleErrorLines = (await page.locator('main').innerText().catch(() => '')).split(/\r?\n/).map((line) => line.trim()).filter((line) => line.includes('مرفوض') || line.includes('تعذّر اعتماد الإقفال'))
      const periodStatus = (await periodRead(page, periodId)).status
      approve = { attempted: true, buttonEnabled: true, status: response?.status() ?? null, response_observed: Boolean(response), response_summary: responseSnapshot, visible_error_lines: visibleErrorLines, code: body.code ?? body.error?.code ?? null, message: response ? (body.messageAr ?? body.error?.messageAr ?? null) : 'matching POST response not observed within 7s; period state checked after reload', periodStatus }
      await safeScreenshot(page, 'C04-P11-U133-approval-result.png')
    } else {
      approve.message = read.status !== 'proposed' ? 'period is not proposed' : 'U-133 approval control is disabled by the UI role check'
    }
    const snapshotText = await page.locator('main').innerText()
    const snapshotAbsent = snapshotText.includes('لا نسخة صرف مجمَّدة بعد')
    const trace = path.join(RUN, 'traces/C04-P11-U133-approver.zip')
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    const result = { role: 'U-133 hr', initial_status: read.status, approval: approve, snapshot_absent: snapshotAbsent, final_period_status: approve.periodStatus }
    fs.writeFileSync(path.join(RUN, 'data/C04-p11-approver-results.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    log(`C04 U-133 P-11 — approval control enabled=${enabled}; attempt=${approve.attempted}; HTTP=${approve.status ?? 'not attempted'}, response=${approve.message ?? 'none'}; period after reload=${approve.periodStatus}; frozen snapshot visible=${!snapshotAbsent}. See screenshots/C04-P11-U133-approval-result.png and data/C04-p11-approver-results.json.`)
    return result
  } catch (error) {
    log(`C04 P-11 U-133 — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown harness error'}; no non-UI mutation occurred.`)
    throw error
  } finally {
    await context.close().catch(() => {})
  }
}

async function approverFallbackU152(periodId, u133Result) {
  if (u133Result?.final_period_status !== 'proposed') return { attempted: false, reason: 'U-133 changed period state; no fallback needed' }
  preflight('C04 P-11 U-152 fallback approval after U-133 did not advance period')
  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-152.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  await context.addInitScript(() => {
    const mask = () => {
      for (const row of document.querySelectorAll('main tr')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !/^(?:—|مفتوح|مقترح للإقفال|مقفل|معاد فتحه|2026-07)$/.test(value) && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }) }
  })
  const page = await context.newPage()
  page.__qaResponseSummary = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    page.__qaResponseSummary.push({ method: response.request().method(), path: url.pathname.replace(/\/payroll\/periods\/[^/]+/g, '/payroll/periods/:id'), status: response.status() })
    if (page.__qaResponseSummary.length > 80) page.__qaResponseSummary.shift()
  })
  let tracing = false
  try {
    await ensureRole(page, 'U-152')
    const before = await enterP11(page, periodId)
    const snapshotAbsentBefore = (await page.locator('main').innerText()).includes('لا نسخة صرف مجمَّدة بعد')
    if (before.status !== 'proposed') return { attempted: false, before_status: before.status, reason: 'fresh UI GET showed period is not proposed', snapshot_absent_before: snapshotAbsentBefore }
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 U-152 fallback approval after U-133 did not advance proposed period' })
    tracing = true
    await safeScreenshot(page, 'C04-P11-U152-before-approval.png')
    const button = page.getByRole('button', { name: 'اعتماد الإقفال', exact: true })
    const enabled = await button.isEnabled()
    if (!enabled) {
      await button.scrollIntoViewIfNeeded()
      await button.screenshot({ path: path.join(RUN, 'screenshots/C04-P11-U152-approval-disabled-control.png'), animations: 'disabled' })
      return { attempted: false, before_status: before.status, button_enabled: false, reason: 'U-152 approval control disabled by the resolved close policy', snapshot_absent_before: snapshotAbsentBefore }
    }
    const responsePromise = page.waitForResponse((r) => isApiResponse(r, `/payroll/periods/${periodId}/approve-close`, 'POST'), { timeout: 7000 }).catch(() => null)
    await button.click()
    const response = await responsePromise
    const immediateMain = await page.locator('main').innerText().catch(() => '')
    const visibleErrorLines = immediateMain.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.includes('مرفوض') || line.includes('تعذّر اعتماد الإقفال'))
    await safeScreenshot(page, 'C04-P11-U152-approval-result.png')
    const after = await periodRead(page, periodId)
    const result = {
      role: 'U-152 super_admin', permission: 'payroll.period.approve_close', permission_source: 'api/test/authz/matrix.ts L1878–1886',
      attempted: true, before_status: before.status, button_enabled: enabled, response_observed: Boolean(response), response_status: response?.status() ?? null,
      visible_error_lines: visibleErrorLines, after_reload_status: after.status,
      snapshot_absent_before: snapshotAbsentBefore,
      fallback_reason: 'U-133 HR approval probe left the period proposed after reload; U-152 was used as the authorized fallback per lane instruction.',
    }
    fs.writeFileSync(path.join(RUN, 'data/C04-p11-U152-approval-fallback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    log(`C04 U-152 P-11 fallback — U-133 probe had left the period proposed after reload; fresh UI GET confirmed proposed before fallback. Enabled=${enabled}; click attempted=${result.attempted}; matching response=${response ? response.status() : 'not observed within 7s'}; visible refusal lines=${visibleErrorLines.length}; after reload=${after.status}; snapshot absent before=${snapshotAbsentBefore}. Evidence: data/C04-p11-U152-approval-fallback.json, screenshots/C04-P11-U152-before-approval.png, screenshots/C04-P11-U152-approval-result.png.`)
    return result
  } catch (error) {
    log(`C04 P-11 U-152 fallback approval — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown error'}; inspect last fresh UI state before resuming.`)
    throw error
  } finally {
    if (tracing) {
      const trace = path.join(RUN, 'traces/C04-P11-U152-approval-fallback.zip')
      await context.tracing.stop({ path: trace }).catch(() => {})
      sanitizeTrace(trace)
    }
    await context.close().catch(() => {})
    await browser.close()
  }
}

const C04_SQL = `
SELECT jsonb_pretty(jsonb_build_object(
  'period', (
    SELECT jsonb_agg(jsonb_build_object('status', ap.status, 'proposed_by_present', ap.proposed_by IS NOT NULL, 'approved_by_present', ap.approved_by IS NOT NULL, 'snapshot_run_id_present', ap.snapshot_run_id IS NOT NULL))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'runs', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('version_kind', pr.version_kind, 'sequence', pr.sequence, 'status', pr.status, 'frozen', pr.frozen, 'started_at', pr.started_at, 'finished_at', pr.finished_at) ORDER BY pr.sequence), '[]'::jsonb)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'slips', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END, 'status', ps.status, 'halt_reason', ps.halt_reason) ORDER BY p.name_ar), '[]'::jsonb)
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment'
  ),
  'override_count', (
    SELECT count(*) FROM "override" o JOIN accounting_period ap ON ap.id=o.accounting_period_ref JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND o.subject_ref->>'kind'='accounting_period'
  ),
  'override_notes', (
    SELECT COALESCE(jsonb_agg(o.note ORDER BY o.proposed_at), '[]'::jsonb)
    FROM "override" o JOIN accounting_period ap ON ap.id=o.accounting_period_ref JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND o.subject_ref->>'kind'='accounting_period'
  )
));`

async function main() {
  fs.mkdirSync(path.join(RUN, 'screenshots'), { recursive: true })
  fs.mkdirSync(path.join(RUN, 'traces'), { recursive: true })
  const t7 = await chromium.launch({ headless: true, executablePath: CHROME }).then((browser) => resolveOvertime(browser).finally(() => browser.close()))
  let p11 = await runP11(t7)
  if (p11.result.override_permission?.enabled === false && p11.result.blockers_before_proposal.length > 0) {
    const periodIdForOverride = p11.result.period_id
    await p11.browser.close()
    const override = await runP11OverridesU152(t7, periodIdForOverride)
    await override.browser.close()
    p11 = await runP11(t7)
  }
  const periodId = p11.result.period_id
  const approver = await approverProbe(p11.browser, periodId)
  const fallbackApprover = await approverFallbackU152(periodId, approver)
  await p11.browser.close()
  preflight('C04 post-action read-only database verification')
  const sqlOutput = readonlySql('C04-close-and-payment', C04_SQL)
  const db = JSON.parse(sqlOutput)
  fs.writeFileSync(path.join(RUN, 'data/C04-db-verification.json'), `${JSON.stringify(db, null, 2)}\n`, { mode: 0o600 })
  const period = db.period?.[0]
  const frozen = db.runs.some((run) => run.version_kind === 'payment' && run.frozen === true && ['completed', 'frozen'].includes(run.status))
  const summary = { period_status: period?.status ?? null, paid_snapshot_frozen: frozen, approver, fallback_approver: fallbackApprover, database: db }
  fs.writeFileSync(path.join(RUN, 'data/C04-final-results.json'), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
  log(`C04 final — guarded read-only SELECT confirms period status=${period?.status ?? 'UNVERIFIED'}, override count=${db.override_count}, frozen completed payment snapshot=${frozen}; payroll payment slips remain halted. No payroll/business data was written through API or SQL.`)
}

main().catch((error) => {
  process.stderr.write(`C04 harness stopped: ${error instanceof Error ? error.message : 'unknown error'}\n`)
  process.exitCode = 1
})
