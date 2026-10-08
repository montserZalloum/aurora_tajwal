import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { c1, t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('C-1 external approval requires the guarded R04b database.')
const key = { date: '2026-07-04', month: '2026-07', department: 'QA Phosphate R04 Operations' }
const stateSql = `SELECT json_build_object('database',current_database(),'sheetId',ds.id,'sheetStatus',ds.status,
  'clientSigned',ds.client_signed_by IS NOT NULL,'clientSignedAt',ds.client_signed_at,
  'instanceState',ai.state,'currentStation',ai.current_station_id,'completedAt',ai.completed_at,
  'actionCount',(SELECT count(*) FROM approval_action a WHERE a.instance_id=ai.id),
  'actions',(SELECT json_agg(json_build_object('stationRole',r.code,'external',ast.is_external,'decision',a.decision,'carried',a.carried,'at',a.at) ORDER BY a.at) FROM approval_action a JOIN approval_station ast ON ast.id=a.station_id JOIN role r ON r.id=ast.role_id WHERE a.instance_id=ai.id))
 FROM daily_sheet ds JOIN site s ON s.id=ds.site_id JOIN department d ON d.id=ds.department_id
 JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
 WHERE s.code='QA-PHX-R04-S1' AND d.code='QA-PHX-R04-D1' AND ds.sheet_date=DATE '${key.date}'`

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const beforeRaw = readonlyQuery(stateSql, { name: 'r04-c1-external-before', config }).result.trim()
  if (!beforeRaw) throw new Error('C-1 approval before-state read-back was empty.')
  const before = JSON.parse(beforeRaw) as { instanceState: string; clientSigned: boolean; actionCount: number }
  const page = await loginAs(context, 'U-171', config, 'external')
  const sheets = await c1.readClientSheets(page, { date: key.date, department: key.department }, { config, evidence: 'shot', evidenceKey: 'R04-C1-external-pending-sheet' })
  let approval: { status: number; json: unknown } | null = null
  if (before.instanceState !== 'completed') {
    const match = sheets.rows.filter((row) => row.text.includes('04/07/2026'))
    if (match.length !== 1) throw new Error(`U-171 C-1 expected one pending July 4 sheet; found ${match.length}.`)
    approval = await c1.approveSheet(page, { ...key, route: 'final' }, { config, evidence: 'full', evidenceKey: 'R04-C1-external-approval' })
    if (approval.status < 200 || approval.status >= 300) throw new Error(`C-1 external approval returned HTTP ${approval.status}.`)
  }
  const readbackRaw = readonlyQuery(stateSql, { name: 'r04-c1-external-completed-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('C-1 external completed read-back was empty.')
  const readback = JSON.parse(readbackRaw) as { database: string; sheetStatus: string; clientSigned: boolean; clientSignedAt: string | null; instanceState: string; currentStation: string | null; completedAt: string | null; actionCount: number; actions: unknown[] }
  if (readback.database !== config.expectedDb || readback.instanceState !== 'completed' || readback.currentStation !== null
    || !readback.completedAt || readback.actionCount < 3) {
    throw new Error(`C-1 did not complete the external-required sheet: ${readbackRaw}`)
  }
  const preparerContext = await createContext(browser, { config, userId: 'U-112' })
  let strip: unknown
  try { strip = await t2.readApprovalStrip(await loginAs(preparerContext, 'U-112', config), { date: key.date, site: 'QA Phosphate R04 Site', department: key.department }, { config, evidence: 'shot', evidenceKey: 'R04-T2-completed-approval-strip' }) }
  finally { await closeContext(preparerContext) }
  const evidence = {
    database: config.expectedDb, actor: 'U-171/external_client_rep', key, listedSheetsAfterAction: sheets.count,
    approval: approval?.json ?? { alreadyCompletedBeforeVerifier: true }, strip,
    readback,
    workflowCompletionUsesApprovalInstance: true,
    legacyClientSignedProjection: { value: readback.clientSigned, status: readback.sheetStatus, note: 'Approval service completes approval_instance; it does not set daily_sheet.client_signed_by/client_signed_at for routed approvals.' },
  }
  await writeFile(path.join(runDir, 'data/c1-external-approval.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
