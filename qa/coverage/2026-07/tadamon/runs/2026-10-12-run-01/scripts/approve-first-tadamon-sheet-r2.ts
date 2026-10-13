import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_r2' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon r2 first-sheet approval requires the guarded r2 DB and 3570/4743 stack.')
}
const client = 'شركة مناجم الفوسفات الأردنية'
const site = 'تضامن'
const department = 'تضامن'
const date = '2026-07-01'
const key = { date, client, site, department }
const chain = JSON.parse(readonlyQuery(`
  SELECT json_build_object('chain_count', count(DISTINCT ac.id), 'station_count', count(ast.id))::text
  FROM approval_chain ac
  LEFT JOIN approval_station ast ON ast.chain_id=ac.id
  JOIN client c ON c.id=ac.scope_ref
  WHERE c.name_ar='${client}' AND ac.scope_kind='client' AND ac.valid_from='${date}'::date
`, { name: 'stage1-r2-first-sheet-chain-before-sign', config }).result.trim()) as { chain_count: number; station_count: number }
if (chain.chain_count !== 1 || chain.station_count !== 4) {
  throw new HarnessError('DATABASE_GUARD', `The owning-role approval chain must exist before the first sheet is signed: ${JSON.stringify(chain)}`)
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
async function pageFor(userId: string, external = false) {
  const context = await createContext(browser, { config, userId })
  contexts.push(context)
  if (external) {
    const password = process.env.SEED_DEFAULT_PASSWORD
    if (!password) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the client representative.')
    process.env.SEED_DEFAULT_PASSWORD = `${password}-TADAMON`
    try { return await loginAs(context, userId, config, 'external') }
    finally { process.env.SEED_DEFAULT_PASSWORD = password }
  }
  return loginAs(context, userId, config)
}
const outcomes: Array<Record<string, unknown>> = []
try {
  const preparer = await pageFor('U-121')
  outcomes.push({ role: 'site supervisor / preparer', actor: 'U-121', action: await t2.signAndSend(preparer, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-t2-sheet-submitted-july-01' }) })

  const departmentHead = await pageFor('U-112')
  outcomes.push({ role: 'department head', actor: 'U-112', action: await t16.approve(departmentHead, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-t16-dept-head-approved-july-01' }) })

  const hr = await pageFor('U-133')
  outcomes.push({ role: 'HR', actor: 'U-133', action: await t16.approve(hr, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-t16-hr-approved-july-01' }) })

  const clientRep = await pageFor('qa-tadamon-clientrep', true)
  outcomes.push({ role: 'client representative', actor: 'qa-tadamon-clientrep', action: await c1.approveSheet(clientRep, { ...key, route: 'final' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-c1-client-approved-july-01' }) })
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const readback = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'sheet', (SELECT json_build_object(
      'id', ds.id, 'status', ds.status, 'signed_at', ds.client_signed_at,
      'supervisor', supervisor.login, 'client_signer', client_actor.login,
      'approval_state', ai.state
    ) FROM daily_sheet ds
      LEFT JOIN user_account supervisor ON supervisor.id=ds.supervisor_signed_by
      LEFT JOIN user_account client_actor ON client_actor.id=ds.client_signed_by
      LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
      WHERE c.name_ar='${client}' AND s.name_ar='${site}' AND d.name_ar='${department}' AND ds.sheet_date='${date}'::date),
    'actions', COALESCE((SELECT json_agg(json_build_object('actor',u.login,'decision',aa.decision,'at',aa.at) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account u ON u.id=aa.actor_id
      WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=(SELECT ds.id FROM daily_sheet ds
        JOIN department d ON d.id=ds.department_id JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
        WHERE c.name_ar='${client}' AND s.name_ar='${site}' AND d.name_ar='${department}' AND ds.sheet_date='${date}'::date)), '[]'::json)
  )::text
`, { name: 'stage1-r2-first-sheet-approval-readback', config })
const result = JSON.parse(readback.result) as { database: string; sheet: { status?: string; approval_state?: string } | null; actions: Array<Record<string, unknown>> }
if (result.database !== config.expectedDb || result.sheet?.status !== 'supervisor_signed' || result.sheet?.approval_state !== 'completed' || result.actions.length !== 4) {
  throw new HarnessError('DATABASE_GUARD', `The July 1 sheet did not complete all four owning-role approvals: ${JSON.stringify(result)}`)
}
const report = { database: result.database, date, chainBeforeSign: chain, outcomes, readback: result, sqlEvidence: readback.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-first-sheet-approval.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, date, chainBeforeSign: chain, status: result.sheet?.status, approvalState: result.sheet?.approval_state, stageCount: result.actions.length })}\n`)
