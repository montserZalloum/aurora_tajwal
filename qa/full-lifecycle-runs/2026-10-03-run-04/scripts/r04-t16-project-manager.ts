import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('T-16 approval requires the guarded R04b database.')
const key = { date: '2026-07-04', client: 'شركة مناجم الفوسفات الأردنية', site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const inbox = await t16.readInbox(page, { client: key.client, site: key.site, department: key.department, from: key.date, to: key.date }, { config, evidence: 'shot', evidenceKey: 'R04-T16-project-manager-inbox' })
  if (inbox.pendingCount !== 1) throw new Error(`U-140 T-16 expected one pending QA sheet; got ${inbox.pendingCount}.`)
  const opened = await t16.openSheet(page, key, { config, evidence: 'shot', evidenceKey: 'R04-T16-project-manager-sheet' })
  if (!opened.workers.length) throw new Error('U-140 T-16 sheet has no worker rows.')
  const pathText = await t16.readPath(page, key, { config })
  const history = await t16.readHistory(page, key, { config })
  const approval = await t16.approve(page, { ...key, route: 'final' }, { config, evidence: 'full', evidenceKey: 'R04-T16-project-manager-approval' })
  if (approval.status < 200 || approval.status >= 300) throw new Error(`T-16 project-manager approval returned HTTP ${approval.status}.`)
  const readbackRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'sheetId',ds.id,'sheetStatus',ds.status,
      'instanceState',ai.state,'currentStation',r.code,'actionCount',(SELECT count(*) FROM approval_action a WHERE a.instance_id=ai.id),
      'completedAt',ai.completed_at)
     FROM daily_sheet ds JOIN site s ON s.id=ds.site_id JOIN department d ON d.id=ds.department_id
     JOIN approval_instance ai ON ai.daily_sheet_id=ds.id LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
     WHERE s.code='QA-PHX-R04-S1' AND d.code='QA-PHX-R04-D1' AND ds.sheet_date=DATE '${key.date}'`,
    { name: 'r04-t16-project-manager-readback', config },
  ).result.trim()
  if (!readbackRaw) throw new Error('T-16 project-manager read-back was empty.')
  const readback = JSON.parse(readbackRaw) as { database: string; sheetStatus: string; instanceState: string; currentStation: string | null; actionCount: number; completedAt: string | null }
  if (readback.database !== config.expectedDb || readback.currentStation !== 'external_client_rep' || readback.actionCount < 2 || readback.completedAt) {
    throw new Error(`T-16 did not route approval to the external client representative: ${readbackRaw}`)
  }
  const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', key, inbox, workers: opened.workers.length, path: pathText.text, historyEntries: history.entries.length, approval: approval.json, readback }
  await writeFile(path.join(runDir, 'data/t16-project-manager-approval.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
