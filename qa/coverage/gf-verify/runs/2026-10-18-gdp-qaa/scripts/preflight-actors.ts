import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { p2, p5, t1 } from '../../../../../../tools/e2e/actions/index.js'

type SourcePerson = { alias: string; jobNumber: string; personId: string; nameAr: string }
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Actor preflight requires the imported-stage guarded GDP QA clone.')
const runDir = config.runDir
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const target = (alias: string) => {
  const person = people.find((item) => item.alias === alias)
  if (!person) throw new Error(`Golden alias ${alias} is unavailable.`)
  return person
}
const requiredLogins = {
  hr1: process.env.GDP_HR_PROPOSER_LOGIN,
  hr2: process.env.GDP_HR_APPROVER_LOGIN,
  noCorrection: process.env.GDP_NO_CORRECTION_LOGIN,
  attendance: process.env.GDP_ATTENDANCE_LOGIN,
  payroll: process.env.GDP_PAYROLL_LOGIN,
  closeApprover: process.env.GDP_CLOSE_APPROVER_LOGIN,
}
if (Object.values(requiredLogins).some((login) => !login)) throw new Error('GDP QA actor aliases are missing from the local environment.')

const browser = await launchBrowser(config)
const report: Record<string, unknown> = {}
async function withActor<T>(login: string, action: (page: import('playwright-core').Page) => Promise<T>, password?: string): Promise<T> {
  const context = await createContext(browser, { config })
  const originalPassword = process.env.SEED_DEFAULT_PASSWORD
  try {
    if (password) process.env.SEED_DEFAULT_PASSWORD = password
    const page = await loginAs(context, login, config)
    rmSync(authStatePath(login, config), { force: true })
    return await action(page)
  } finally {
    if (originalPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD
    else process.env.SEED_DEFAULT_PASSWORD = originalPassword
    rmSync(authStatePath(login, config), { force: true })
    await closeContext(context)
  }
}

try {
  const annual1 = target('D01')
  const annual2 = target('D02')
  const sick = target('D04')
  report.hr1Balance = await withActor(requiredLogins.hr1!, async (page) => {
    const summary = await p5.readSummary(page, { person: annual1.jobNumber, asOf: '2026-05-31' }, { config })
    return summary.balances.map(({ leaveType, opening, accrued, taken, adjusted, available }) => ({ leaveType, opening, accrued, taken, adjusted, available }))
  }, process.env.GDP_LANE_ROLE_PASSWORD)
  report.hr2Visible = await withActor(requiredLogins.hr2!, async (page) => {
    const rows = await p5.readRequests(page, { person: annual1.jobNumber, asOf: '2026-05-31' }, { config })
    return rows.map(({ leaveType, dateRange, status }) => ({ leaveType, dateRange, status }))
  }, process.env.GDP_HR2_PASSWORD)
  report.noCorrectionVisible = await withActor(requiredLogins.noCorrection!, async (page) => {
    const rows = await p5.readRequests(page, { person: annual2.jobNumber, asOf: '2026-05-31' }, { config })
    return { p5Readable: true, rowCount: rows.length }
  })
  report.payrollRuns = await withActor(requiredLogins.payroll!, async (page) => {
    const runs = await p2.readRuns(page, {}, { config })
    return { count: runs.length, statuses: runs.map((run) => ({ month: run.month, sequence: run.sequence, status: run.status, versionKind: run.versionKind })) }
  }, process.env.GDP_LANE_ROLE_PASSWORD)
  report.attendanceGrid = await withActor(requiredLogins.attendance!, async (page) => {
    const opened = await t1.openPersonDay(page, {
      alias: sick.jobNumber,
      date: '2026-05-03',
      siteName: 'موقع المثلث الذهبي — غير مسمى',
      departmentName: 'عام',
    }, { config })
    return { gridVisible: true, cellHasAttendance: opened.recordId !== null }
  })
  report.closeApproverDistinct = requiredLogins.closeApprover !== requiredLogins.payroll
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data', 'actor-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write('ACTOR PREFLIGHT PASS\n')
} finally {
  await browser.close()
}
