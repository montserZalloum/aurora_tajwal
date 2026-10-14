import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { c1, t2, type ActionPage } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b3c' || !config.runDir.endsWith(path.join('2026-10-14-gx-verify-b3', 'controls'))) {
  throw new HarnessError('CONFIGURATION', 'Completed-lock recovery is restricted to the B3C controls run.')
}
const RUN_DIR = config.runDir
const RESULT_FILE = path.join(RUN_DIR, 'data', 'gx-b3-controls-results.json')
const DATE = '2026-07-07'
const DATE_LABEL = '07/07/2026'
const MONTH = '2026-07'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const CLIENT_ACTOR = 'QA-B2-CLIENT'
const HR_T2_ACTOR = 'QA-B2-HR-SUPERVISOR'
const D02_PERSON_NAME = 'موظف اختبار QA-D02'
type Context = Awaited<ReturnType<typeof createContext>>
type Report = {
  cases: Array<Record<string, unknown>>
  stageRuns: string[]
  timingsMs: Record<string, number>
  snapshots: string[]
  harnessCorrections?: Array<Record<string, unknown>>
  originalCohortClocks?: { afterG03?: Record<string, unknown>; final?: Record<string, unknown>; [key: string]: unknown }
  [key: string]: unknown
}
const contexts: Context[] = []
const privateAuthLogins = [CLIENT_ACTOR, HR_T2_ACTOR]

