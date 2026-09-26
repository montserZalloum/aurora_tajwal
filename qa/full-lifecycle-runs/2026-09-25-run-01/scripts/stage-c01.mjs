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

if (BASE_URL !== 'http://localhost:4273') throw new Error('baseURL must be http://localhost:4273')
if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA password unavailable after guarded env setup')

const mkdir = (directory) => fs.mkdirSync(directory, { recursive: true })
function stamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00'
}
function log(line) {
  fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`, { encoding: 'utf8', mode: 0o600 })
}
function preflight(stage) {
  const result = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
  const guard = (result.stdout || '').match(/^DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273$/m)?.[0]
  if (result.status !== 0 || !guard) {
    log(`${stage} preflight — guard failed; browser was not launched.`)
    throw new Error('QA guard preflight failed')
  }
  log(`${stage} preflight — ${guard}`)
  return guard
}
function readonlySql(stage, sql) {
  if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw new Error('readonlySql accepts SELECT only')
  const sqlPath = path.join(RUN, 'scripts', `${stage}.sql`)
  const reportPath = path.join(RUN, 'data', `${stage}-readonly-verification.txt`)
  fs.writeFileSync(sqlPath, `${sql.trim()}\n`, { encoding: 'utf8', mode: 0o600 })
  const command = `exec psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f '${sqlPath}'`
  const result = spawnSync(QA_RUN, ['--api', '--app', '/bin/bash', '-c', command], { encoding: 'utf8', env: process.env })
  if (result.status !== 0) throw new Error(`${stage} guarded read-only SQL failed`)
  const output = (result.stdout || '').split(/\r?\n/).filter((line) => !line.startsWith('DB guard OK:')).join('\n').trim()
  fs.writeFileSync(reportPath, output ? `${output}\n` : '', { encoding: 'utf8', mode: 0o600 })
  return output
}
function parsedSql(stage, sql) {
  const output = readonlySql(stage, sql)
  return output ? JSON.parse(output) : null
}
function sanitizeTrace(zipPath) {
  const script = String.raw`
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
  const result = spawnSync('python3', ['-c', script, zipPath], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error('Trace sanitization failed')
}
async function makeContext(browser, accountId) {
  const statePath = path.join(HARNESS, 'auth', `${accountId}.json`)
  const context = await browser.newContext({
    storageState: fs.existsSync(statePath) ? statePath : undefined,
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Amman',
  })
  await context.addInitScript((safeRole) => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const footer = aside.lastElementChild
        const display = footer?.querySelector('.font-bold.text-white.truncate')
        if (display && display.textContent !== safeRole) display.textContent = safeRole
      }
      for (const row of document.querySelectorAll('main tr')) {
        const rowText = row.textContent || ''
        const safePayrollVersionRow = /تدقيق|ما بعد التدقيق|الصرف/.test(rowText)
        if (!/QA-(?:PHX|E0[1-4])/.test(rowText) && !safePayrollVersionRow && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1'
          for (const cell of row.children) cell.textContent = '•••'
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const value = (option.textContent || '').trim()
        const safeStatic = /^(?:—|اختر|شهري|شفتات|يوميات|مقطوع|active|probation|archived|suspended|monthly|hourly|daily|fixed|نعم|لا|ذكر|أنثى|Asia\/Amman|UTC|تدقيق|ما بعد التدقيق|الصرف)$/i.test(value)
          || /^(?:BioTime export|BioTime CSV|FILO export)\b/i.test(value)
        if (!/QA-(?:PHX|E0[1-4])/.test(value) && !safeStatic && !option.dataset.qaMasked) {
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
    const start = () => {
      mask()
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    }
    if (document.documentElement) start()
    else document.addEventListener('DOMContentLoaded', start, { once: true })
  }, accountId)
  return context
}
async function ensureRole(page, accountId) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  // AuthBoundary resolves the saved session asynchronously; wait for either the
  // actual login form or the authenticated shell before choosing a path.
  await page.waitForFunction(() => location.pathname === '/login'
    ? Boolean(document.querySelector('form'))
    : Boolean(document.querySelector('aside nav')), { timeout: 20000 })
  if (new URL(page.url()).pathname === '/login') {
    const form = page.getByRole('form', { name: 'تسجيل الدخول' })
    await form.waitFor({ state: 'visible', timeout: 10000 })
    await form.locator('select').first().selectOption('staff')
    await form.locator('input[autocomplete="username"]').fill(accountId)
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 })
    const statePath = path.join(HARNESS, 'auth', `${accountId}.json`)
    mkdir(path.dirname(statePath))
    await page.context().storageState({ path: statePath })
    fs.chmodSync(statePath, 0o600)
  }
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 })
}
async function saveScreenshot(page, name) {
  await page.waitForTimeout(250)
  await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots', name), animations: 'disabled' })
}
async function startTrace(context, name, title) {
  const file = path.join(RUN, 'traces', name)
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title })
  return file
}
async function stopTrace(context, file) {
  await context.tracing.stop({ path: file })
  sanitizeTrace(file)
}

