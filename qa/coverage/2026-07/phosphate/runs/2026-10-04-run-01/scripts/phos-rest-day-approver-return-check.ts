import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Rest-day approver return check refuses a non-Phosphate QA database.')

const sheets = [
  { alias: 'E04', date: '2026-07-03' }, { alias: 'E18', date: '2026-07-06' },
  { alias: 'E18', date: '2026-07-07' }, { alias: 'E04', date: '2026-07-10' },
  { alias: 'E04', date: '2026-07-17' }, { alias: 'E18', date: '2026-07-20' },
  { alias: 'E18', date: '2026-07-21' }, { alias: 'E04', date: '2026-07-24' },
  { alias: 'E12', date: '2026-07-28' }, { alias: 'E12', date: '2026-07-29' },
  { alias: 'E12', date: '2026-07-30' }, { alias: 'E12', date: '2026-07-31' },
]
const actors = [
  { id: 'U-121', role: 'site_supervisor_preparer' },
  { id: 'U-112', role: 'department_head' },
  { id: 'U-133', role: 'hr' },
]
const client = 'شركة مناجم الفوسفات الأردنية'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const contexts = await Promise.all(actors.map(({ id }) => createContext(browser, { config, userId: id })))
const pages = await Promise.all(contexts.map((context, index) => loginAs(context, actors[index]!.id, config)))
const reads: Array<Record<string, unknown>> = []

try {
  for (const sheet of sheets) {
    const dateLabel = `${sheet.date.slice(8, 10)}/${sheet.date.slice(5, 7)}/${sheet.date.slice(0, 4)}`
    for (let index = 0; index < actors.length; index += 1) {
      const actor = actors[index]!
      const page = pages[index]!
      const inbox = await t16.readInbox(page, { client, site, department, from: sheet.date, to: sheet.date }, { config })
      const rows = [
        ...inbox.returned.map((row) => ({ state: 'returned', row })),
        ...inbox.pending.map((row) => ({ state: 'pending', row })),
      ].filter(({ row }) => row.date === dateLabel && (row.department ?? '').includes(department))
      reads.push({
        alias: sheet.alias,
        date: sheet.date,
        role: actor.role,
        returnedCount: inbox.returnedCount,
        pendingCount: inbox.pendingCount,
        matchingRows: rows.map(({ state, row }) => ({ state, station: row.station ?? '' })),
      })
    }
  }
  const safe = {
    screen: 'T-16',
    source: 'read-only inbox checks with shared t16.readInbox; only alias/date/role/state/station persisted',
    distinctDepartmentDateSheets: sheets.map(({ alias, date }) => ({ alias, date, departmentCode: 'PHOSPHATE' })),
    owningActors: actors.map(({ role }) => role),
    reads,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/rest-day-approver-return-check.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  const available = reads.filter((row) => Array.isArray(row.matchingRows) && row.matchingRows.length > 0)
  process.stdout.write(`${JSON.stringify({ checked: reads.length, sheets: sheets.length, actionableSheetRoleChecks: available.length, actionable: available })}\n`)
} finally {
  await Promise.all(contexts.map((context) => closeContext(context)))
  await browser.close()
}
