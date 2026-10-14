import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (!['tajwal_qa_gx_a_g03_dual', 'tajwal_qa_gx_a_g03_no_t2'].includes(config.expectedDb)) {
  throw new Error('G-03 out-of-roster acceptance requires a guarded G-03 clone.')
}
const alias = 'E18'
const date = '2026-07-06'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const blockerKinds = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.map((row) => row && typeof row === 'object' && typeof (row as Record<string, unknown>).kind === 'string' ? String((row as Record<string, unknown>).kind) : 'unknown'))].sort()
  : []
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
try {
  const page = await loginAs(context, 'U-121', config)
  const sheet = await t2.readDailySheet(page, { date, site, department }, { config })
  const matches = sheet.rows.filter((row) => Object.values(row).some((value) => new RegExp(alias).test(String(value))))
  if (matches.length !== 1) throw new Error(`Expected one visible T-2 row for ${alias} on ${date}.`)
  const jobNumber = matches[0]!['الرقم الموحد']?.trim()
  if (!jobNumber) throw new Error(`The T-2 row for ${alias} did not expose its displayed job key.`)
  const before = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
  const accepted = await t2.acceptOutOfRosterViaDailySheet(page, {
    alias, jobNumber, date, siteName: site, departmentName: department,
  }, { config })
  const after = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
  const safe = {
    database: config.expectedDb,
    actor: 'U-121',
    alias,
    date,
    setup: 'Real punch-derived out-of-roster item; accepted through T-2 UI. No punch timestamp or attendance segment changed.',
    before: { blockerKinds: blockerKinds(before.blockers), ready: before.ready },
    acceptance: { httpStatus: accepted.status, acceptedVisible: accepted.acceptedVisible },
    after: { blockerKinds: blockerKinds(after.blockers), ready: after.ready },
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-out-of-roster-acceptance-${config.expectedDb}.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