function q(value: string): string { return "'" + value.replaceAll("'", "''") + "'" }
function rows(sql: string, name: string): string[][] {
  return executePsql(config, 'BEGIN READ ONLY;\n' + sql.trim().replace(/;\s*$/, '') + ';\nROLLBACK;', { applicationName: name })
    .split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
}
function save(report: Report): void {
  report.finishedAt = new Date().toISOString()
  writeFileSync(RESULT_FILE, JSON.stringify(report, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
}
function pass(condition: boolean, message: string): void {
  if (!condition) throw new ProductError('UI_FEEDBACK_MISMATCH', message)
}
function workflow(): { state: string | null; station: string | null } {
  const row = rows(
    "SELECT COALESCE((SELECT ai.state FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'~none~')," +
    "COALESCE((SELECT r.code FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id LEFT JOIN approval_station st ON st.id=ai.current_station_id LEFT JOIN role r ON r.id=st.role_id WHERE ds.department_id=(SELECT id FROM department WHERE name_ar=" + q(DEPARTMENT) + " LIMIT 1) AND ds.sheet_date=DATE '" + DATE + "' ORDER BY ai.cycle DESC LIMIT 1),'~none~')",
    'gx-b3-controls-completed-workflow-readonly',
  )[0]
  if (!row || row.length !== 2) throw new HarnessError('DATABASE', 'The completed workflow readback was incomplete.')
  return { state: row[0] === '~none~' ? null : row[0]!, station: row[1] === '~none~' ? null : row[1]! }
}
function clientRow(read: Awaited<ReturnType<typeof c1.readClientSheets>>): Record<string, unknown> {
  const matches = read.rows.filter((row) => row.text.includes(DATE_LABEL))
  if (matches.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', 'Expected exactly one derived July 7 client row.')
  const text = matches[0]!.text
  return { completed: text.includes('مكتمل'), returned: text.includes('معاد'), pendingAtAnother: text.includes('بانتظار محطة أخرى'), hasApprove: matches[0]!.hasApprove, hasReject: matches[0]!.hasReject, count: read.count }
}
async function openAs(browser: Awaited<ReturnType<typeof launchBrowser>>, login: string, realm: 'staff' | 'external' = 'staff'): Promise<{ context: Context; page: ActionPage }> {
  const context = await createContext(browser, { config, userId: login })
  contexts.push(context)
  return { context, page: await loginAs(context, login, config, realm) }
}
async function roleWitness(page: ActionPage, expected: 'external' | 'hr-t2'): Promise<Record<string, unknown>> {
  const result = await page.evaluate(async (expected) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as { roles?: unknown; permissions?: unknown }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = new Set(Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : [])
    return { status: response.status, roleMatches: expected === 'external' ? roles.includes('external_client_rep') : roles.includes('hr') && roles.includes('site_supervisor'), t2Manage: permissions.has('attendance.attendance_record.manage') }
  }, expected)
  if (result.status !== 200 || !result.roleMatches || (expected === 'hr-t2' && !result.t2Manage)) throw new HarnessError('CONFIGURATION', 'Completed-lock actor did not match the intended synthetic role.')
  return result
}

const report = JSON.parse(readFileSync(RESULT_FILE, 'utf8')) as Report
report.stageRuns.push('6r-resume-after-completed-checkpoint')
const browser = await launchBrowser(config)
const startedAt = performance.now()
try {
  const done = workflow()
  if (done.state !== 'completed' || done.station !== null) throw new HarnessError('CONFIGURATION', 'Completed-lock recovery requires the accepted client approval checkpoint.')
  const client = await openAs(browser, CLIENT_ACTOR, 'external')
  const clientAuth = await roleWitness(client.page, 'external')
  const c1Row = clientRow(await c1.readClientSheets(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-c1-final' }))
  const c2Row = clientRow(await c1.readClientSheets(client.page, { month: MONTH, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-c2-final' }))
  await c1.assertNoEditControls(client.page, { date: DATE, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-completed-client-locked-final' })
  pass(Boolean(c1Row.completed) && Boolean(c2Row.completed) && !c1Row.pendingAtAnother && !c2Row.pendingAtAnother, 'C-1/C-2 completed state text was missing or still said it awaited another station.')
  const composite = await openAs(browser, HR_T2_ACTOR)
  const compositeAuth = await roleWitness(composite.page, 'hr-t2')
  const scope = { date: DATE, site: SITE, department: DEPARTMENT }
  const strip = await t2.readApprovalStrip(composite.page, scope, { config, evidence: 'shot', evidenceKey: 'gx-b3-controls-t2-completed-lock-final' })
  const cell = await t2.readDailySheetGridCell(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  const immutable = await t2.assertDailySheetImmutable(composite.page, { ...scope, worker: D02_PERSON_NAME }, { config })
  pass(cell.recordPresent && cell.locked === true, 'T-2 did not read the completed cell as locked.')
  pass(immutable.status === 409 && immutable.code === 'DailySheetImmutable', 'T-2 did not refuse the completed-cell write with 409 DailySheetImmutable.')
  const timings = { readAndRefusal: Math.round(performance.now() - startedAt) }
  const existing = report.cases.findIndex((item) => item.key === 'GX-B2-N01')
  if (existing < 0) throw new HarnessError('CONFIGURATION', 'The initial N01 attempt record is missing.')
  report.cases[existing] = {
    key: 'GX-B2-N01',
    expected: 'C-1/C-2 show «مكتمل» with no «بانتظار محطة أخرى» on the completed sheet; T-2 reads the completed cell locked and refuses write with 409 DailySheetImmutable.',
    actual: {
      clientAuth, c1: c1Row, c2: c2Row, clientEditControlsAbsent: true,
      compositeAuth, completedWorkflow: done,
      t2Status: strip.status, completedCalloutPresent: strip.completed.includes('اكتمل اعتماد الكشف'),
      t2Cell: { recordPresent: cell.recordPresent, locked: cell.locked },
      immutableWrite: { status: immutable.status, code: immutable.code },
      completionScreenshot: 'screenshots/gx-b3-controls-completed-in-place.png',
      timingsMs: { recoveredReadAndRefusal: timings.readAndRefusal },
    },
    verdict: 'PASS',
    class: null,
  }
  report.harnessCorrections = [
    ...(report.harnessCorrections ?? []),
    { attempt: 'stage 6 first run', class: 'harness', finding: 'After successful completion, the current station is NULL and executePsql trims trailing whitespace; an empty final column made the two-field workflow read appear incomplete. Recovery uses an explicit sentinel for NULL station.' },
  ]
  const externalResult = report.cases.find((item) => item.key === 'G-03 external-returned-station T-2 lock subproof')
  if (!externalResult) throw new HarnessError('CONFIGURATION', 'The separately classified external-returned-station subproof is missing.')
  save(report)
} catch (error) {
  const entry = {
    key: 'GX-B2-N01',
    expected: 'Recover at completed sheet and verify C-1/C-2 state plus T-2 lock and 409 refusal.',
    actual: { failure: { class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain', kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : (error instanceof Error ? error.name : 'unknown'), status: error instanceof ProductError ? error.status ?? null : null } },
    verdict: 'NON-PASS',
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
  }
  const index = report.cases.findIndex((item) => item.key === entry.key)
  if (index >= 0) report.cases[index] = entry
  else report.cases.push(entry)
  save(report)
  throw error
} finally {
  for (const context of contexts.splice(0)) await closeContext(context).catch(() => undefined)
  await browser.close()
  for (const login of privateAuthLogins) {
    const file = authStatePath(login, config)
    if (existsSync(file)) unlinkSync(file)
  }
}
process.stdout.write(JSON.stringify({ stage: '6r-resume-after-completed-checkpoint', verdict: report.cases.find((item) => item.key === 'GX-B2-N01')?.verdict, class: report.cases.find((item) => item.key === 'GX-B2-N01')?.class }, null, 2) + '\n')
