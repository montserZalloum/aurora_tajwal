import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { a21, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_no_t2') throw new Error('G-03 T-16 edit repro requires its guarded disposable clone.')
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const httpErrors: Array<Record<string, unknown>> = []
const result: Record<string, unknown> = {
  case: 'G-03 PD-654 T-16 edit-only reproduction; separate no-T2 clone',
  database: config.expectedDb,
  actor: 'U-133',
  date,
  alias,
  expected: 'Returned internal HR holder has temporary additive T-16 edit authority even without T-2.',
  httpErrors,
}
const safeCode = (payload: unknown) => {
  if (!payload || typeof payload !== 'object') return undefined
  const obj = payload as Record<string, unknown>
  for (const key of ['code', 'errorCode', 'type']) {
    const value = obj[key]
    if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value)) return value
  }
  return undefined
}
const save = async () => {
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g03-no-t2-edit-repro.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
try {
  const page = await loginAs(context, 'U-133', config)
  page.on('response', (response) => {
    if (response.status() < 400) return
    const url = new URL(response.url())
    const route = url.pathname.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id').replace(/\/[A-Za-z0-9_-]{24,}/g, '/:id')
    httpErrors.push({ method: response.request().method(), status: response.status(), route })
  })
  const reasons = await a21.listReasonCodes(page, { domain: 'attendance_correction' }, { config })
  const reasonRow = reasons.find((row) => Object.entries(row).some(([key, value]) => /name_ar|اسم/i.test(key) && typeof value === 'string' && /تصحيح|تعديل/.test(value))) ?? reasons[0]
  const reasonKey = reasonRow ? Object.keys(reasonRow).find((key) => /name_ar|اسم/i.test(key)) : undefined
  const reason = reasonRow && reasonKey ? reasonRow[reasonKey] : undefined
  if (typeof reason !== 'string' || !reason) throw new Error('U-133 could not obtain an attendance correction reason through A-21.')
  const before = await t16.readReturnedSegments(page, { date, department, client, site, worker: alias }, { config })
  if (before.segments.length !== 1) throw new Error('T-16 did not expose exactly one E18 segment before the edit.')
  const first = before.segments[0]!
  const [hour, minute] = first.out_at.split(':').map(Number)
  const total = hour! * 60 + minute! + 1
  if (total >= 24 * 60) throw new Error('The isolated one-minute edit would cross midnight.')
  const outAt = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
  result.before = { segmentCount: before.segments.length, in_at: first.in_at, out_at: first.out_at }
  result.attempted = { in_at: first.in_at, out_at: outAt, derivedDeltaMinutes: 1 }
  try {
    const response = await t16.editReturnedSegments(page, {
      date, department, client, site, worker: alias,
      segments: [{ ...first, out_at: outAt }],
      reason,
      note: 'DERIVED QA one-minute edit in an isolated clone; no source punch correction.',
    }, { config, evidence: 'full', evidenceKey: 'g03-no-t2-t16-edit-repro' })
    result.status = response.status
    result.verdict = response.status >= 200 && response.status < 300 ? 'PASS' : 'FAIL'
    const after = await t16.readReturnedSegments(page, { date, department, client, site, worker: alias }, { config })
    result.after = { segmentCount: after.segments.length, in_at: after.segments[0]?.in_at ?? null, out_at: after.segments[0]?.out_at ?? null }
  } catch (error) {
    const value = error as { kind?: unknown; status?: unknown; payload?: unknown; name?: unknown }
    result.verdict = value.kind === 'API_NON_2XX' ? 'FAIL' : 'BLOCKED'
    result.errorKind = typeof value.kind === 'string' ? value.kind : typeof value.name === 'string' ? value.name : 'UnknownError'
    if (typeof value.status === 'number') result.httpStatus = value.status
    if (safeCode(value.payload)) result.payloadCode = safeCode(value.payload)
    result.after = 'not-read-after-failed-write; read-only SQL confirmed no correction was persisted before this repro'
  }
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
