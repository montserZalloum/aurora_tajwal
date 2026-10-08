import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04c') throw new Error('July T-2 routing refuses a non-R04b database.')
const runFile = `${config.runDir}/data/r04c-t2-month-approval-routing.json`
const dates = [
  '2026-07-01','2026-07-02','2026-07-03','2026-07-05','2026-07-06','2026-07-07','2026-07-08','2026-07-09','2026-07-10','2026-07-11',
  '2026-07-12','2026-07-13','2026-07-14','2026-07-15','2026-07-16','2026-07-17','2026-07-18','2026-07-19','2026-07-20','2026-07-21',
  '2026-07-22','2026-07-23','2026-07-24','2026-07-25','2026-07-26','2026-07-27','2026-07-28','2026-07-30','2026-07-31',
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const roleLabels = readonlyQuery(
    `SELECT json_build_object('projectManager',(SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id JOIN client c ON c.id=ac.scope_ref WHERE ac.scope_kind='client' AND c.code='CL-02' AND ac.valid_to IS NULL AND r.code='project_manager' ORDER BY ast.sequence LIMIT 1))`,
    { name: 'r04-t2-month-approval-role-label', config },
  ).result.trim()
  const roles = JSON.parse(roleLabels) as { projectManager: string }
  if (!roles.projectManager) throw new Error(`R04 active chain has no project-manager station: ${roleLabels}`)
  const page = await loginAs(context, 'U-112', config)
  const decisions: Array<Record<string, unknown>> = []
  for (const [index, date] of dates.entries()) {
    const key = { date, site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }
    const prepared = await t2.materialiseDailySheetFromT2(page, key, { config })
    const evidenceOptions = index === 0 || index === dates.length - 1
      ? { config, evidence: 'shot' as const, evidenceKey: index === 0 ? 'R04C-T2-month-first-sheet-sent' : 'R04C-T2-month-last-sheet-sent' }
      : { config }
    const sent = await t2.signAndSend(page, { ...key, route: [roles.projectManager] }, evidenceOptions)
    if (sent.status < 200 || sent.status >= 300) throw new Error(`T-2 sign/send returned HTTP ${sent.status} for ${date}.`)
    decisions.push({ date, prepared, status: sent.status, response: sent.json })
    const evidence = { database: config.expectedDb, actor: 'U-112/site_supervisor', nextOwner: 'U-140/project_manager', dateCount: dates.length, decisions }
    await writeFile(runFile, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  }
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, actor: 'U-112/site_supervisor', dateCount: dates.length, decisions })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
