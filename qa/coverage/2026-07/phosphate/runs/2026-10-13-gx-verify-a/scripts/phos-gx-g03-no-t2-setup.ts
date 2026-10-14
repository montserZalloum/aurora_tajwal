import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a14 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_no_t2') throw new Error('G-03 no-T2 setup requires its guarded disposable clone.')
const client = 'شركة مناجم الفوسفات الأردنية'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const before = await a14.openClientChain(page, client, { config })
  const temporaryRole = await a14.editStationInPlace(page, {
    client, station: 'رئيس القسم', change: { role: 'مدير الموقع' },
  }, { config })
  const hrToDepartmentHead = await a14.editStationInPlace(page, {
    client, station: 'الموارد البشرية', change: { role: 'رئيس القسم' },
  }, { config })
  const siteManagerToHr = await a14.editStationInPlace(page, {
    client, station: 'مدير الموقع', change: { role: 'الموارد البشرية' },
  }, { config })
  const after = await a14.openClientChain(page, client, { config })
  const safe = {
    database: config.expectedDb,
    actor: 'U-140',
    setup: 'DERIVED chain order in a separate clone; U-140 is the active project-manager A-14 owner. U-133 remains HR-only and has no T-2 permission. Main chain unchanged.',
    before: { versionCount: before.versions.length, selected: before.selected.length > 0 },
    updates: [temporaryRole.status, hrToDepartmentHead.status, siteManagerToHr.status],
    after: { versionCount: after.versions.length, selected: after.selected.length > 0 },
    effectiveOrder: ['preparer', 'hr', 'department_head', 'client_representative'],
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-no-t2-chain-setup.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
