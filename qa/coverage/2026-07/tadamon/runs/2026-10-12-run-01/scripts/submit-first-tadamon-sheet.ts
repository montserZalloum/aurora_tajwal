import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon sheet submission requires the guarded working DB and 3570/4743 stack.')
}
const scope = { date: '2026-07-01', site: 'تضامن', department: 'تضامن' }
const browser = await launchBrowser(config)
const contexts = new Map<string, Awaited<ReturnType<typeof createContext>>>()
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(userId: string) {
  let page = pages.get(userId)
  if (!page) {
    const context = await createContext(browser, { config, userId })
    contexts.set(userId, context)
    page = await loginAs(context, userId, config)
    pages.set(userId, page)
  }
  return page
}

let submission: Record<string, unknown> | null = null
let submissionError: string | null = null
let inbox: Record<string, unknown> | null = null
try {
  const preparer = await pageFor('U-121')
  try {
    submission = await t2.signAndSend(preparer, { ...scope, route: 'final' }, {
      config, evidence: 'shot', evidenceKey: 'stage1-t2-sheet-submitted-july-01',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    submissionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }
  if (submission) {
    const departmentHead = await pageFor('U-112')
    inbox = await t16.readInbox(departmentHead, {
      site: 'تضامن', department: 'تضامن', from: scope.date, to: scope.date,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-t16-department-head-inbox-july-01' }) as unknown as Record<string, unknown>
  }
} finally {
  for (const context of contexts.values()) await closeContext(context)
  await browser.close()
}

const sql = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'sheet', json_build_object('date', to_char(ds.sheet_date, 'YYYY-MM-DD'), 'status', ds.status,
      'supervisor', u.login),
    'instance', json_build_object('state', ai.state, 'current_station', current_role.name_ar,
      'cycle', ai.cycle, 'step_count', (SELECT count(*)::int FROM approval_instance_step st WHERE st.instance_id = ai.id)),
    'actions', COALESCE((
      SELECT json_agg(json_build_object('decision', aa.decision, 'actor', actor.login,
        'station', station_role.name_ar, 'to_station', next_role.name_ar) ORDER BY aa.at)
        FROM approval_action aa
        LEFT JOIN user_account actor ON actor.id = aa.actor_id
        LEFT JOIN approval_station ast ON ast.id = aa.station_id
        LEFT JOIN role station_role ON station_role.id = ast.role_id
        LEFT JOIN approval_station next_station ON next_station.id = aa.to_station_id
        LEFT JOIN role next_role ON next_role.id = next_station.role_id
       WHERE aa.subject_kind = 'daily_sheet' AND aa.subject_ref = ds.id
    ), '[]'::json)
  )::text
  FROM daily_sheet ds
  LEFT JOIN user_account u ON u.id = ds.supervisor_signed_by
  LEFT JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  LEFT JOIN approval_station current_station ON current_station.id = ai.current_station_id
  LEFT JOIN role current_role ON current_role.id = current_station.role_id
  JOIN department d ON d.id = ds.department_id
  JOIN site s ON s.id = d.site_id
  JOIN client c ON c.id = s.client_id
  WHERE c.name_ar = 'شركة مناجم الفوسفات الأردنية' AND s.name_ar = 'تضامن'
    AND d.name_ar = 'تضامن' AND ds.sheet_date = DATE '2026-07-01'
`, { name: 'stage1-t2-first-sheet-submission-readback', config })
const readback = sql.result ? JSON.parse(sql.result) : null
const report = {
  database: config.expectedDb,
  actor: 'U-121/site supervisor / field preparer',
  nextOwner: 'U-112/department head',
  date: scope.date,
  submission,
  submissionError,
  inbox,
  readback,
  sqlEvidence: sql.path,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t2-first-sheet-submission.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, submission: report.submission, submissionError: report.submissionError, inbox: report.inbox, readback: report.readback, sqlEvidence: sql.path })}\n`)