const PREFLIGHT_SQL = `
SELECT jsonb_pretty(jsonb_build_object(
  'department', (SELECT jsonb_build_object('id',d.id,'code',d.code) FROM department d WHERE d.code='QA-PHX-D1'),
  'period', (SELECT jsonb_agg(jsonb_build_object('id',ap.id,'month',ap.year_month,'status',ap.status)) FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'),
  'versions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',pr.id,'version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'started_at',pr.started_at) ORDER BY pr.started_at),'[]'::jsonb) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'),
  'contracts', (SELECT COALESCE(jsonb_agg(jsonb_build_object('alias',x.alias,'person_id',x.person_id,'ss_enrolled',x.ss_enrolled,'ss_registered_wage',x.ss_registered_wage,'ss_enrolled_from',x.ss_enrolled_from,'contract_id',x.contract_id,'pay_rate',x.pay_rate,'pay_rate_kind',x.pay_rate_kind,'attendance_type',x.attendance_type) ORDER BY x.alias),'[]'::jsonb) FROM (
    SELECT DISTINCT ON (CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END)
      CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END AS alias,
      p.id AS person_id,p.ss_enrolled,p.ss_registered_wage,p.ss_enrolled_from,ec.id AS contract_id,ec.pay_rate,ec.pay_rate_kind,ec.attendance_type,p.created_at
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id JOIN department d ON d.id=ec.department_id
    WHERE d.code='QA-PHX-D1' AND p.name_ar LIKE '%QA-E0%' AND ec.is_primary=true
      AND ec.effective_from <= DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')
    ORDER BY CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,p.created_at
  ) x),
  'ot_authorization_gate_from', (SELECT to_jsonb(le)->'ot_authorization_gate_from' FROM legal_entity le LIMIT 1)
));`

function personStateSql(personId, alias) {
  return `SELECT jsonb_pretty(jsonb_build_object('alias','${alias}','person_id',p.id,'ss_enrolled',p.ss_enrolled,'ss_registered_wage',p.ss_registered_wage,'ss_enrolled_from',p.ss_enrolled_from,'person_status',p.status)) FROM person p WHERE p.id='${personId}';`
}
function versionSql(versionKind) {
  return `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',pr.id,'version_kind',pr.version_kind,'sequence',pr.sequence,'status',pr.status,'frozen',pr.frozen,'started_at',pr.started_at,'finished_at',pr.finished_at,'input_snapshot_id',pr.input_snapshot_id) ORDER BY pr.sequence DESC),'[]'::jsonb) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='${versionKind}'`
}
async function reloadPeriodSelection(page, departmentId) {
  const periodsResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/payroll/periods') && response.request().method() === 'GET'
  }, { timeout: 30000 })
  await page.reload({ waitUntil: 'domcontentloaded' })
  // Page actions render in the application header, outside <main>.
  await page.getByRole('button', { name: 'احتساب الرواتب', exact: true }).waitFor({ state: 'visible', timeout: 20000 })
  const periodsResponse = await periodsResponsePromise
  const periodsUrl = new URL(periodsResponse.url())
  const periodsBody = await periodsResponse.json()
  const periodsRows = Array.isArray(periodsBody.rows) ? periodsBody.rows : []
  const serverQaJuly = periodsRows.filter((row) => row.department_id === departmentId && row.year_month === '2026-07')
  if (!periodsResponse.ok()) {
    const blocked = new Error(`P-2 periods GET returned HTTP ${periodsResponse.status()}`)
    blocked.name = 'ProductBlock'
    throw blocked
  }
  // Let React render the completed GET response before reading the controlled select.
  await page.waitForTimeout(300)
  const desired = `${departmentId}|2026-07`
  const selectInfo = await page.locator('select').evaluateAll((nodes) => nodes.map((select, index) => ({
    index,
    options: Array.from(select.options).map((option) => ({ value: option.value, label: option.textContent?.trim() || '' })),
  })))
  const target = selectInfo.find((item) => item.options.some((row) => row.value === desired))
  const periodSelect = target ? page.locator('select').nth(target.index) : page.locator('select').nth(0)
  const values = selectInfo.flatMap((item) => item.options)
  const option = target?.options.find((row) => row.value === desired)
  return {
    periodSelect,
    option,
    safeOptions: values.filter((row) => row.value.includes('2026-07') && row.label.includes('QA-PHX')).map((row) => row.label),
    periodsGet: {
      status: periodsResponse.status(),
      from: periodsUrl.searchParams.get('from'),
      to: periodsUrl.searchParams.get('to'),
      rowCount: periodsRows.length,
      serverQaJulyRows: serverQaJuly.map((row) => ({ year_month: row.year_month, status: row.status, hasAccountingPeriod: Boolean(row.accounting_period_id) })),
    },
  }
}
async function loadRunFromTable(page, versionKind) {
  const label = { audit: 'تدقيق', post_audit: 'ما بعد التدقيق', payment: 'الصرف' }[versionKind]
  const row = page.getByRole('row').filter({ hasText: label }).first()
  await row.waitFor({ state: 'visible', timeout: 20000 })
  await row.click()
  await page.getByText('نتائج التشغيل — لكل موظف', { exact: false }).waitFor({ state: 'visible', timeout: 180000 })
  await page.getByText(/قائمة الحجب|لا حالات محجوبة/).waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
}

