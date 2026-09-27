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
if (guard.status !== 0) throw new Error('guard preflight failed')
const line = (guard.stdout || '').match(/^DB guard OK:.*$/m)?.[0] || 'DB guard line unavailable'
fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${new Date().toISOString()} — C01 login inspect — ${line}\n`, { mode: 0o600 })
const browser = await chromium.launch({ headless: true, executablePath: CHROME })
try {
  const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-133.json'), viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(5000)
  const state = await page.evaluate(() => ({
    pathname: location.pathname,
    title: document.title,
    forms: document.querySelectorAll('form').length,
    selects: Array.from(document.querySelectorAll('select')).map((select) => Array.from(select.options).map((option) => option.value)),
    headings: Array.from(document.querySelectorAll('h1,h2')).map((node) => (node.textContent || '').trim()).slice(0, 5),
    buttonLabels: Array.from(document.querySelectorAll('button')).map((node) => (node.textContent || '').trim()).filter(Boolean).slice(0, 8),
  }))
  await page.screenshot({ path: path.join(RUN, 'screenshots/C01-login-diagnostic.png'), animations: 'disabled' })
  process.stdout.write(`${JSON.stringify(state)}\n`)
  await context.close()
} finally {
  await browser.close()
}
