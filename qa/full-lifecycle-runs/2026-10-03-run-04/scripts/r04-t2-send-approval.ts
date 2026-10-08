import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('T-2 sign requires the guarded R04b database.')
const key = { date: '2026-07-04', site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }
const roleLabels = readonlyQuery(
  `SELECT json_build_object('projectManager',(SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id JOIN client c ON c.id=ac.scope_ref WHERE ac.scope_kind='client' AND c.code='CL-02' AND ac.valid_to IS NULL AND r.code='project_manager' ORDER BY ast.sequence LIMIT 1),
    'externalRep',(SELECT r.name_ar FROM approval_chain ac JOIN approval_station ast ON ast.chain_id=ac.id JOIN role r ON r.id=ast.role_id JOIN client c ON c.id=ac.scope_ref WHERE ac.scope_kind='client' AND c.code='CL-02' AND ac.valid_to IS NULL AND r.code='external_client_rep' ORDER BY ast.sequence LIMIT 1))`,
  { name: 'r04-t2-approval-role-labels', config },
).result.trim()
const roles = JSON.parse(roleLabels) as { projectManager: string; externalRep: string }
if (!roles.projectManager || !roles.externalRep) throw new Error(`R04 approval chain has no project/external labels: ${roleLabels}`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const sent = await t2.signAndSend(page, { ...key, route: [roles.projectManager] }, {
    config, evidence: 'full', evidenceKey: 'R04-T2-sign-and-send-approval',
  })
  if (sent.status < 200 || sent.status >= 300) throw new Error(`T-2 sign returned HTTP ${sent.status}.`)
  const readback = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'sheetId',ds.id,'sheetStatus',ds.status,
      'instanceState',ai.state,'currentStation',r.code,'actionCount',(SELECT count(*) FROM approval_action a WHERE a.instance_id=ai.id),
      'completedAt',ai.completed_at)
     FROM daily_sheet ds JOIN site s ON s.id=ds.site_id JOIN department d ON d.id=ds.department_id
     JOIN approval_instance ai ON ai.daily_sheet_id=ds.id LEFT JOIN approval_station ast ON ast.id=ai.current_station_id LEFT JOIN role r ON r.id=ast.role_id
     WHERE s.code='QA-PHX-R04-S1' AND d.code='QA-PHX-R04-D1' AND ds.sheet_date=DATE '${key.date}'`,
    { name: 'r04-t2-sign-approval-readback', config },
  ).result.trim()
  if (!readback) throw new Error('T-2 sign SQL read-back was empty.')
  const state = JSON.parse(readback) as { database: string; sheetId: string; sheetStatus: string; instanceState: string; currentStation: string | null; actionCount: number; completedAt: string | null }
  if (state.database !== config.expectedDb || state.currentStation !== 'project_manager' || state.actionCount < 1 || state.completedAt) {
    throw new Error(`T-2 did not hand the open approval to U-140/project_manager as expected: ${readback}`)
  }
  const evidence = { database: config.expectedDb, actor: 'U-112/site_supervisor', key, route: [roles.projectManager], nextRequiredOwner: roles.externalRep, response: sent.json, readback: state }
  await writeFile(path.join(runDir, 'data/t2-approval-send.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
