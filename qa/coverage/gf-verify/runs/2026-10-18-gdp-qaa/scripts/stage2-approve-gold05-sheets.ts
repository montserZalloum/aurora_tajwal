import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

type Action = { login: string; decision: string }
type Sheet = { date: string; id: string; status: string; instanceState?: string | null; actions: Action[] }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 sheet approval requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
}
const prep = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-daily-sheet-preparation.json'), 'utf8')) as {
  outcomes: Array<{ date: string; result: string; message?: string }>
}
const { client, site, department } = world.scope
const clientName = client.nameAr
const siteName = site.nameAr
const departmentName = department.nameAr
const expectedActions: Action[] = [
  { login: 'QA-GOLD05-SUPERVISOR', decision: 'submit' },
  { login: 'QA-GOLD05-DEPARTMENT-HEAD', decision: 'approve' },
  { login: 'QA-GOLD05-HR', decision: 'approve' },
  { login: 'QA-GOLD05-CLIENT', decision: 'approve' },
]
const esc = (value: string) => value.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'sheets',COALESCE(json_agg(json_build_object('date',to_char(ds.sheet_date,'YYYY-MM-DD'),'id',ds.id,'status',ds.status,
      'actions',COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
        FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id
        WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json)) ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds WHERE ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
`, { name: 'stage2-gold05-sheet-approval-preflight', config })
const preflight = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Sheet[] }
if (preflight.database !== config.expectedDb || preflight.count !== 31 || preflight.sheets.length !== 31 || prep.outcomes.length !== 31) {
  throw new HarnessError('CONFIGURATION', `GOLD05 sheet approval preflight expected 31 May sheets: ${JSON.stringify({ preflight: preflight.count, outcomes: prep.outcomes.length })}.`)
}
for (const sheet of preflight.sheets) {
  const source = prep.outcomes.find(row => row.date === sheet.date)
  if (!source || sheet.actions.length || (source.result === 'BLOCKED' && sheet.status !== 'open')) {
    throw new HarnessError('CONFIGURATION', `Unexpected prior approval state for ${sheet.date}: ${JSON.stringify({ source, sheet })}.`)
  }
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(login: string, external = false) {
  let page = pages.get(login)
  if (!page) {
    const context = await createContext(browser, { config, userId: login })
    contexts.push(context)
    page = await loginAs(context, login, config, external ? 'external' : 'staff')
    pages.set(login, page)
  }
  return page
}
function summary(value: unknown) {
  const result = value as { status?: number; json?: { subject?: { status?: string; current_station_id?: string | null }; moved_to_station?: { id?: string } | null } }
  return { httpStatus: result.status ?? null, subjectStatus: result.json?.subject?.status ?? null,
    currentStationId: result.json?.subject?.current_station_id ?? result.json?.moved_to_station?.id ?? null }
}
const outcomes: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
let actionsIssued = 0
try {
  const supervisor = await pageFor('QA-GOLD05-SUPERVISOR')
  const head = await pageFor('QA-GOLD05-DEPARTMENT-HEAD')
  const hr = await pageFor('QA-GOLD05-HR')
  const clientRep = await pageFor('QA-GOLD05-CLIENT', true)
  for (const [index, source] of prep.outcomes.entries()) {
    const date = source.date
    if (source.result === 'BLOCKED') {
      outcomes.push({ date, result: 'BLOCKED', readiness: source.message, reason: 'T-2 readiness remained unresolved; no approval action was issued.' })
      continue
    }
    const outcome: Record<string, unknown> = { date, site: siteName, department: departmentName }
    try {
      outcome.supervisor = summary(await t2.signAndSend(supervisor, { date, site: siteName, department: departmentName, route: 'final' }, { config }))
      if (index === 0) await saveShot(supervisor, 'D01', 'stage2-t2-gold05-first-sheet-submitted')
      actionsIssued += 1
      outcome.departmentHead = summary(await t16.approve(head, { date, client: clientName, site: siteName, department: departmentName, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.hr = summary(await t16.approve(hr, { date, client: clientName, site: siteName, department: departmentName, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.client = summary(await c1.approveSheet(clientRep, { date, client: clientName, site: siteName, department: departmentName,
        departmentId: department.id, route: 'final' }, { config }))
      if (index === 0) await saveShot(clientRep, 'D01', 'stage2-c1-gold05-first-sheet-approved')
      actionsIssued += 1
      outcome.result = 'APPROVED'
      outcomes.push(outcome)
    } catch (error) {
      failure = { date, errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error) }
      outcomes.push({ ...outcome, result: 'FAILED', failure })
      break
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
const finalRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',to_char(ds.sheet_date,'YYYY-MM-DD'),'id',ds.id,'status',ds.status,'instanceState',ai.state,
    'actions',COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json)) ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
`, { name: 'stage2-gold05-sheet-chain-final-readback', config })
const finalStates = JSON.parse(finalRaw.result.trim()) as Sheet[]
const eligibleDates = prep.outcomes.filter(row => row.result === 'PASS').map(row => row.date)
const blockedDates = prep.outcomes.filter(row => row.result === 'BLOCKED').map(row => row.date)
const mismatches = finalStates.filter(sheet => {
  const shouldComplete = eligibleDates.includes(sheet.date)
  return shouldComplete ? sheet.actions.length !== expectedActions.length || sheet.instanceState !== 'completed'
    || expectedActions.some((action, index) => sheet.actions[index]?.login !== action.login || sheet.actions[index]?.decision !== action.decision)
    : blockedDates.includes(sheet.date) ? sheet.actions.length !== 0 || Boolean(sheet.instanceState) : true
})
const report = { database: config.expectedDb, actors: expectedActions.map(row => row.login), ownership: 'Scoped QA-GOLD05 supervisor → department head → HR → external client representative; no super-admin station.',
  totalSheets: finalStates.length, eligible: eligibleDates.length, blockedByReadiness: blockedDates.length, actionsIssued, failure, mismatches, outcomes, finalStates,
  sqlEvidence: [raw.path, finalRaw.path] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-sheet-approvals.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totalSheets: report.totalSheets, eligible: report.eligible,
  blockedByReadiness: report.blockedByReadiness, actionsIssued, failure, mismatches, sqlEvidence: report.sqlEvidence })}\n`)
if (failure || report.totalSheets !== 31 || mismatches.length) throw new HarnessError('DATABASE', `GOLD05 approval chain readback mismatch: ${JSON.stringify({ failure, count: report.totalSheets, mismatches })}.`)
