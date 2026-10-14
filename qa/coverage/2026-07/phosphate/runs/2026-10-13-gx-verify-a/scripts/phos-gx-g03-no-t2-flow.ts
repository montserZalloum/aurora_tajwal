import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a21, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_no_t2') throw new Error('G-03 no-T2 flow requires its guarded disposable clone.')
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const workflowReason = 'الساعات لا تطابق كشف الموقع'
const browser = await launchBrowser(config)
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const departmentHeadContext = await createContext(browser, { config, userId: 'U-112' })
const result: Record<string, unknown> = {
  case: 'G-03 PD-654 returned out-of-roster cell, HR holder without T-2',
  database: config.expectedDb,
  date,
  alias,
  setup: 'DERIVED one-minute returned-segment edit in a separate clone. U-133 has only the active HR role and no T-2 permission; no source punch event or main-lane data was changed.',
  actors: { preparer: 'U-121', hrHolder: 'U-133', returningApprover: 'U-112' },
  steps: [],
}
const steps = result.steps as Array<Record<string, unknown>>
const failShape = (error: unknown) => {
  const value = error as { kind?: unknown; status?: unknown; name?: unknown }
  return {
    kind: typeof value.kind === 'string' ? value.kind : typeof value.name === 'string' ? value.name : 'UnknownError',
    ...(typeof value.status === 'number' ? { httpStatus: value.status } : {}),
  }
}
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-no-t2-flow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
const nextMinute = (clock: string) => {
  const [hour, minute] = clock.split(':').map(Number)
  const total = hour! * 60 + minute! + 1
  if (total >= 24 * 60) throw new Error('G-03 derived one-minute delta would cross midnight; no edit was sent.')
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

try {
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const hr = await loginAs(hrContext, 'U-133', config)
  const departmentHead = await loginAs(departmentHeadContext, 'U-112', config)

  const workflowReasons = await a21.listReasonCodes(hr, { domain: 'workflow' }, { config })
  const workflowReasonAvailable = workflowReasons.some((row) => Object.values(row).includes(workflowReason))
  steps.push({ step: 'A-21 workflow return reason available to owning HR actor', status: workflowReasonAvailable ? 'PASS' : 'FAIL' })
  if (!workflowReasonAvailable) throw new Error('The configured workflow return reason was not listed for U-133.')

  const attendanceReasons = await a21.listReasonCodes(hr, { domain: 'attendance_correction' }, { config })
  const reasonRow = attendanceReasons.find((row) => Object.entries(row).some(([key, value]) => /name_ar|اسم/i.test(key) && typeof value === 'string' && /تصحيح|تعديل/.test(value))) ?? attendanceReasons[0]
  const reasonKey = reasonRow ? Object.keys(reasonRow).find((key) => /name_ar|اسم/i.test(key)) : undefined
  const attendanceReason = reasonRow && reasonKey ? reasonRow[reasonKey] : undefined
  if (typeof attendanceReason !== 'string' || !attendanceReason) throw new Error('A-21 did not list an attendance correction reason to the owning HR actor.')
  steps.push({ step: 'A-21 attendance correction reason available to owning HR actor', status: 'PASS' })

  const prepared = await t2.materialiseDailySheetFromT2(preparer, { date, site, department }, { config })
  steps.push({ step: 'T-2 real out-of-roster day ready to sign', status: prepared.signEnabled ? 'PASS' : 'FAIL', signEnabled: prepared.signEnabled })
  if (!prepared.signEnabled) throw new Error('T-2 did not enable sign for the real out-of-roster case after allowed triage/acceptance.')

  const signStarted = Date.now()
  const signed = await t2.signAndSend(preparer, { date, site, department, route: ['الموارد البشرية'] }, { config })
  const signDurationMs = Date.now() - signStarted
  steps.push({ step: 'U-121 signed and sent to HR', status: signed.status >= 200 && signed.status < 300 ? 'PASS' : 'FAIL', httpStatus: signed.status, signDurationMs })

  const hrApproved = await t16.approve(hr, { date, department, client, site, route: ['رئيس القسم'] }, { config })
  steps.push({ step: 'U-133 approved from HR station to department head', status: hrApproved.status >= 200 && hrApproved.status < 300 ? 'PASS' : 'FAIL', httpStatus: hrApproved.status })

  const returned = await t16.reject(departmentHead, {
    date, department, client, site,
    reason: { label: workflowReason },
    note: 'اختبار G-03 مشتق: إعادة كشف يومية إلى حامل محطة الموارد البشرية للتحقق من مسار T-16 دون صلاحية T-2.',
  }, { config })
  const returnPassed = returned.response.status >= 200 && returned.response.status < 300 && /الموارد البشرية/.test(returned.returnsTo)
  steps.push({ step: 'U-112 returned sheet to HR holder', status: returnPassed ? 'PASS' : 'FAIL', httpStatus: returned.response.status, returnsToHr: /الموارد البشرية/.test(returned.returnsTo) })

  const before = await t16.readReturnedSegments(hr, { date, department, client, site, worker: alias }, { config })
  if (before.segments.length !== 1) throw new Error('Expected one returned segment for E18 in the T-16 editor.')
  const first = before.segments[0]!
  const afterClock = nextMinute(first.out_at)
  const edited = await t16.editReturnedSegments(hr, {
    date, department, client, site, worker: alias,
    segments: [{ ...first, out_at: afterClock }],
    reason: attendanceReason,
    note: 'DERIVED QA one-minute returned-segment edit in an isolated clone; not a source punch correction.',
  }, { config })
  const after = await t16.readReturnedSegments(hr, { date, department, client, site, worker: alias }, { config })
  const editPassed = edited.status >= 200 && edited.status < 300 && after.segments.length === 1 && after.segments[0]?.in_at === first.in_at && after.segments[0]?.out_at === afterClock
  steps.push({
    step: 'U-133 edited returned cell through T-16 without T-2',
    status: editPassed ? 'PASS' : 'FAIL',
    httpStatus: edited.status,
    segmentCount: after.segments.length,
    before: { in_at: first.in_at, out_at: first.out_at },
    after: { in_at: after.segments[0]?.in_at ?? null, out_at: after.segments[0]?.out_at ?? null },
    derivedDeltaMinutes: editPassed ? 1 : null,
  })

  const resubmitted = await t16.resubmit(hr, { date, department, client, site, route: ['رئيس القسم'] }, { config })
  steps.push({ step: 'U-133 resubmitted through T-16', status: resubmitted.status >= 200 && resubmitted.status < 300 ? 'PASS' : 'FAIL', httpStatus: resubmitted.status })
  result.signDurationMs = signDurationMs
  result.t2PermissionEvidence = 'sql/g03-no-t2-role-readback.txt: U-133 HR role is current and has_t2_permission=false.'
  result.overall = steps.every((step) => step.status === 'PASS') ? 'PASS_DERIVED_T16_ROUTE' : 'FAIL'
} catch (error) {
  result.overall = 'INCOMPLETE'
  result.failure = failShape(error)
} finally {
  await save()
  await closeContext(departmentHeadContext)
  await closeContext(hrContext)
  await closeContext(preparerContext)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
