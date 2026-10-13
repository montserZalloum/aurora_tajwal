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
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC daily-sheet approvals require the guarded working DB and 3580/4753 stack.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'data/world-setup-readback.json'), 'utf8')) as { clientRepresentative: { login: string } }
const client = 'شركة مناجم الفوسفات الأردنية'
const scopes = [
  { site: 'الأبيض', department: 'Belt JPMC' },
  { site: 'الشيدية', department: 'Belt JPMC' },
]
type Action = { login: string; decision: string }
type SheetState = {
  date: string
  site: string
  department: string
  departmentId: string
  sheetId: string
  status: string
  instanceState: string | null
  currentStationId: string | null
  actions: Action[]
}
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'count', count(*)::int,
    'sheets', COALESCE(json_agg(json_build_object(
      'date', to_char(ds.sheet_date,'YYYY-MM-DD'),
      'site', s.name_ar,
      'department', d.name_ar,
      'departmentId', d.id,
      'sheetId', ds.id,
      'status', ds.status,
      'instanceState', ai.state,
      'currentStationId', ai.current_station_id,
      'actions', COALESCE((
        SELECT json_agg(json_build_object('login',actor.login,'decision',aa.decision) ORDER BY aa.at)
          FROM approval_action aa JOIN user_account actor ON actor.id=aa.actor_id
         WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id
      ), '[]'::json)
    ) ORDER BY s.name_ar, ds.sheet_date), '[]'::json)
  )::text
  FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
  JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE c.name_ar='${client}' AND s.name_ar IN ('الأبيض','الشيدية')
    AND d.name_ar='Belt JPMC' AND ds.sheet_date >= DATE '2026-07-01'
    AND ds.sheet_date < DATE '2026-08-01'
`, { name: 'stage1-jpmc-sheet-approval-preflight', config }).result.trim()) as { count: number; sheets: SheetState[] }
if (preflight.count !== 62 || preflight.sheets.length !== 62) {
  throw new HarnessError('CONFIGURATION', `JPMC approval resume requires exactly 62 July sheets; got ${preflight.count}/${preflight.sheets.length}.`)
}
const expectedActions: Action[] = [
  { login: 'U-121', decision: 'submit' },
  { login: 'U-112', decision: 'approve' },
  { login: 'U-133', decision: 'approve' },
  { login: world.clientRepresentative.login, decision: 'approve' },
]
for (const sheet of preflight.sheets) {
  const expected = expectedActions.slice(0, sheet.actions.length)
  if (sheet.actions.length > expectedActions.length || sheet.actions.some((action, index) => action.login !== expected[index]?.login || action.decision !== expected[index]?.decision)) {
    throw new HarnessError('CONFIGURATION', `JPMC sheet ${sheet.date}/${sheet.site} has an unexpected approval history: ${JSON.stringify(sheet.actions)}.`)
  }
  if (sheet.actions.length && !sheet.instanceState) throw new HarnessError('CONFIGURATION', `JPMC sheet ${sheet.date}/${sheet.site} has approval actions without a current instance.`)
  if (!sheet.actions.length && sheet.status !== 'open') throw new HarnessError('CONFIGURATION', `JPMC sheet ${sheet.date}/${sheet.site} is ${sheet.status} without the expected approval chain.`)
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
      if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic JPMC client representative.')
      process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-JPMC`
      try {
        page = await loginAs(context, userId, config, 'external')
      } finally {
        process.env.SEED_DEFAULT_PASSWORD = originalPassword
      }
    } else {
      page = await loginAs(context, userId, config)
    }
    pages.set(userId, page)
  }
  return page
}
function summary(value: unknown) {
  const result = value as { status?: number; json?: { subject?: { status?: string; current_station_id?: string | null }; moved_to_station?: { id?: string } | null } }
  return {
    httpStatus: result.status ?? null,
    subjectStatus: result.json?.subject?.status ?? null,
    currentStationId: result.json?.subject?.current_station_id ?? result.json?.moved_to_station?.id ?? null,
  }
}
function hasAction(sheet: SheetState, actor: string, decision: string): boolean {
  return sheet.actions.some((action) => action.login === actor && action.decision === decision)
}

