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
const guard = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
if (guard.status !== 0 || !(guard.stdout || '').includes('DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273')) throw new Error('guard preflight failed')
fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${new Date().toISOString()} — C01 P-2 period diagnostic — DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273\n`, { mode: 0o600 })
const baseline = JSON.parse(fs.readFileSync(path.join(RUN, 'data', 'C01-before-payroll.json'), 'utf8'))
const departmentId = baseline.department.id
const contextMask = (safeRole) => {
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
    for (const option of document.querySelectorAll('select option')) {
      const text = (option.textContent || '').trim()
      const safe = /^(?:—|اختر|شهري|شفتات|يوميات|مقطوع|active|probation|archived|suspended|monthly|hourly|daily|fixed|نعم|لا|ذكر|أنثى|تدقيق|ما بعد التدقيق|الصرف)$/i.test(text)
      if (!/QA-(?:PHX|E0[1-4])/.test(text) && !safe && !option.dataset.qaMasked) {
        option.dataset.qaMasked = '1'
        option.textContent = '•••'
      }
    }
  }
  if (document.documentElement) {
    mask()
    new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  }
}
const browser = await chromium.launch({ headless: true, executablePath: CHROME })
try {
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-104.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  await context.addInitScript(contextMask, 'U-104')
  const page = await context.newPage()
  const responsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/payroll/periods') && response.request().method() === 'GET'
  }, { timeout: 30000 })
  await page.goto(`${BASE_URL}/payroll/run`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'احتساب الرواتب', exact: true }).waitFor({ state: 'visible', timeout: 20000 })
  const response = await responsePromise
  const payload = await response.json()
  await page.waitForTimeout(750)
  const serverRows = Array.isArray(payload.rows) ? payload.rows : []
  const targetRows = serverRows.filter((row) => row.department_id === departmentId && row.year_month === '2026-07')
  const rendered = await page.locator('select').evaluateAll((nodes) => nodes.flatMap((select) => Array.from(select.options).map((option) => ({ value: option.value, label: option.textContent?.trim() || '' }))))
  const targetValue = `${departmentId}|2026-07`
  const result = {
    route: new URL(page.url()).pathname,
    periodsGetStatus: response.status(),
    periodsGetRange: { from: new URL(response.url()).searchParams.get('from'), to: new URL(response.url()).searchParams.get('to') },
    serverRowCount: serverRows.length,
    serverHasQaJuly: targetRows.length > 0,
    serverQaJuly: targetRows.map((row) => ({ year_month: row.year_month, status: row.status, hasAccountingPeriod: Boolean(row.accounting_period_id) })),
    renderedHasQaJuly: rendered.some((row) => row.value === targetValue),
    renderedQaJulyLabels: rendered.filter((row) => row.value === targetValue).map((row) => row.label),
    renderedQaJulyValueCount: rendered.filter((row) => row.value.startsWith(`${departmentId}|2026-07`)).length,
  }
  await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots', 'C01-P2-period-picker-diagnostic.png'), animations: 'disabled' })
  fs.writeFileSync(path.join(RUN, 'data', 'C01-P2-period-diagnostic.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
  await context.close()
} finally {
  await browser.close()
}