async function main() {
  mkdir(path.join(RUN, 'screenshots'))
  mkdir(path.join(RUN, 'traces'))
  preflight('C01 payroll run and SS enrolment')
  const before = parsedSql('C01-before-payroll', PREFLIGHT_SQL)
  fs.writeFileSync(path.join(RUN, 'data', 'C01-before-payroll.json'), `${JSON.stringify(before, null, 2)}\n`, { mode: 0o600 })
  const people = before.contracts
  if (!before.department?.id || people.length !== 4) throw new Error('C01 requires exactly four QA contracts on QA-PHX-D1')

  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  const ssResults = []
  const runResults = []
  let currentContext = null
  try {
    // U-133: reflect the source evidence of SS enrollment through E-2 if its checkbox is editable.
    currentContext = await makeContext(browser, 'U-133')
    const hrPage = await currentContext.newPage()
    await ensureRole(hrPage, 'U-133')
    const ssTrace = await startTrace(currentContext, 'C01-ss-enrolment.zip', 'C01 U-133 E-2 SS enrolment')
    for (const person of people) {
      const pre = parsedSql(`C01-ss-before-${person.alias}`, personStateSql(person.person_id, person.alias))
      const beforeState = Array.isArray(pre) ? pre[0] : pre
      await hrPage.goto(`${BASE_URL}/employee/file?id=${encodeURIComponent(person.person_id)}`, { waitUntil: 'domcontentloaded' })
      await hrPage.locator('main').getByText(person.alias, { exact: false }).first().waitFor({ state: 'visible', timeout: 20000 })
      await hrPage.getByText('الضمان والامتثال', { exact: true }).click()
      const ssCheckbox = hrPage.getByLabel('خاضع للضمان الاجتماعي')
      await ssCheckbox.waitFor({ state: 'visible', timeout: 10000 })
      const uiBefore = await ssCheckbox.isChecked()
      const dateAsked = /تاريخ (?:الاشتراك|التسجيل)|ss_enrolled_from/i.test(await hrPage.locator('main').innerText())
      const wageUi = await hrPage.getByText('راتب الاشتراك المعتمد (JOD)', { exact: true }).evaluate((label) => {
        const container = label.parentElement?.parentElement
        const control = container?.querySelector('.fld')
        return { text: container?.innerText?.trim() || '', value: control?.innerText?.trim() || '', controlTag: control?.tagName || null, editable: Boolean(control && /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) && !(control).disabled) }
      }).catch(() => ({ text: 'UNVERIFIED: wage field label not found', value: 'UNVERIFIED', controlTag: null, editable: null }))
      let submitted = false
      if (!uiBefore) {
        if (!(await ssCheckbox.isEnabled())) {
          ssResults.push({ alias: person.alias, precheck: beforeState, editable: false, ss_enrolled_ui_before: uiBefore, dateAsked, result: 'not editable' })
          continue
        }
        await ssCheckbox.check()
        // The SELECT above is the required idempotency check immediately before the UI save.
        if (beforeState.ss_enrolled !== false) throw new Error(`${person.alias} SS precheck did not confirm false`)
        // The visible control includes its Ctrl+S shortcut in the accessible name.
        await hrPage.getByRole('button', { name: /^حفظ/ }).first().click()
        await hrPage.getByText('تم الحفظ بنجاح', { exact: false }).waitFor({ state: 'visible', timeout: 20000 })
        submitted = true
      }
      await saveScreenshot(hrPage, `C01-ss-enrolled-${person.alias}.png`)
      await hrPage.reload({ waitUntil: 'domcontentloaded' })
      await hrPage.getByText('الضمان والامتثال', { exact: true }).click()
      const afterUi = await hrPage.getByLabel('خاضع للضمان الاجتماعي').isChecked()
      const afterOutput = parsedSql(`C01-ss-after-${person.alias}`, personStateSql(person.person_id, person.alias))
      const afterState = Array.isArray(afterOutput) ? afterOutput[0] : afterOutput
      ssResults.push({ alias: person.alias, precheck: beforeState, editable: true, submitted, dateAsked, ssRegisteredWageUi: wageUi, ss_enrolled_ui_before: uiBefore, ss_enrolled_ui_after_reload: afterUi, persisted: afterState, result: afterUi === true && afterState.ss_enrolled === true ? 'PASS' : 'FAIL' })
      log(`C01 U-133 E-2 ${person.alias} — guarded SELECT first; ${submitted ? 'set ss_enrolled through the UI' : 'reused already-enrolled state'}; ss_registered_wage remains ${afterState.ss_registered_wage ?? 'null'}; enrolment date prompt=${dateAsked}; reload UI=${afterUi}. Verdict: ${afterUi === true && afterState.ss_enrolled === true ? 'PASS' : 'FAIL'}.`)
    }
    await stopTrace(currentContext, ssTrace)
    fs.writeFileSync(path.join(RUN, 'data', 'C01-ss-enrolment.json'), `${JSON.stringify(ssResults, null, 2)}\n`, { mode: 0o600 })
    await currentContext.close()
    currentContext = null

    // U-104: the only payroll writes in this run are the operator's P-2 UI submissions.
    currentContext = await makeContext(browser, 'U-104')
    const payrollPage = await currentContext.newPage()
    await ensureRole(payrollPage, 'U-104')
    const payrollTrace = await startTrace(currentContext, 'C01-p2-versions.zip', 'C01 U-104 P-2 July versions')
    await payrollPage.goto(`${BASE_URL}/payroll/run`, { waitUntil: 'domcontentloaded' })
    await payrollPage.getByRole('button', { name: 'احتساب الرواتب', exact: true }).waitFor({ state: 'visible', timeout: 20000 })
    const preRun = parsedSql('C01-before-runs', PREFLIGHT_SQL)
    const departmentId = preRun.department.id
    const versions = ['audit', 'post_audit', 'payment']
    for (const versionKind of versions) {
      const { periodSelect, option, safeOptions, periodsGet } = await reloadPeriodSelection(payrollPage, departmentId)
      if (!option) {
        const detail = `P-2 July option absent after the periods GET (HTTP ${periodsGet.status}, from=${periodsGet.from}, to=${periodsGet.to}, serverHasQaJuly=${periodsGet.serverQaJulyRows.length > 0}, safe QA options=${JSON.stringify(safeOptions)})`
        log(`C01 — BLOCKED: ${detail}.`)
        const blocked = new Error('July 2026 was not selectable in the P-2 UI')
        blocked.name = 'ProductBlock'
        throw blocked
      }
      await periodSelect.selectOption(option.value)
      const selects = payrollPage.locator('select')
      const versionIndex = await selects.evaluateAll((nodes) => nodes.findIndex((select) => Array.from(select.options).some((option) => ['audit', 'post_audit', 'payment'].includes(option.value))))
      if (versionIndex < 0) throw new Error('P-2 version selector was not found')
      const versionSelect = selects.nth(versionIndex)
      await versionSelect.selectOption(versionKind)
      const existingOutput = readonlySql(`C01-pre-${versionKind}`, versionSql(versionKind))
      const existingRows = JSON.parse(existingOutput || '[]')
      let reused = existingRows.length > 0
      if (!reused) {
        // Read-only check above found no existing version; this is the sole create action for the version.
        await payrollPage.getByRole('button', { name: 'احتساب الرواتب', exact: true }).click()
        await payrollPage.getByText('نتائج التشغيل — لكل موظف', { exact: false }).waitFor({ state: 'visible', timeout: 180000 })
      } else {
        // Reuse through the P-2 run table. Never submit a second run for an existing version.
        await loadRunFromTable(payrollPage, versionKind)
      }
      await payrollPage.getByText('نتائج التشغيل — لكل موظف', { exact: false }).waitFor({ state: 'visible', timeout: 180000 })
      const resultText = await payrollPage.locator('main').innerText()
      const hasQaSlips = people.every((person) => resultText.includes(person.alias))
      await saveScreenshot(payrollPage, `C01-${versionKind}-results.png`)
      const postSql = `SELECT jsonb_pretty(jsonb_build_object('runs',(${versionSql(versionKind)}),'slips',(SELECT COALESCE(jsonb_agg(jsonb_build_object('alias',CASE WHEN p.name_ar LIKE '%QA-E01%' THEN 'QA-E01' WHEN p.name_ar LIKE '%QA-E02%' THEN 'QA-E02' WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' WHEN p.name_ar LIKE '%QA-E04%' THEN 'QA-E04' END,'payslip_id',ps.id,'status',ps.status,'halt_reason',ps.halt_reason,'gross',ps.gross,'deductions',ps.deductions,'net',ps.net,'lines',(SELECT COALESCE(jsonb_agg(jsonb_build_object('line_type',pl.line_type,'hour_class',pl.hour_class,'quantity_seconds',pl.quantity_seconds,'unit_rate',pl.unit_rate,'exact_amount',pl.exact_amount,'amount',pl.amount,'payable',pl.payable,'rule_id',pl.rule_id,'trace_id',pl.trace_id) ORDER BY pl.sequence),'[]'::jsonb) FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY p.name_ar),'[]'::jsonb) FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN payroll_run pr ON pr.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07' AND pr.version_kind='${versionKind}')));`
      const dbText = readonlySql(`C01-after-${versionKind}`, postSql)
      const verify = JSON.parse(dbText)
      const runRows = verify.runs || []
      const row = Array.isArray(runRows) ? runRows[0] : runRows
      const persistedSlips = verify.slips || []
      const status = row?.status ?? 'UNVERIFIED'
      runResults.push({ versionKind, reused, julyOption: option.label, periodsGet, resultVisible: hasQaSlips, status, run: row, payslips: persistedSlips })
      log(`C01 U-104 P-2 ${versionKind} — July selector=${option.label}; ${reused ? 'reused existing UI run after guarded SELECT' : 'submitted through UI after guarded zero-run SELECT'}; persisted status=${status}; QA alias slips visible=${hasQaSlips}. Verdict: ${hasQaSlips && ['completed','halted','frozen'].includes(status) ? 'PASS' : 'UNVERIFIED'}.`)
      if (!hasQaSlips || !['completed','halted','frozen'].includes(status)) throw new Error(`P-2 ${versionKind} did not finish with visible QA slips`)
      // Reload proves persistence; reselect the same period and reopen its run row.
      await payrollPage.reload({ waitUntil: 'domcontentloaded' })
      const reloaded = await reloadPeriodSelection(payrollPage, departmentId)
      if (!reloaded.option) throw new Error('July disappeared from P-2 after reload')
      await reloaded.periodSelect.selectOption(reloaded.option.value)
      await loadRunFromTable(payrollPage, versionKind)
      await saveScreenshot(payrollPage, `C01-${versionKind}-after-reload.png`)
    }
    await stopTrace(currentContext, payrollTrace)
    fs.writeFileSync(path.join(RUN, 'data', 'C01-results.json'), `${JSON.stringify({ stage: 'C01', julyReachable: true, monthWindow: { from: '2026-07', to: '2026-09' }, otAuthorizationGateFrom: preRun.ot_authorization_gate_from, ss: ssResults, versions: runResults }, null, 2)}\n`, { mode: 0o600 })
    log('C01 completion — U-133 SS inputs saved through E-2 where editable; U-104 created or reused July audit, post_audit and payment versions through P-2; no P-11 action has been performed.')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown harness error'
    if (error instanceof Error && error.name === 'ProductBlock') {
      log(`C01 — BLOCKED: ${message}; no payroll submit occurred after the UI option check.`)
    } else {
      log(`C01 — HARNESS-RETRY: ${message}; no non-UI API/SQL business write occurred.`)
    }
    throw error
  } finally {
    if (currentContext) await currentContext.close().catch(() => {})
    await browser.close()
  }
}

main().catch((error) => {
  process.stderr.write(`C01 harness stopped: ${error instanceof Error ? error.message : 'unknown error'}\n`)
  process.exitCode = 1
})
