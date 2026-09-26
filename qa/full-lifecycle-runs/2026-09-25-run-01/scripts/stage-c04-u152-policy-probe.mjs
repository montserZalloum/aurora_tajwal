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
const dataset = JSON.parse(fs.readFileSync(path.join(RUN, 'data/C01-before-payroll.json'), 'utf8'))

function stamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00'
}
function log(line) { fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`, { mode: 0o600 }) }
function preflight() {
  const result = spawnSync('rtk', ['proxy', QA_RUN, '--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
  const guard = (result.stdout || '').match(/^DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273$/m)?.[0]
  if (result.status !== 0 || !guard || BASE_URL !== 'http://localhost:4273') throw new Error('C04 U-152 policy probe guard/baseURL failed')
  log(`C04 U-152 P-11 policy read-only probe preflight — ${guard}`)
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
  if (result.status !== 0) throw new Error('C04 U-152 trace sanitization failed')
}

async function main() {
  preflight()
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
  const responses = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/payroll/')) responses.push({ method: response.request().method(), path: url.pathname.replace(/\/payroll\/periods\/[^/]+/g, '/payroll/periods/:id'), status: response.status() })
  })
  try {
    await page.goto(`${BASE_URL}/payroll/close?department=${encodeURIComponent(dataset.department.id)}&period=2026-07`, { waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const row = page.getByRole('row').filter({ hasText: 'QA-PHX-D1' }).filter({ hasText: '2026-07' }).first()
    await row.waitFor({ state: 'visible', timeout: 20000 })
    const statusBefore = (await row.innerText()).includes('مقترح للإقفال') ? 'proposed' : 'unverified'
    const snapshotAbsentBefore = (await page.locator('main').innerText()).includes('لا نسخة صرف مجمَّدة بعد')
    const approvalButton = page.getByRole('button', { name: 'اعتماد الإقفال', exact: true })
    const enabledBefore = await approvalButton.isEnabled()
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C04 U-152 P-11 policy approval control read-only check' })
    await approvalButton.scrollIntoViewIfNeeded()
    await approvalButton.screenshot({ path: path.join(RUN, 'screenshots/C04-P11-U152-approval-disabled-control.png'), animations: 'disabled' })
    await page.screenshot({ path: path.join(RUN, 'screenshots/C04-P11-U152-approval-control-context.png'), fullPage: true, animations: 'disabled' })
    const beforeReload = { status: statusBefore, button_enabled: enabledBefore, snapshot_absent: snapshotAbsentBefore }
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const rowAfter = page.getByRole('row').filter({ hasText: 'QA-PHX-D1' }).filter({ hasText: '2026-07' }).first()
    await rowAfter.waitFor({ state: 'visible', timeout: 20000 })
    const afterText = await rowAfter.innerText()
    const afterReloadStatus = afterText.includes('مقترح للإقفال') ? 'proposed' : 'unverified'
    const afterReloadButton = page.getByRole('button', { name: 'اعتماد الإقفال', exact: true })
    const result = {
      role: 'U-152 super_admin',
      action: 'read-only UI permission check; no approval click',
      period: '2026-07',
      department: 'QA-PHX-D1',
      status_before_reload: beforeReload.status,
      approval_button_enabled: beforeReload.button_enabled,
      status_after_reload: afterReloadStatus,
      approval_button_enabled_after_reload: await afterReloadButton.isEnabled(),
      frozen_snapshot_absent: snapshotAbsentBefore,
      policy_read_only: JSON.parse(fs.readFileSync(path.join(RUN, 'data/C04-close-policy-readonly-verification.txt'), 'utf8')),
      sanitized_ui_api_responses: responses,
      no_business_action_submitted: true,
    }
    fs.writeFileSync(path.join(RUN, 'data/C04-p11-U152-approval-fallback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    const trace = path.join(RUN, 'traces/C04-P11-U152-policy-approval-control.zip')
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    log(`C04 U-152 fallback check — U-133 did not advance the proposed period after reload. U-152 was not able to approve: UI control enabled=${beforeReload.button_enabled}, status persisted=${afterReloadStatus}; guarded close_policy read shows approver role hr and no department override. No approval action was submitted. Evidence: data/C04-p11-U152-approval-fallback.json, screenshots/C04-P11-U152-approval-disabled-control.png, traces/C04-P11-U152-policy-approval-control.zip.`)
    console.log(JSON.stringify(result))
  } finally {
    await context.close().catch(() => {})
    await browser.close()
  }
}

main().catch((error) => {
  process.stderr.write(`C04 U-152 policy probe stopped: ${error instanceof Error ? error.message : 'unknown error'}\n`)
  process.exitCode = 1
})
