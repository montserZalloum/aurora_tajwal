import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO daily-sheet approvals require the guarded working DB and 3590/4763 stack.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  scope: { client: { name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
}
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/world-setup-readback.json'), 'utf8')) as {
  representative: { login: string; accepted: boolean }
}
const preparation = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage3-cemo-daily-sheet-preparation.json'), 'utf8')) as {
  outcomes: Array<{ date: string; result: string; message?: string }>
}
if (!setup.representative?.login || !setup.representative.accepted) throw new HarnessError('CONFIGURATION', 'Accepted CEMO external representative is missing from stage-1 readback.')
const client = world.scope.client.name
const site = world.scope.site.name
const department = world.scope.department.name
const siteId = world.scope.site.id
const departmentId = world.scope.department.id
const prepared = new Map(preparation.outcomes.map(row => [row.date, row]))
if (prepared.size !== 31) throw new HarnessError('CONFIGURATION', `Expected preparation outcomes for 31 July dates; found ${prepared.size}.`)

type Action = { login: string; decision: string }
type SheetState = { date: string; id: string; status: string; instanceState?: string | null; actions: Action[] }
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(), 'count', count(*)::int,
    'sheets', COALESCE(json_agg(json_build_object(
      'date', to_char(ds.sheet_date,'YYYY-MM-DD'), 'id', ds.id, 'status', ds.status,
      'actions', COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
        FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id
        WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id), '[]'::json)
    ) ORDER BY ds.sheet_date), '[]'::json)
  )::text
  FROM daily_sheet ds
  WHERE ds.site_id='${siteId.replaceAll("'", "''")}' AND ds.department_id='${departmentId.replaceAll("'", "''")}'
    AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
`, { name: 'stage3-cemo-sheet-approval-preflight', config }).result.trim()) as { database: string; count: number; sheets: SheetState[] }
if (preflight.database !== config.expectedDb || preflight.count !== 31 || preflight.sheets.length !== 31) {
  throw new HarnessError('CONFIGURATION', `CEMO approval preflight expected 31 daily sheets; got ${preflight.database} ${preflight.count}/${preflight.sheets.length}.`)
}
const expectedActions: Action[] = [
  { login: 'U-121', decision: 'submit' },
  { login: 'U-112', decision: 'approve' },
  { login: 'U-133', decision: 'approve' },
  { login: setup.representative.login, decision: 'approve' },
]
for (const sheet of preflight.sheets) {
  const outcome = prepared.get(sheet.date)
  if (!outcome) throw new HarnessError('CONFIGURATION', `CEMO preparation omitted ${sheet.date}.`)
  const expected = outcome.result === 'PASS' ? expectedActions : []
  if (sheet.actions.length > expected.length || sheet.actions.some((action, index) => action.login !== expected[index]?.login || action.decision !== expected[index]?.decision)) {
    throw new HarnessError('CONFIGURATION', `CEMO sheet ${sheet.date} has an action history not matching the preparation readback: ${JSON.stringify(sheet.actions)}.`)
  }
  if (outcome.result === 'BLOCKED' && sheet.actions.length) throw new HarnessError('CONFIGURATION', `Blocked CEMO sheet ${sheet.date} unexpectedly has approval actions.`)
  if (!sheet.actions.length && sheet.status !== 'open') throw new HarnessError('CONFIGURATION', `CEMO sheet ${sheet.date} is ${sheet.status} without the expected approval chain.`)
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(userId: string, external = false) {
  let page = pages.get(userId)
  if (!page) {
    const context = await createContext(browser, { config, userId })
    contexts.push(context)
    if (external) {
      const originalPassword = process.env.SEED_DEFAULT_PASSWORD
      if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic CEMO client representative.')
      process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-CEMO`
      try { page = await loginAs(context, userId, config, 'external') }
      finally { process.env.SEED_DEFAULT_PASSWORD = originalPassword }
    } else page = await loginAs(context, userId, config)
    pages.set(userId, page)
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
  const preparer = await pageFor('U-121')
  const departmentHead = await pageFor('U-112')
  const hr = await pageFor('U-133')
  const clientRep = await pageFor(setup.representative.login, true)
  outer: for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    const sheet = preflight.sheets.find(row => row.date === date)
    const source = prepared.get(date)
    if (!sheet || !source) throw new HarnessError('CONFIGURATION', `CEMO approval inputs do not include ${date}.`)
    if (source.result === 'BLOCKED') {
      outcomes.push({ date, result: 'BLOCKED', readiness: source.message, reason: 'T-2 readiness retained the source queue items; no approval action was issued.' })
      continue
    }
    const outcome: Record<string, unknown> = { date, site, department, departmentId }
    const hasAction = (actor: string, decision: string) => sheet.actions.some(action => action.login === actor && action.decision === decision)
    try {
      if (!hasAction('U-121', 'submit')) {
        outcome.preparer = summary(await t2.signAndSend(preparer, { ...{ date, site, department }, route: 'final' }, {
          config, evidence: day === 1 ? 'shot' : 'none', evidenceKey: day === 1 ? 'stage3-t2-cemo-sheet-submitted-july-01' : undefined,
        }))
        sheet.actions.push({ login: 'U-121', decision: 'submit' }); actionsIssued += 1
      } else outcome.preparer = { skipped: 'already submitted' }

      if (!hasAction('U-112', 'approve')) {
        outcome.departmentHead = summary(await t16.approve(departmentHead, { date, client, site, department, route: 'final' }, { config }))
        sheet.actions.push({ login: 'U-112', decision: 'approve' }); actionsIssued += 1
      } else outcome.departmentHead = { skipped: 'already approved' }

      if (!hasAction('U-133', 'approve')) {
        outcome.hr = summary(await t16.approve(hr, { date, client, site, department, route: 'final' }, { config }))
        sheet.actions.push({ login: 'U-133', decision: 'approve' }); actionsIssued += 1
      } else outcome.hr = { skipped: 'already approved' }

      if (!hasAction(setup.representative.login, 'approve')) {
        outcome.clientRepresentative = summary(await c1.approveSheet(clientRep, { date, client, site, department, departmentId, route: 'final' }, {
          config, evidence: day === 1 ? 'shot' : 'none', evidenceKey: day === 1 ? 'stage3-c1-cemo-sheet-approved-july-01' : undefined,
        }))
        sheet.actions.push({ login: setup.representative.login, decision: 'approve' }); actionsIssued += 1
      } else outcome.clientRepresentative = { skipped: 'already approved' }
      outcome.result = 'APPROVED'
      outcomes.push(outcome)
    } catch (error) {
      failure = { date, site, department, completedActions: sheet.actions, errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error) }
      outcomes.push({ ...outcome, result: 'FAILED', failure })
      break outer
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const readback = readonlyQuery(`
  WITH cemo_sheets AS (
    SELECT ds.id, to_char(ds.sheet_date,'YYYY-MM-DD') AS date, ds.status
    FROM daily_sheet ds WHERE ds.site_id='${siteId.replaceAll("'", "''")}' AND ds.department_id='${departmentId.replaceAll("'", "''")}'
      AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
  ), summary AS (
    SELECT 'sheet_status' AS category, status AS item, count(*)::int AS count FROM cemo_sheets GROUP BY status
    UNION ALL
    SELECT 'approval_actor_decision', actor.login || ':' || aa.decision, count(*)::int
      FROM approval_action aa JOIN cemo_sheets ds ON ds.id=aa.subject_ref JOIN user_account actor ON actor.id=aa.actor_id
     WHERE aa.subject_kind='daily_sheet' GROUP BY actor.login, aa.decision
  ) SELECT category,item,count FROM summary ORDER BY category,item
`, { name: 'stage3-cemo-sheet-approval-readback', config })
const finalStates = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',to_char(ds.sheet_date,'YYYY-MM-DD'),'id',ds.id,'status',ds.status,'instanceState',ai.state,
    'actions',COALESCE((SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json)) ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id='${siteId.replaceAll("'", "''")}' AND ds.department_id='${departmentId.replaceAll("'", "''")}'
    AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