const outcomes: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
let actionsIssued = 0
try {
  const preparer = await pageFor('U-121')
  const departmentHead = await pageFor('U-112')
  const hr = await pageFor('U-133')
  const clientRep = await pageFor(world.clientRepresentative.login, true)
  outer: for (const scope of scopes) {
    for (let day = 1; day <= 31; day += 1) {
      const date = `2026-07-${String(day).padStart(2, '0')}`
      const sheet = preflight.sheets.find((row) => row.date === date && row.site === scope.site)
      if (!sheet) throw new HarnessError('CONFIGURATION', `Approval preflight did not include ${date}/${scope.site}.`)
      const key = { date, client, ...scope }
      const outcome: Record<string, unknown> = { date, site: scope.site, department: scope.department, departmentId: sheet.departmentId }
      try {
        if (!hasAction(sheet, 'U-121', 'submit')) {
          const submit = await t2.signAndSend(preparer, { ...scope, date, route: 'final' }, {
            config,
            evidence: day === 1 ? 'shot' : 'none',
            evidenceKey: day === 1 ? `stage1-t2-jpmc-sheet-sent-${scope.site === 'الأبيض' ? 'jpmc' : 'shadeeh'}` : undefined,
          })
          outcome.preparer = summary(submit)
          sheet.actions.push({ login: 'U-121', decision: 'submit' })
          actionsIssued += 1
        } else outcome.preparer = { skipped: 'already submitted' }

        if (!hasAction(sheet, 'U-112', 'approve')) {
          const approveDepartmentHead = await t16.approve(departmentHead, { ...key, route: 'final' }, { config })
          outcome.departmentHead = summary(approveDepartmentHead)
          sheet.actions.push({ login: 'U-112', decision: 'approve' })
          actionsIssued += 1
        } else outcome.departmentHead = { skipped: 'already approved' }

        if (!hasAction(sheet, 'U-133', 'approve')) {
          const approveHr = await t16.approve(hr, { ...key, route: 'final' }, { config })
          outcome.hr = summary(approveHr)
          sheet.actions.push({ login: 'U-133', decision: 'approve' })
          actionsIssued += 1
        } else outcome.hr = { skipped: 'already approved' }

        if (!hasAction(sheet, world.clientRepresentative.login, 'approve')) {
          const approveClient = await c1.approveSheet(clientRep, { ...key, departmentId: sheet.departmentId, route: 'final' }, {
            config,
            evidence: day === 1 ? 'shot' : 'none',
            evidenceKey: day === 1 ? `stage1-c1-jpmc-sheet-approved-${scope.site === 'الأبيض' ? 'jpmc' : 'shadeeh'}` : undefined,
          })
          outcome.clientRepresentative = summary(approveClient)
          sheet.actions.push({ login: world.clientRepresentative.login, decision: 'approve' })
          actionsIssued += 1
        } else outcome.clientRepresentative = { skipped: 'already approved' }
        outcomes.push(outcome)
      } catch (error) {
        failure = {
          date,
          site: scope.site,
          department: scope.department,
          departmentId: sheet.departmentId,
          completedSteps: sheet.actions,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
          message: error instanceof Error ? error.message : String(error),
        }
        break outer
      }
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const readback = readonlyQuery(`
  WITH jpmc_sheets AS (
    SELECT ds.id, ds.status
      FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
     WHERE c.name_ar='${client}' AND s.name_ar IN ('الأبيض','الشيدية')
       AND d.name_ar='Belt JPMC' AND ds.sheet_date >= DATE '2026-07-01'
       AND ds.sheet_date < DATE '2026-08-01'
  ), summary AS (
    SELECT 'daily_sheet_status' AS category, status AS item, count(*)::int AS count
      FROM jpmc_sheets GROUP BY status
    UNION ALL
    SELECT 'approval_instance_state', ai.state, count(*)::int
      FROM approval_instance ai JOIN jpmc_sheets ds ON ds.id=ai.daily_sheet_id
     GROUP BY ai.state
    UNION ALL
    SELECT 'approval_actor_decision', actor.login || ':' || aa.decision, count(*)::int
      FROM approval_action aa JOIN jpmc_sheets ds ON ds.id=aa.subject_ref
      JOIN user_account actor ON actor.id=aa.actor_id
     WHERE aa.subject_kind='daily_sheet'
     GROUP BY actor.login, aa.decision
  ) SELECT category, item, count FROM summary ORDER BY category,item
`, { name: 'stage1-jpmc-sheet-approval-readback', config })
const clientApprovals = readonlyQuery(`
  SELECT count(DISTINCT ds.id)::int
    FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
    JOIN approval_action aa ON aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id
    JOIN user_account actor ON actor.id=aa.actor_id
   WHERE c.name_ar='${client}' AND s.name_ar IN ('الأبيض','الشيدية') AND d.name_ar='Belt JPMC'
     AND ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
     AND actor.login='${world.clientRepresentative.login}' AND aa.decision='approve'
`, { name: 'stage1-jpmc-client-approval-count', config })
const report = {
  database: config.expectedDb,
  actors: ['U-121/site supervisor / field preparer', 'U-112/department head', 'U-133/HR', `${world.clientRepresentative.login}/client representative`],
  sheetsFoundForResume: preflight.count,
  initialState: preflight.sheets.map(({ date, site, departmentId, status, instanceState, currentStationId, actions }) => ({ date, site, departmentId, status, instanceState, currentStationId, actions })),
  sheetsProcessed: outcomes.length,
  actionsIssued,
  failure,
  outcomes,
  readback: readback.result,
  externalClientApprovals: Number(clientApprovals.result.trim()),
  sqlEvidence: [readback.path, clientApprovals.path],
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-jpmc-sheet-approvals.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sheetsFoundForResume: report.sheetsFoundForResume, sheetsProcessed: report.sheetsProcessed, actionsIssued: report.actionsIssued, failure: report.failure, externalClientApprovals: report.externalClientApprovals, readback: report.readback, sqlEvidence: report.sqlEvidence })}\n`)
if (failure || outcomes.length !== 62 || report.externalClientApprovals !== 62) throw new Error(`JPMC approval chain stopped after ${outcomes.length}/62 sheets; inspect the saved approval readback.`)
