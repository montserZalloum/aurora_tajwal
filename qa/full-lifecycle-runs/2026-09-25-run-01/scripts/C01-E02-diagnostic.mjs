import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire('/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/package.json')
const { chromium } = require('playwright-core')
const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-25-run-01'
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness'
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh')
const BASE_URL = 'http://localhost:4273'
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
const guard = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
if (guard.status !== 0 || !(guard.stdout || '').includes('DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273')) throw new Error('guard preflight failed')
fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${new Date().toISOString()} — C01 E-2 selector diagnosis — DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273\n`, { mode: 0o600 })
const data = JSON.parse(fs.readFileSync(path.join(RUN, 'data', 'C01-before-payroll.json'), 'utf8'))
const person = data.contracts.find((row) => row.alias === 'QA-E01')
if (!person) throw new Error('QA-E01 contract not in guarded preflight')
const browser = await chromium.launch({ headless: true, executablePath: CHROME })
try {
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-133.json'), viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' })
  const page = await context.newPage()
  await page.goto(`${BASE_URL}/employee/file?id=${encodeURIComponent(person.person_id)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('main').getByText('QA-E01', { exact: false }).first().waitFor({ state: 'visible', timeout: 20000 })
  await page.getByText('الضمان والامتثال', { exact: true }).click()
  await page.waitForTimeout(1000)
  const state = await page.evaluate(() => ({
    pathname: location.pathname,
    title: document.title,
    saveButtons: Array.from(document.querySelectorAll('button')).map((button) => ({ text: (button.textContent || '').trim(), disabled: button.disabled, visible: Boolean(button.getClientRects().length) })).filter((button) => /حفظ|تسجيل/.test(button.text)),
    ssCheckboxes: Array.from(document.querySelectorAll('input[type=checkbox]')).map((input) => ({ checked: input.checked, disabled: input.disabled, label: input.closest('label')?.textContent?.trim() || input.parentElement?.textContent?.trim() || '' })),
    mainVisible: Boolean(document.querySelector('main')?.getClientRects().length),
  }))
  await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots', 'C01-E02-diagnostic.png'), animations: 'disabled' })
  fs.writeFileSync(path.join(RUN, 'data', 'C01-E02-diagnostic.json'), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(state)}\n`)
  await context.close()
} finally {
  await browser.close()
}
