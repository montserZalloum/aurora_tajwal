import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type Action = { login: string; decision: string }
type Sheet = { date: string; id: string; status: string; instanceState: string | null; actions: Action[] }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 sheet approval requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  stage1aSetupReadback: { organization: { client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } } }
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-daily-sheet-readiness.json'), 'utf8')) as {
  database: string; outcomes: Array<{ date: string; result: string; readiness?: { blockers: unknown[] } }>
  readback: { database: string; count: number; sheets: Array<{ date: string; status: string }> }
}
const scope = world.stage1aSetupReadback.organization
const { client, site, department } = scope
const expectedActions: Action[] = [
  { login: 'QA-SHUT0405-SUPERVISOR', decision: 'submit' },
  { login: 'QA-SHUT0405-DEPARTMENT-HEAD', decision: 'approve' },
  { login: 'QA-SHUT0405-HR', decision: 'approve' },
  { login: 'QA-SHUT0405-CLIENT', decision: 'approve' },
]
if (readiness.database !== config.expectedDb || readiness.readback.database !== config.expectedDb
  || readiness.readback.count !== 35 || readiness.outcomes.length !== 35) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 approval requires 35 verified daily sheets: ${JSON.stringify(readiness.readback)}.`)
}
const esc = (value: string) => value.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'sheets',COALESCE(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,'instanceState',ai.state,
      'actions',COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
        FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id
        WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json)) ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
`, { name: 'stage2-shut0405-sheet-approval-preflight', config })
const preflight = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Sheet[] }
if (preflight.database !== config.expectedDb || preflight.count !== 35 || preflight.sheets.length !== 35) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 approval preflight expected 35 sheets: ${JSON.stringify({ count: preflight.count })}.`)
}
for (const sheet of preflight.sheets) {
  const source = readiness.outcomes.find(row => row.date === sheet.date)
  if (!source || sheet.actions.length || sheet.status !== 'open' || sheet.instanceState) {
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
  const supervisor = await pageFor('QA-SHUT0405-SUPERVISOR')
  const head = await pageFor('QA-SHUT0405-DEPARTMENT-HEAD')
  const hr = await pageFor('QA-SHUT0405-HR')
  const clientRep = await pageFor('QA-SHUT0405-CLIENT', true)
  for (const [index, source] of readiness.outcomes.entries()) {
    const date = source.date
    if (source.result !== 'READY') {
      outcomes.push({ date, result: source.result, blockers: source.readiness?.blockers.length ?? null,
        reason: 'T-2 readiness was not clear; no approval action was issued.' })
      continue
    }
    const outcome: Record<string, unknown> = { date, site: site.name, department: department.name }
    try {
      outcome.supervisor = summary(await t2.signAndSend(supervisor, { date, site: site.name, department: department.name, route: 'final' },
        actionsIssued === 0 ? { config, evidence: 'shot', evidenceKey: 'stage2-t2-shut0405-first-sheet-submitted' } : { config }))
      actionsIssued += 1
      outcome.departmentHead = summary(await t16.approve(head, { date, client: client.name, site: site.name, department: department.name, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.hr = summary(await t16.approve(hr, { date, client: client.name, site: site.name, department: department.name, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.client = summary(await c1.approveSheet(clientRep, { date, department: department.name,
        departmentId: department.id, route: 'final' }, actionsIssued === 3 ? { config, evidence: 'shot', evidenceKey: 'stage2-c1-shut0405-first-sheet-approved' } : { config }))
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
  SELECT COALESCE(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,'instanceState',ai.state,
    'actions',COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json))
    ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
`, { name: 'stage2-shut0405-sheet-approval-final-readback', config })
const finalStates = JSON.parse(finalRaw.result.trim()) as Sheet[]
const eligibleDates = readiness.outcomes.filter(row => row.result === 'READY').map(row => row.date)
const blockedDates = readiness.outcomes.filter(row => row.result !== 'READY').map(row => row.date)
const mismatches = finalStates.filter(sheet => {
  const shouldComplete = eligibleDates.includes(sheet.date) && outcomes.some(row => row.date === sheet.date && row.result === 'APPROVED')
  return shouldComplete ? sheet.actions.length !== expectedActions.length || sheet.instanceState !== 'completed'
    || expectedActions.some((action, index) => sheet.actions[index]?.login !== action.login || sheet.actions[index]?.decision !== action.decision)
    : blockedDates.includes(sheet.date) ? sheet.actions.length !== 0 || Boolean(sheet.instanceState)
      : sheet.actions.some(action => !expectedActions.some(expected => expected.login === action.login && expected.decision === action.decision))
})
const report = { database: config.expectedDb, actors: expectedActions.map(row => row.login),
  ownership: 'Scoped supervisor → department head → legal-entity HR → external client representative; every action used its own account.',
  totalSheets: finalStates.length, ready: eligibleDates.length, blockedByReadiness: blockedDates.length, actionsIssued, failure, mismatches,
  approved: outcomes.filter(row => row.result === 'APPROVED').length, outcomes, finalStates, sqlEvidence: [raw.path, finalRaw.path] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-sheet-approvals.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totalSheets: report.totalSheets, ready: report.ready,
  blockedByReadiness: report.blockedByReadiness, approved: report.approved, actionsIssued, failure, mismatches,
  statusCounts: finalStates.reduce((counts, row) => ({ ...counts, [row.status]: (counts[row.status] ?? 0) + 1 }), {} as Record<string, number>),
  sqlEvidence: report.sqlEvidence })}\n`)
if (report.totalSheets !== 35 || report.approved + report.blockedByReadiness !== 35 || failure || mismatches.length) {
  throw new HarnessError('DATABASE', `SHUT0405 sheet approval readback mismatch: ${JSON.stringify({ failure, count: report.totalSheets, mismatches })}.`)
}
