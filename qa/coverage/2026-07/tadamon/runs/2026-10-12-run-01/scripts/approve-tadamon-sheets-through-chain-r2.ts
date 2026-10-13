import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon sheet approvals require the guarded working DB and 3570/4743 stack.')
}
const client = 'شركة مناجم الفوسفات الأردنية'
const site = 'تضامن'
const department = 'تضامن'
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
      if (!originalPassword) throw new HarnessError('CONFIGURATION', 'Seeded QA password is unavailable for the synthetic client representative.')
      process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}-TADAMON`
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

const outcomes: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
try {
  const preparer = await pageFor('U-121')
  const departmentHead = await pageFor('U-112')
  const hr = await pageFor('U-133')
  const clientRep = await pageFor('qa-tadamon-clientrep', true)
  for (let day = 2; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    const key = { date, client, site, department }
    try {
      const submit = await t2.signAndSend(preparer, { date, site, department, route: 'final' }, { config })
      const approveDepartmentHead = await t16.approve(departmentHead, { ...key, route: 'final' }, { config })
      const approveHr = await t16.approve(hr, { ...key, route: 'final' }, { config })
      const approveClient = await c1.approveSheet(clientRep, { ...key, route: 'final' }, { config })
      outcomes.push({
        date,
        preparer: summary(submit),
        departmentHead: summary(approveDepartmentHead),
        hr: summary(approveHr),
        clientRepresentative: summary(approveClient),
      })
    } catch (error) {
      failure = {
        date,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : String(error),
      }
      break
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  WITH tadamon_sheets AS (
    SELECT ds.id, ds.status
      FROM daily_sheet ds
      JOIN department d ON d.id = ds.department_id
      JOIN site s ON s.id = d.site_id
      JOIN client c ON c.id = s.client_id
     WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية' AND s.name_ar = 'تضامن'
       AND d.name_ar = 'تضامن' AND ds.sheet_date >= DATE '2026-07-01'
       AND ds.sheet_date < DATE '2026-08-01'
  ), summary AS (
    SELECT 'daily_sheet_status' AS category, status AS item, count(*)::int AS count
      FROM tadamon_sheets GROUP BY status
    UNION ALL
    SELECT 'approval_instance_state', ai.state, count(*)::int
      FROM approval_instance ai JOIN tadamon_sheets ds ON ds.id = ai.daily_sheet_id
     GROUP BY ai.state
    UNION ALL
    SELECT 'last_approval_actor_decision', actor.login || ':' || aa.decision, count(*)::int
      FROM approval_action aa
      JOIN tadamon_sheets ds ON ds.id = aa.subject_ref
      JOIN user_account actor ON actor.id = aa.actor_id
     WHERE aa.subject_kind = 'daily_sheet'
     GROUP BY actor.login, aa.decision
  )
  SELECT category, item, count FROM summary ORDER BY category, item
`, { name: 'stage1-r2-all-daily-sheet-approval-readback', config })
const report = {
  database: config.expectedDb,
  actors: ['U-121/site supervisor / field preparer', 'U-112/department head', 'U-133/HR', 'qa-tadamon-clientrep/client representative'],
  completedInThisBatch: outcomes.length,
  failure,
  outcomes,
  readback: sql.result,
  sqlEvidence: sql.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-tadamon-sheet-approvals.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, completedInThisBatch: report.completedInThisBatch, failure: report.failure, readback: report.readback, sqlEvidence: sql.path })}\n`)
if (failure) throw new Error(`Tadamon daily-sheet chain stopped on ${String(failure.date)}; inspect saved evidence before resuming.`)