`, { name: 'stage3-cemo-sheet-approval-final-states', config }).result.trim()) as Array<SheetState & { date: string }>
const approvedDates = preparation.outcomes.filter(row => row.result === 'PASS').map(row => row.date)
const blockedDates = preparation.outcomes.filter(row => row.result === 'BLOCKED').map(row => row.date)
const actionMismatches = finalStates.filter(sheet => {
  const shouldApprove = approvedDates.includes(sheet.date)
  return shouldApprove ? sheet.actions.length !== expectedActions.length || sheet.instanceState !== 'completed'
    : blockedDates.includes(sheet.date) ? sheet.actions.length !== 0 || Boolean(sheet.instanceState) : true
})
const report = {
  database: config.expectedDb,
  actors: ['U-121/site supervisor/preparer', 'U-112/department head', 'U-133/HR', `${setup.representative.login}/external client representative`],
  totalSheets: finalStates.length, sheetsEligible: approvedDates.length, sheetsBlockedByReadiness: blockedDates.length,
  approvalInstanceStates: [...new Set(finalStates.map(sheet => sheet.instanceState ?? 'none'))],
  blockedDates: preparation.outcomes.filter(row => row.result === 'BLOCKED').map(row => ({ date: row.date, message: row.message })),
  actionsIssued, failure, actionMismatches, outcomes, readback: readback.result, finalStates,
  sqlEvidence: [readback.path],
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cemo-sheet-approvals.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totalSheets: report.totalSheets, sheetsEligible: report.sheetsEligible,
  sheetsBlockedByReadiness: report.sheetsBlockedByReadiness, actionsIssued, failure, actionMismatches, readback: report.readback, sqlEvidence: report.sqlEvidence })}\n`)
if (failure || report.totalSheets !== 31 || report.sheetsEligible !== approvedDates.length
  || report.sheetsBlockedByReadiness !== blockedDates.length || actionMismatches.length) {
  throw new Error(`CEMO sheet chain did not match this attempt's T-2 readiness: total=${report.totalSheets}, eligible=${report.sheetsEligible}/${approvedDates.length}, blocked=${report.sheetsBlockedByReadiness}/${blockedDates.length}, failure=${Boolean(failure)}, mismatches=${actionMismatches.length}.`)
}
