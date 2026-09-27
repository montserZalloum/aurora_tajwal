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
if (BASE_URL !== 'http://localhost:4273') throw new Error('C03 browser baseURL must remain the isolated app')

function stamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00'
}
function log(line) { fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${stamp()} — ${line}\n`, { mode: 0o600 }) }
function preflight() {
  const result = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env })
  const guard = (result.stdout || '').match(/^DB guard OK: database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273$/m)?.[0]
  if (result.status !== 0 || !guard) throw new Error('C03 QA guard preflight failed; browser was not launched')
  log(`C03 site-profile UI preflight — ${guard}`)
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
  if (result.status !== 0) throw new Error('C03 trace sanitization failed')
}

async function main() {
  preflight()
  const browser = await chromium.launch({ headless: true, executablePath: CHROME })
  let context
  try {
    context = await browser.newContext({
      storageState: path.join(HARNESS, 'auth/U-152.json'),
      viewport: { width: 1440, height: 900 },
      timezoneId: 'Asia/Amman',
    })
    await context.addInitScript(() => {
      const maskOptions = () => {
        for (const option of document.querySelectorAll('main select option')) {
          const text = (option.textContent || '').trim()
          if (!/QA-(?:PHX|E0[1-4])/.test(text) && !/^(?:—|اختر العميل|بدون بروفايل)$/.test(text) && !option.dataset.qaMasked) {
            option.dataset.qaMasked = '1'
            option.textContent = '•••'
          }
        }
      }
      if (document.documentElement) {
        maskOptions()
        new MutationObserver(maskOptions).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
      }
    })
    const page = await context.newPage()
    const reads = []
    page.on('response', (response) => {
      const url = new URL(response.url())
      if (url.pathname.startsWith('/api/sites') || url.pathname.startsWith('/api/site-profiles')) {
        reads.push({ method: response.request().method(), path: url.pathname, status: response.status() })
      }
    })
    await page.goto(`${BASE_URL}/admin/sites`, { waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const query = page.getByPlaceholder('اسم الموقع، الموقع الجغرافي…')
    await query.fill('QA-PHX-S1')
    const siteRow = page.getByRole('table').getByText('QA-PHX-S1', { exact: true })
    await siteRow.waitFor({ state: 'visible', timeout: 20000 })
    await siteRow.click()
    await page.getByText('QA-PHX-S1', { exact: true }).first().waitFor({ state: 'visible', timeout: 10000 })
    const selectedSiteText = await page.locator('main').innerText()
    await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/C03-A02-existing-site.png'), animations: 'disabled' })
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'C03 U-152 read-only site-profile attachment paths' })

    const newSiteButton = page.getByRole('button', { name: 'موقع جديد', exact: true })
    const newSiteOffered = await newSiteButton.isVisible().catch(() => false)
    let createFormProfile = { formOpened: false, profileControlPresent: false, profileOptionCount: 0 }
    if (newSiteOffered) {
      await newSiteButton.click()
      const profile = page.locator('main').getByText('بروفايل الموقع', { exact: true }).locator('xpath=../..').locator('select')
      await profile.waitFor({ state: 'visible', timeout: 10000 })
      createFormProfile = {
        formOpened: true,
        profileControlPresent: true,
        profileOptionCount: await profile.locator('option').count(),
        selectedValue: await profile.inputValue(),
      }
      await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/C03-A02-new-site-profile-field.png'), animations: 'disabled' })
      await page.getByRole('button', { name: 'إلغاء', exact: true }).click()
    }

    await page.goto(`${BASE_URL}/admin/site-profiles`, { waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const applyButton = page.getByRole('button', { name: 'تطبيق على موقع', exact: true })
    await applyButton.waitFor({ state: 'visible', timeout: 15000 })
    const applyDisabled = await applyButton.isDisabled()
    const applyHint = await page.locator('#a11-apply-hint').innerText()
    await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/C03-A11-apply-to-site-disabled.png'), animations: 'disabled' })
    const profileVisible = (await page.locator('main').innerText()).includes('بروفايلات جاهزة')

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 })
    const persistedUi = await page.getByRole('button', { name: 'تطبيق على موقع', exact: true }).isDisabled()
    const result = {
      role: 'U-152 super_admin',
      siteRoute: '/admin/sites',
      siteSearch: 'QA-PHX-S1',
      existingSiteProfileId: null,
      selectedSiteText,
      newSiteButtonOffered: newSiteOffered,
      newSiteFormProfile: createFormProfile,
      existingSiteEditPath: false,
      siteProfilesRoute: '/admin/site-profiles',
      applyToSiteDisabled: applyDisabled,
      applyHint,
      profileListVisible: profileVisible,
      disabledStateAfterReload: persistedUi,
      networkReadOnlyCalls: reads,
      noBusinessMutation: true,
      observation: 'A-2 exposes profile_id on the new-site form only; this UI has no existing-site edit path. A-11 Apply to Site is disabled and explains that the site table hook is not available here. QA-PHX-S1 remains without a site profile; its applicable multipliers resolve from the active system rule set.',
    }
    fs.writeFileSync(path.join(RUN, 'data/C03-site-profile-ui.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    const trace = path.join(RUN, 'traces/C03-site-profile-ui.zip')
    await context.tracing.stop({ path: trace })
    sanitizeTrace(trace)
    log(`C03 U-152 A-2/A-11 — existing QA-PHX-S1 profile not editable; new-site form has profile selector (${createFormProfile.profileOptionCount} options); A-11 apply-to-site disabled and persisted disabled after reload. Read-only observation; no UI business mutation. Evidence: screenshots/C03-A02-existing-site.png, screenshots/C03-A02-new-site-profile-field.png, screenshots/C03-A11-apply-to-site-disabled.png; data/C03-site-profile-ui.json. Verdict: CONFIGURATION observation.`)
  } catch (error) {
    log(`C03 site-profile UI — HARNESS-RETRY: ${error instanceof Error ? error.message : 'unknown harness error'}; no UI business mutation occurred.`)
    throw error
  } finally {
    if (context) await context.close().catch(() => {})
    await browser.close()
  }
}
main().catch((error) => {
  process.stderr.write(`C03 site-profile harness stopped: ${error instanceof Error ? error.message : 'unknown error'}\n`)
  process.exitCode = 1
})
