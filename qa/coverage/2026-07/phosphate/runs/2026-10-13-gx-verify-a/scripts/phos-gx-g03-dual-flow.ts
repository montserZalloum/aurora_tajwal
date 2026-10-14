import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a21, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_dual') throw new Error('G-03 dual flow requires its guarded disposable clone.')
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const itemNameQuery = `select distinct pe.name_ar from person pe join attendance_record ar on ar.person_id=pe.id where pe.name_ar ~ '${alias}' and ar.entry_date=DATE '${date}' and ar.out_of_roster order by pe.name_ar`
const personNames = execFileSync('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', itemNameQuery], { encoding: 'utf8' }).split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
if (personNames.length !== 1) throw new Error('The guarded alias read did not resolve one person for the G-03 case.')
const internalPersonName = personNames[0]!
const browser = await launchBrowser(config)
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const departmentHeadContext = await createContext(browser, { config, userId: 'U-112' })
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const result: Record<string, unknown> = {
  case: 'G-03 derived dual-authorized returned-cell route',
  database: config.expectedDb,
  date,
  alias,
  setup: 'DERIVED one-variable time edit in an isolated clone; no source punch timestamp or main-lane data changed.',
  actors: { preparer: 'U-121', hrHolder: 'U-133', returningApprover: 'U-112', adminReadOnly: 'U-152' },
  steps: [],
}
const steps = result.steps as Array<Record<string, unknown>>
const failure = (error: unknown) => {
  const value = error as { kind?: unknown; status?: unknown; name?: unknown }
  return { kind: typeof value.kind === 'string' ? value.kind : typeof value.name === 'string' ? value.name : 'UnknownError', ...(typeof value.status === 'number' ? { httpStatus: value.status } : {}) }
}
const clockAt = (value: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value))
  const record = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return { date: `${record.year}-${record.month}-${record.day}`, clock: `${record.hour}:${record.minute}` }
}
const nextMinute = (clock: string) => {
  const [hour, minute] = clock.split(':').map(Number)
  const total = (hour! * 60 + minute! + 1) % (24 * 60)
  return { clock: `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`, crossedDay: total === 0 }
}
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-dual-flow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
try {
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const departmentHead = await loginAs(departmentHeadContext, 'U-112', config)
  const admin = await loginAs(adminContext, 'U-152', config)

  const workflowReasons = await a21.listReasonCodes(admin, { domain: 'workflow' }, { config })
  const workflowReason = 'الساعات لا تطابق كشف الموقع'
  const workflowReasonAvailable = workflowReasons.some((row) => Object.values(row).includes(workflowReason))
  steps.push({ step: 'workflow-return-reason', status: workflowReasonAvailable ? 'PASS' : 'BLOCKED', labelAvailable: workflowReasonAvailable })
  if (!workflowReasonAvailable) throw new Error('The configured workflow return reason is unavailable in A-21.')
  const attendanceReasons = await a21.listReasonCodes(admin, { domain: 'attendance_correction' }, { config })
  const reasonRow = attendanceReasons.find((row) => Object.keys(row).some((key) => /name_ar|اسم/i.test(key)) && Object.values(row).some((value) => /تصحيح|تعديل/.test(value))) ?? attendanceReasons[0]
  const reasonKey = reasonRow ? Object.keys(reasonRow).find((key) => /name_ar|اسم/i.test(key)) : undefined
  const attendanceReason = reasonRow && reasonKey ? reasonRow[reasonKey] : undefined
  if (!attendanceReason) throw new Error('A-21 did not expose an attendance correction reason for the T-2 edit.')

  const prepared = await t2.materialiseDailySheetFromT2(preparer, { date, site, department }, { config })
  steps.push({ step: 'T-2 ready/sign-enabled', status: 'PASS', signEnabled: prepared.signEnabled })
  const signed = await t2.signAndSend(preparer, { date, site, department, route: ['الموارد البشرية'] }, { config })
  steps.push({ step: 'U-121 signed and sent to HR', status: signed.status >= 200 && signed.status < 300 ? 'PASS' : 'FAIL', httpStatus: signed.status })
  const hrApproved = await t16.approve(hr, { date, department, client, site, route: ['رئيس القسم'] }, { config })
  steps.push({ step: 'U-133 HR station approved to department head', status: hrApproved.status >= 200 && hrApproved.status < 300 ? 'PASS' : 'FAIL', httpStatus: hrApproved.status })
  const returned = await t16.reject(departmentHead, {
    date, department, client, site,
    reason: { label: workflowReason },
    note: 'اختبار G-03 مشتق: إرجاع الخلية إلى حامل محطة الموارد البشرية للتحقق من مسار التحرير.',
  }, { config })
  steps.push({ step: 'U-112 returned sheet to HR holder', status: returned.response.status >= 200 && returned.response.status < 300 ? 'PASS' : 'FAIL', httpStatus: returned.response.status, returnsToContainsHr: /الموارد البشرية/.test(returned.returnsTo) })

  const before = await t2.readDailySheetGridCell(hr, { date, site, department, worker: internalPersonName }, { config })
  steps.push({ step: 'T-2 returned cell unlock', status: before.locked === false ? 'PASS' : 'FAIL', locked: before.locked, segmentCount: before.segmentCount })
  if (before.locked !== false || before.segments.length !== 1) throw new Error('The returned T-2 cell did not expose one editable segment.')
  const first = before.segments[0]!
  const start = clockAt(first.in_at)
  const end = clockAt(first.out_at)
  const shifted = nextMinute(end.clock)
  const inputSegments = [{
    in_at: start.clock,
    out_at: shifted.clock,
    ...(start.date > date ? { starts_next_day: true } : {}),
    ...(end.date > start.date || shifted.crossedDay ? { ends_next_day: start.clock === shifted.clock } : {}),
  }]
  const edited = await t2.editReturnedCellSegments(hr, {
    date, site, department, alias, segments: inputSegments,
    reason: attendanceReason,
    note: 'DERIVED QA one-minute clock change in a disposable clone; not a source correction.',
  }, { config })
  const after = await t2.readDailySheetGridCell(hr, { date, site, department, worker: internalPersonName }, { config })
  const observedAfter = after.segments[0] ? clockAt(after.segments[0].out_at).clock : null
  steps.push({
    step: 'U-133 saved returned cell through T-2',
    status: edited.status >= 200 && edited.status < 300 && observedAfter === shifted.clock ? 'PASS' : 'FAIL',
    httpStatus: edited.status,
    beforeEndClock: end.clock,
    afterEndClock: observedAfter,
    derivedDeltaMinutes: observedAfter === end.clock ? 0 : 1,
  })
  const resubmitted = await t2.resubmit(hr, { date, site, department, route: ['رئيس القسم'] }, { config })
  steps.push({ step: 'U-133 resubmitted through T-2', status: resubmitted.status >= 200 && resubmitted.status < 300 ? 'PASS' : 'FAIL', httpStatus: resubmitted.status })
  const forward = await t16.approve(departmentHead, { date, department, client, site, route: ['ممثل العميل'] }, { config })
  steps.push({ step: 'U-112 forwarded to client station', status: forward.status >= 200 && forward.status < 300 ? 'PASS' : 'FAIL', httpStatus: forward.status })
  result.overall = steps.every((step) => step.status === 'PASS') ? 'PASS_DERIVED_ROUTE' : 'FAIL'
} catch (error) {
  result.overall = 'INCOMPLETE'
  result.failure = failure(error)
} finally {
  await save()
  await closeContext(adminContext)
  await closeContext(departmentHeadContext)
  await closeContext(hrContext)
  await closeContext(preparerContext)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
