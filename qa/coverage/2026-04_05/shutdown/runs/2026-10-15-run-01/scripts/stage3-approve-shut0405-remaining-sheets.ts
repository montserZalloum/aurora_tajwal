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
  throw new HarnessError('CONFIGURATION', 'SHUT0405 remaining-sheet approvals require the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  stage1aSetupReadback: { organization: { legalEntity: { id: string }; client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } } }
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-shut0405-daily-sheet-readiness.json'), 'utf8')) as {
  database: string; unsignedDates: string[]; outcomes: Array<{ date: string; result: string; readiness?: { blockers: unknown[] } }>
  readback: { database: string; sheets: Sheet[] }
}
const { legalEntity, client, site, department } = world.stage1aSetupReadback.organization
const dates = readiness.unsignedDates
const expectedActions: Action[] = [
  { login: 'QA-SHUT0405-SUPERVISOR', decision: 'submit' },
  { login: 'QA-SHUT0405-DEPARTMENT-HEAD', decision: 'approve' },
  { login: 'QA-SHUT0405-HR', decision: 'approve' },
  { login: 'QA-SHUT0405-CLIENT', decision: 'approve' },
]
if (readiness.database !== config.expectedDb || readiness.readback.database !== config.expectedDb || dates.length !== 12
  || dates.some(date => readiness.outcomes.find(row => row.date === date)?.result !== 'READY')) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 approval requires all 12 formerly unsigned dates to pass readiness.')
}
const esc = (value: string) => value.replaceAll("'", "''")
const preflightRaw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,'instanceState',ai.state,
    'actions',coalesce((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json))
    ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.legal_entity_id='${esc(legalEntity.id)}' AND ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
`, { name: 'stage3-shut0405-sheet-approval-preflight', config })
const preflight = JSON.parse(preflightRaw.result.trim()) as Sheet[]
if (preflight.length !== 35 || dates.some(date => {
  const row = preflight.find(sheet => sheet.date === date)
  return !row || row.status !== 'open' || row.instanceState !== null || row.actions.length !== 0
})) throw new HarnessError('DATABASE', 'One or more target sheets already have approval actions or are not open; no approval was submitted.')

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
  for (const [index, date] of dates.entries()) {
    const outcome: Record<string, unknown> = { date, site: site.name, department: department.name }
    try {
      outcome.supervisor = summary(await t2.signAndSend(supervisor, { date, site: site.name, department: department.name, route: 'final' },
        index === 0 ? { config, evidence: 'shot', evidenceKey: 'stage3-t2-first-remaining-sheet-submitted' } : { config }))
      actionsIssued += 1
      outcome.departmentHead = summary(await t16.approve(head, { date, client: client.name, site: site.name, department: department.name, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.hr = summary(await t16.approve(hr, { date, client: client.name, site: site.name, department: department.name, route: 'final' }, { config }))
      actionsIssued += 1
      outcome.client = summary(await c1.approveSheet(clientRep, { date, department: department.name, departmentId: department.id, route: 'final' },
        index === 0 ? { config, evidence: 'shot', evidenceKey: 'stage3-c1-first-remaining-sheet-approved' } : { config }))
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
  SELECT coalesce(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,'instanceState',ai.state,
    'actions',coalesce((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json))
    ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.legal_entity_id='${esc(legalEntity.id)}' AND ds.site_id='${esc(site.id)}' AND ds.department_id='${esc(department.id)}'
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
`, { name: 'stage3-shut0405-sheet-approval-final-readback', config })
const finalStates = JSON.parse(finalRaw.result.trim()) as Sheet[]
const mismatches = finalStates.filter(sheet => sheet.instanceState !== 'completed' || sheet.actions.length !== expectedActions.length
  || expectedActions.some((action, index) => sheet.actions[index]?.login !== action.login || sheet.actions[index]?.decision !== action.decision))
const report = { database: config.expectedDb, actors: expectedActions.map(row => row.login), ownership: 'Scoped supervisor → department head → legal-entity HR → external client representative; each action used its own account.',
  totalSheets: finalStates.length, initiallyCompleted: 23, remainingSubmitted: dates.length, actionsIssued, failure, mismatches,
  outcomes, finalStates, sqlEvidence: [preflightRaw.path, finalRaw.path] }
const outputPath = path.join(runDir, 'data/stage3-sheet-approvals.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, totalSheets: report.totalSheets, newlyApproved: report.remainingSubmitted,
  actionsIssued, failure, mismatches, complete: finalStates.filter(row => row.instanceState === 'completed').length }) + '\n')
if (finalStates.length !== 35 || actionsIssued !== dates.length * 4 || failure || mismatches.length) {
  throw new HarnessError('DATABASE', 'SHUT0405 stage 3 daily sheet approval failed its 35-sheet owning-role readback.')
}
