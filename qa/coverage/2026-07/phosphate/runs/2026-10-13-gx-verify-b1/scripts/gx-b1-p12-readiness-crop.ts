import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { p12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('P-12 crop requires guarded QB1 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const readiness = await p12.readRunReadiness(page, { person: 'موظف اختبار E40', month: '2026-07' }, { config, evidence: 'none' })
  await page.addStyleTag({ content: `[data-testid="p12-person"] { position: relative !important; } [data-testid="p12-person"]::after { content: "" !important; position: absolute !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; background: #111827 !important; }` })
  const screenshot = path.join(config.runDir, 'screenshots/gx-b1-p12-july-readiness-masked.png')
  mkdirSync(path.dirname(screenshot), { recursive: true })
  await page.screenshot({ path: screenshot, clip: { x: 0, y: 65, width: 1190, height: 760 } })
  const metadata = {
    actor: 'U-104',
    alias: 'E40',
    period: '2026-07',
    readiness,
    screenshot: 'screenshots/gx-b1-p12-july-readiness-masked.png',
    capture: { method: 'Playwright page screenshot viewport clip', x: 0, y: 65, width: 1190, height: 760, identityMask: 'overlay on entire [data-testid="p12-person"] picker', sidebarExcluded: true },
  }
  writeFileSync(path.join(config.runDir, 'data/gx-b1-p12-readiness-masked-screenshot.json'), `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`Captured masked P-12 readiness crop; visible=${readiness.readinessVisible}; assemblyEnabled=${readiness.assembleEnabled}; settlementEnabled=${readiness.settleEnabled}.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
