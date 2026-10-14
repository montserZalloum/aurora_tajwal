import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a21, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_no_t2') throw new Error('G-03 T-16 correction requires its guarded disposable clone.')
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const result: Record<string, unknown> = {
  case: 'G-03 PD-654 T-16 supported returned edit without T-2',
  database: config.expectedDb,
  actor: 'U-133',
  date,
  alias,
  setup: 'DERIVED one-minute typed segment added after the device interval in a separate clone; device evidence remains untouched.',
}
const safeError = (error: unknown) => {
  const value = error as { kind?: unknown; status?: unknown; payload?: unknown; name?: unknown }
  const result: Record<string, unknown> = { kind: typeof value.kind === 'string' ? value.kind : typeof value.name === 'string' ? value.name : 'UnknownError' }
  if (typeof value.status === 'number') result.httpStatus = value.status
  const payload = value.payload
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    for (const key of ['code', 'errorCode', 'type']) {
      if (typeof obj[key] === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(obj[key] as string)) {
        result.payloadCode = obj[key]
        break
      }
    }
  }
  return result
}
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-no-t2-supported-edit.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
try {
  const page = await loginAs(context, 'U-133', config)
  const reasons = await a21.listReasonCodes(page, { domain: 'attendance_correction' }, { config })
  const reasonRow = reasons.find((row) => Object.entries(row).some(([key, value]) => /name_ar|اسم/i.test(key) && typeof value === 'string' && /تصحيح|تعديل/.test(value))) ?? reasons[0]
  const reasonKey = reasonRow ? Object.keys(reasonRow).find((key) => /name_ar|اسم/i.test(key)) : undefined
  const reason = reasonRow && reasonKey ? reasonRow[reasonKey] : undefined
  if (typeof reason !== 'string' || !reason) throw new Error('U-133 could not obtain a correction reason through A-21.')

  const before = await t16.readReturnedSegments(page, { date, department, client, site, worker: alias }, { config })
  result.before = { segmentCount: before.segments.length, segments: before.segments }
  if (before.segments.length !== 1 || before.segments[0]?.out_at !== '17:58') throw new Error('T-16 source interval changed before the supported derived edit.')

  const edited = await t16.editReturnedSegments(page, {
    date, department, client, site, worker: alias,
    segments: [{ in_at: '18:00', out_at: '18:01' }],
    reason,
    note: 'DERIVED QA one-minute typed segment after source device interval; source evidence unchanged.',
  }, { config })
  const after = await t16.readReturnedSegments(page, { date, department, client, site, worker: alias }, { config })
  const hasTypedSegment = after.segments.some((segment) => segment.in_at === '18:00' && segment.out_at === '18:01')
  const hasOriginalDeviceClock = after.segments.some((segment) => segment.in_at === '05:53' && segment.out_at === '17:58')
  result.edit = { httpStatus: edited.status, status: edited.status === 200 && hasTypedSegment ? 'PASS' : 'FAIL' }
  result.after = { segmentCount: after.segments.length, hasTypedSegment, hasOriginalDeviceClock, segments: after.segments }

  const resubmitted = await t16.resubmit(page, { date, department, client, site, route: ['رئيس القسم'] }, { config })
  result.resubmitted = { httpStatus: resubmitted.status, status: resubmitted.status >= 200 && resubmitted.status < 300 ? 'PASS' : 'FAIL' }
  result.t2PermissionEvidence = 'sql/g03-no-t2-role-readback.txt: U-133 HR role is current and has_t2_permission=false.'
  result.overall = result.edit.status === 'PASS' && result.resubmitted.status === 'PASS' ? 'PASS_DERIVED_T16_ROUTE' : 'FAIL'
} catch (error) {
  result.overall = 'INCOMPLETE'
  result.failure = safeError(error)
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
