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
if (BASE_URL !== 'http://localhost:4273') throw new Error('C02 browser baseURL must remain the isolated app')

function stamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00'
}
function log(line) { fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`, { mode: 0o600 }) }
function preflight(stage) {
  const result = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
  const line = (result.stdout || '').match(/^DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273$/m)?.[0]
  if (result.status !== 0 || !line) throw new Error('C02 QA guard preflight failed; browser was not launched')
  log(`${stage} preflight — ${line}`)
}
function readonlySql(stage, sql) {
  if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw new Error('read-only verification accepts SELECT only')
  const file = path.join(RUN, 'scripts', `${stage}.sql`)
  fs.writeFileSync(file, `${sql.trim()}\n`, { mode: 0o600 })
  const command = `exec psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f '${file}'`
  const result = spawnSync(QA_RUN, ['--api', '--app', '/bin/bash', '-c', command], { encoding: 'utf8', env: process.env })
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
  const result = spawnSync('python3', ['-c', source, zipPath], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error('C02 trace sanitization failed')
}
async function contextFor(browser) {
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-104.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  await context.addInitScript((safeRole) => {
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
        const safe = /^(?:—|اختر|شهري|شفتات|يوميات|مقطوع|active|probation|archived|suspended|monthly|hourly|daily|fixed|نعم|لا|ذكر|أنثى|تدقيق|ما بعد التدقيق|الصرف)$/i.test(value)
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !safe && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main [role="option"]')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(option.textContent || '') && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'
          option.textContent = '•••'
        }
      }
    }
    if (document.documentElement) {
      mask()
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    }
  }, 'U-104')
  return context
}
async function ensureRole(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => location.pathname === '/login' ? Boolean(document.querySelector('form')) : Boolean(document.querySelector('aside nav')), { timeout: 20000 })
  if (new URL(page.url()).pathname === '/login') {
    const form = page.getByRole('form', { name: 'تسجيل الدخول' })
    await form.waitFor({ state: 'visible', timeout: 10000 })
    await form.locator('select').first().selectOption('staff')
    await form.locator('input[autocomplete="username"]').fill('U-104')
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 })
    const state = path.join(HARNESS, 'auth/U-104.json')
    await page.context().storageState({ path: state })
    fs.chmodSync(state, 0o600)
  }
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 })
}
async function safeScreenshot(page, name) {
  await page.waitForTimeout(250)
  await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots', name), animations: 'disabled' })
}

const dataset = JSON.parse(fs.readFileSync(path.join(RUN, 'data', 'C01-before-payroll.json'), 'utf8'))
const people = dataset.contracts
const departmentId = dataset.department.id
const C02_SQL = `
SELECT jsonb_pretty(jsonb_build_object(
  'runs', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'rule_set_version',pr.rule_set_version,'input_snapshot_id',pr.input_snapshot_id,'snapshot_row_counts',pis.row_counts) ORDER BY pr.started_at),'[]'::jsonb)
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id LEFT JOIN payroll_input_snapshot pis ON pis.id=pr.input_snapshot_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'payment_slips', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'alias', CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'person_id',p.id,'payslip_id',ps.id,'contract_id',ps.employment_contract_id,'status',ps.status,'halt_reason',ps.halt_reason,'period',trim(ps.period_ref),
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'trace_id',ps.trace_id,
      'lines',(SELECT COALESCE(jsonb_agg(jsonb_build_object('line_type',pl.line_type,'hour_class',pl.hour_class,'quantity_seconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unit_rate',pl.unit_rate::text,'exact_amount',pl.exact_amount::text,'amount',pl.amount::text,'truncated_4dp',pl.amount=trunc(pl.exact_amount,4),'payable',pl.payable,'rule_id',pl.rule_id,'rule_set_id',pl.rule_set_id,'rule_set_version',pl.rule_set_version,'trace_id',pl.trace_id) ORDER BY pl.sequence),'[]'::jsonb) FROM payslip_line pl WHERE pl.payslip_id=ps.id)
    ) ORDER BY p.name_ar),'[]'::jsonb)
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment'
  ),
  'ss_assessments', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('alias',CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,
      'covered',sa.covered,'coverage_basis',sa.coverage_basis,'aggregated_days',sa.aggregated_days,'pot',sa.pot::text,'employee_share',sa.employee_share::text,'employer_share',sa.employer_share::text,'pot_warning',sa.pot_warning,'trace_id',sa.trace_id,'payroll_run_id',sa.payroll_run_id) ORDER BY p.name_ar),'[]'::jsonb)
    FROM ss_assessment sa JOIN person p ON p.id=sa.person_id WHERE sa.year_month='2026-07' AND p.name_ar LIKE '%QA-E0%'
  ),
  'payroll_traces', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('trace_id',rt.id,'subject_kind',rt.subject_ref->>'kind','produced_value',rt.produced_value,'steps',rt.steps) ORDER BY rt.computed_at),'[]'::jsonb)
    FROM resolution_trace rt WHERE rt.id IN (
      SELECT DISTINCT pl.trace_id FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
      WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment' AND pl.trace_id IS NOT NULL
      UNION SELECT DISTINCT ps.trace_id FROM payslip ps JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
      WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='payment' AND ps.trace_id IS NOT NULL
      UNION SELECT DISTINCT sa.trace_id FROM ss_assessment sa JOIN person p ON p.id=sa.person_id WHERE sa.year_month='2026-07' AND p.name_ar LIKE '%QA-E0%' AND sa.trace_id IS NOT NULL
    )
  )
));`

async function searchAndSelect(page, person) {
  const picker = page.getByTestId('person-picker')
  const input = picker.locator('input')
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/persons') && response.request().method() === 'GET' && url.searchParams.get('q') === person.alias
  }, { timeout: 30000 })
  await input.fill(person.alias)
  const response = await responsePromise
  const payload = await response.json()
  const rows = Array.isArray(payload.rows) ? payload.rows : []
  const selectedIndex = rows.findIndex((row) => row.id === person.person_id)
  if (selectedIndex < 0) throw new Error(`P-4 UI search did not return canonical ${person.alias}`)
  const options = picker.locator('[data-testid="person-picker-option"]')
  await options.nth(selectedIndex).waitFor({ state: 'visible', timeout: 10000 })
  await options.nth(selectedIndex).click()
  await page.getByLabel('الشهر', { exact: true }).selectOption('2026-07')
  await page.waitForFunction(() => document.querySelectorAll('main button[title="لماذا هذا الرقم؟"]').length > 0, { timeout: 30000 })
  return {
    searchStatus: response.status(),
    searchCount: rows.length,
    canonicalIndex: selectedIndex,
    displayedAlias: await picker.innerText(),
  }
}

async function readVisibleTraces(page, alias) {
  const buttons = page.locator('main button[title="لماذا هذا الرقم؟"]')
  const count = await buttons.count()
  const lines = []
  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index)
    const lineText = await button.evaluate((element) => element.closest('.border-b')?.innerText?.trim() || '')
    await button.click({ force: true })
    const popover = button.locator('xpath=..').locator('div.absolute.z-50')
    await popover.waitFor({ state: 'visible', timeout: 10000 })
    const steps = await popover.locator('ol > li').evaluateAll((items) => items.map((item) => item.innerText.trim()))
    const traceText = await popover.innerText()
    if (index === 0) await safeScreenshot(page, `C02-P4-${alias}-basic-trace.png`)
    lines.push({ index, lineText, steps, finalText: traceText.split('\n').slice(-2).join('\n') })
    await button.click({ force: true })
  }
  return { buttonCount: count, lines }
}

async function main() {
  fs.mkdirSync(path.join(RUN, 'screenshots'), { recursive: true })
  fs.mkdirSync(path.join(RUN, 'traces'), { recursive: true })
  preflight('C02 P-3/P-4 payslip and trace review')
  const dbOutput = readonlySql('C02-payment-db', C02_SQL)
  const db = JSON.parse(dbOutput)
  fs.writeFileSync(path.join(RUN, 'data', 'C02-db.json'), `${JSON.stringify(db, null, 2)}\n`, { mode: 0o600 })
  if (db.payment_slips.length !== 4) throw new Error('C02 requires exactly four payment-version QA payslips in the guarded DB read')

  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  let context
  try {
    context = await contextFor(browser)
    const page = await context.newPage()
    await ensureRole(page)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C02 U-104 P-4 per-alias lines and Why This Number traces' })
    await page.goto(`${BASE_URL}/payroll/payslip`, { waitUntil: 'domcontentloaded' })
    await page.getByTestId('person-picker').waitFor({ state: 'visible', timeout: 20000 })
    await page.getByLabel('الشهر', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    const results = []
    for (const person of people) {
      const selected = await searchAndSelect(page, person)
      const mainText = await page.locator('main').innerText()
      const lineTraces = await readVisibleTraces(page, person.alias)
      const loadedText = await page.locator('main').innerText()
      const haltedBanner = loadedText.includes('وعاء الضمان مفقود')
      // P-4 holds person selection in component state. Reload and revisit the same person
      // through the visible search widget to prove the saved payment version still loads.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByTestId('person-picker').waitFor({ state: 'visible', timeout: 20000 })
      await page.getByLabel('الشهر', { exact: true }).selectOption('2026-07')
      const reloadSelected = await searchAndSelect(page, person)
      const reloadedMain = await page.locator('main').innerText()
      const reloaded = reloadedMain.includes(person.alias) && reloadedMain.includes('2026-07') && await page.locator('main button[title="لماذا هذا الرقم؟"]').count() > 0
      results.push({ alias: person.alias, selected, haltedBanner, mainText, lineTraces, reloadSelected, reloaded })
      log(`C02 U-104 P-4 ${person.alias} — selected the canonical record from server search; rendered ${lineTraces.buttonCount} line-level Why This Number traces; reload and reselect kept July 2026 visible=${reloaded}; database query returned ${db.payment_slips.find((row) => row.alias === person.alias)?.lines.length ?? 0} payment lines. Verdict: ${reloaded && lineTraces.buttonCount > 0 ? 'PASS' : 'FAIL'}.`)
    }
    const tracePath = path.join(RUN, 'traces', 'C02-p4-traces.zip')
    await context.tracing.stop({ path: tracePath })
    sanitizeTrace(tracePath)
    fs.writeFileSync(path.join(RUN, 'data', 'C02-results.json'), `${JSON.stringify({ stage: 'C02', database: db, aliases: results }, null, 2)}\n`, { mode: 0o600 })
    log('C02 completion — P-4 UI traces and guarded payment-slip rows captured for all four aliases; no UI mutation or API/SQL business write occurred.')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown harness error'
    log(`C02 — HARNESS-RETRY: ${message}; P-4 path is read-only, no business write occurred.`)
    throw error
  } finally {
    if (context) await context.close().catch(() => {})
    await browser.close()
  }
}
main().catch((error) => {
  process.stderr.write(`C02 harness stopped: ${error instanceof Error ? error.message : 'unknown error'}\n`)
  process.exitCode = 1
})
