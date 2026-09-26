// C04R — orchestrator evidence capture (Codex lane unavailable after a 401 auth failure).
// One UI action only: U-133 presses «اعتماد الإقفال» on QA-PHX-D1 / 2026-07 and the harness
// records the server's answer. Everything else is read-only. Guard first, as every stage.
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
const DEPT = '01M3CRGXNHA5NKZX0BTBS059P0'

const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(' ', 'T') + '+03:00'
const log = (line) => fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`)

const guard = spawnSync(path.join(RUN, 'scripts/qa-run.sh'), ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8' })
const ok = (guard.stdout || '').match(/^DB guard OK: .*$/m)?.[0]
if (guard.status !== 0 || !ok) { console.error('guard failed'); process.exit(1) }
log(`C04R orchestrator approval-evidence preflight — ${ok}`)

const browser = await chromium.launch({ headless: true, executablePath: CHROME })
const context = await browser.newContext({ storageState: path.join(HARNESS, 'auth/U-133.json'), viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Amman' })
await context.tracing.start({ screenshots: true, snapshots: true })
const page = await context.newPage()
const out = { role: 'U-133 hr', url: `/payroll/close?department=${DEPT}&period=2026-07` }
await page.goto(`${BASE_URL}${out.url}`, { waitUntil: 'networkidle' })
await page.getByRole('button', { name: 'اعتماد الإقفال' }).waitFor({ timeout: 20000 })
out.approveEnabled = await page.getByRole('button', { name: 'اعتماد الإقفال' }).isEnabled()
await page.screenshot({ path: path.join(RUN, 'screenshots/C04R-U133-before-approve.png'), fullPage: true })
const respP = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/payroll\/periods\/[^/]+\/approve/.test(r.url()), { timeout: 20000 })
await page.getByRole('button', { name: 'اعتماد الإقفال' }).click()
// a confirm dialog may precede the POST
const confirm = page.getByRole('button', { name: /تأكيد|اعتماد/ }).last()
try { const r = await Promise.race([respP, (async () => { await page.waitForTimeout(1500); if (await confirm.isVisible()) await confirm.click(); return respP })()]); var resp = await r } catch (e) { out.responseError = String(e).slice(0, 200) }
if (resp) {
  out.status = resp.status()
  try { const body = await resp.json(); out.code = body.code ?? body.error?.code; out.messageAr = body.messageAr ?? body.error?.messageAr ?? body.message; out.details = body.details ?? body.error?.details } catch {}
}
await page.waitForTimeout(1500)
out.calloutText = (await page.locator('text=تعذّر اعتماد الإقفال').locator('..').innerText().catch(() => null))?.slice(0, 400) ?? null
await page.screenshot({ path: path.join(RUN, 'screenshots/C04R-U133-approve-result.png'), fullPage: true })
await page.reload({ waitUntil: 'networkidle' })
await page.screenshot({ path: path.join(RUN, 'screenshots/C04R-U133-after-reload.png'), fullPage: true })
await context.tracing.stop({ path: path.join(RUN, 'traces/C04R-U133-approve.zip') })
await browser.close()
fs.writeFileSync(path.join(RUN, 'data/C04R-approval-evidence.json'), JSON.stringify(out, null, 2))
log(`C04R — U-133 pressed «اعتماد الإقفال» on QA-PHX-D1 2026-07: HTTP ${out.status ?? 'n/a'} ${out.code ?? ''} «${out.messageAr ?? out.calloutText ?? out.responseError ?? ''}». Evidence: screenshots/C04R-U133-*.png, traces/C04R-U133-approve.zip, data/C04R-approval-evidence.json. Run by the orchestrator (Codex lane down, 401).`)
console.log(JSON.stringify(out, null, 2))
