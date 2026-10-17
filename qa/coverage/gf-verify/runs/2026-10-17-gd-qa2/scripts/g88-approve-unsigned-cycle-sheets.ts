import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) {
  throw new HarnessError('CONFIGURATION', 'G-88 sheet approvals require the isolated qa2 Shutdown clone and assigned ports.')
}

const dates = ['2026-04-27', '2026-04-29', '2026-05-01', '2026-05-02', '2026-05-06', '2026-05-07',
  '2026-05-08', '2026-05-09', '2026-05-10', '2026-05-11', '2026-05-12', '2026-05-13']
const client = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const site = 'العطارات — شت داون 2026'
const department = 'Shutdown'
const departmentId = '01M4ZNEYGQS6WY0ZJW5T7KT0K3'
const actors = {
  supervisor: 'QA-SHUT0405-SUPERVISOR',
  departmentHead: 'QA-SHUT0405-DEPARTMENT-HEAD',
  hr: 'QA-SHUT0405-HR',
  client: 'QA-SHUT0405-CLIENT',
}
const esc = (value: string) => value.replaceAll("'", "''")
const dateValues = dates.map((date) => `DATE '${esc(date)}'`).join(',')
const readSheets = (name: string) => JSON.parse(readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,
    'approvalState',ai.state,'actions',coalesce((SELECT json_agg(json_build_object('login',ua.login,'decision',aa.decision) ORDER BY aa.at)
      FROM approval_action aa JOIN user_account ua ON ua.id=aa.actor_id
      WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),'[]'::json)) ORDER BY ds.sheet_date),'[]'::json)::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.department_id='${departmentId}' AND ds.sheet_date IN (${dateValues})
`, { name, config }).result.trim()) as Array<Record<string, any>>

const preflight = readSheets('g88-unsigned-sheets-before-approval')
if (preflight.length !== dates.length || preflight.some((sheet) => sheet.status !== 'open' || sheet.approvalState !== null
  || sheet.actions.length !== 0) || dates.some((date) => !preflight.some((sheet) => sheet.date === date))) {
  throw new HarnessError('DATABASE', `G-88 unsigned-sheet approval preflight differs from the 12 expected open sheets: ${JSON.stringify(preflight)}`)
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
const outcomes: Array<Record<string, unknown>> = []
try {
  const supervisor = await pageFor(actors.supervisor)
  const head = await pageFor(actors.departmentHead)
  const hr = await pageFor(actors.hr)
  const clientRep = await pageFor(actors.client, true)

  const readiness = []
  for (const date of dates) readiness.push(await t2.readDailySheetReadiness(supervisor, { date, site, department }, { config }))
  const notReady = readiness.filter((row) => !row.ready)
  if (notReady.length) throw new HarnessError('HARNESS', `Unsigned sheet readiness is not clear; no approval action was submitted: ${JSON.stringify(notReady)}`)

  for (const [index, date] of dates.entries()) {
    const evidence = (key: string) => index === 0 ? { config, evidence: 'shot' as const, evidenceKey: key } : { config }
    const outcome: Record<string, unknown> = { date }
    outcome.supervisor = await t2.signAndSend(supervisor, { date, site, department, route: 'final' }, evidence('g88-first-daily-sheet-submitted'))
    outcome.departmentHead = await t16.approve(head, { date, client, site, department, route: 'final' }, evidence('g88-first-daily-sheet-department-approved'))
    outcome.hr = await t16.approve(hr, { date, client, site, department, route: 'final' }, evidence('g88-first-daily-sheet-hr-approved'))
    outcome.client = await c1.approveSheet(clientRep, { date, department, departmentId, route: 'final' }, evidence('g88-first-daily-sheet-client-approved'))
    outcomes.push(outcome)
  }
  const approvalStrip = await t2.readApprovalStrip(supervisor, { date: dates[0], site, department }, {
    config, evidence: 'shot', evidenceKey: 'g88-approved-daily-sheet-path',
  })
  const final = readSheets('g88-unsigned-sheets-after-approval')
  const wrongActions = final.filter((sheet) => sheet.approvalState !== 'completed' || sheet.actions.length !== 4
    || sheet.actions[0]?.login !== actors.supervisor || sheet.actions[0]?.decision !== 'submit'
    || sheet.actions[1]?.login !== actors.departmentHead || sheet.actions[1]?.decision !== 'approve'
    || sheet.actions[2]?.login !== actors.hr || sheet.actions[2]?.decision !== 'approve'
    || sheet.actions[3]?.login !== actors.client || sheet.actions[3]?.decision !== 'approve')
  const result = {
    database,
    actors,
    expectedDates: dates,
    before: preflight.map(({ date, status, approvalState, actions }) => ({ date, status, approvalState, actionCount: actions.length })),
    readiness: readiness.map((row) => ({ date: row.date, ready: row.ready, blockerCount: row.blockers.length })),
    outcomes: outcomes.map((row) => ({ date: row.date, httpStatuses: ['supervisor', 'departmentHead', 'hr', 'client'].map((key) => (row[key] as { status?: number }).status ?? null) })),
    approvalStrip,
    after: final.map(({ date, status, approvalState, actions }) => ({ date, status, approvalState, actionCount: actions.length })),
    wrongActions,
    result: final.length === dates.length && !wrongActions.length ? 'PASS' : 'FAILED',
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/g88-unsigned-sheets-approved.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${result.result} G-88 approved the 12 unsigned cycle sheets ${JSON.stringify({ completed: final.length - wrongActions.length, approvals: outcomes.length * 4 })}\n`)
  if (result.result !== 'PASS') throw new HarnessError('DATABASE', 'G-88 daily-sheet owning-role approval readback failed.')
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
