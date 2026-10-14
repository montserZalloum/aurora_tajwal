import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a_g03_no_t2') throw new Error('G-03 no-T2 inspection requires its guarded disposable clone.')
const date = '2026-07-06'
const alias = 'E18'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
const result: Record<string, unknown> = { database: config.expectedDb, actor: 'U-133', date, alias, reads: [], httpErrors: [] }
const reads = result.reads as Array<Record<string, unknown>>
const httpErrors = result.httpErrors as Array<Record<string, unknown>>
let activeStep = 'login'
const safePayloadCode = (payload: unknown) => {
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
  await writeFile(`${config.runDir}/data/g03-no-t2-return-inspection.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
try {
  const page = await loginAs(context, 'U-133', config)
  page.on('response', (response) => {
    if (response.status() < 400) return
    const url = new URL(response.url())
    const route = url.pathname.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id').replace(/\/[A-Za-z0-9_-]{24,}/g, '/:id')
    httpErrors.push({ step: activeStep, method: response.request().method(), status: response.status(), route })
  })

  activeStep = 'T16 readInbox'
  const inbox = await t16.readInbox(page, { client, site, department, from: date, to: date }, { config })
  const containsAlias = (rows: Array<Record<string, unknown>>) => rows.some((row) => Object.values(row).some((value) => String(value).includes(alias)))
  reads.push({ step: 'T16 readInbox', returnedCount: inbox.returnedCount, pendingCount: inbox.pendingCount, aliasInReturned: containsAlias(inbox.returned), aliasInPending: containsAlias(inbox.pending) })

  activeStep = 'T16 openSheet'
  const opened = await t16.openSheet(page, { date, department, client, site }, { config })
  const aliasRows = opened.workers.filter((row) => Object.values(row.cells).some((value) => String(value).includes(alias)))
  reads.push({ step: 'T16 openSheet', workerRows: opened.workers.length, aliasRows: aliasRows.length, returnDetailMentionsHr: opened.detail.includes('الموارد البشرية') })

  activeStep = 'T16 readReturnedSegments'
  const returned = await t16.readReturnedSegments(page, { date, department, client, site, worker: alias }, { config })
  reads.push({ step: 'T16 readReturnedSegments', segmentCount: returned.segments.length, segments: returned.segments })
  result.overall = 'PASS_READS'
} catch (error) {
  const value = error as { kind?: unknown; status?: unknown; payload?: unknown; name?: unknown }
  result.overall = 'INCOMPLETE'
  result.failure = {
    step: activeStep,
    kind: typeof value.kind === 'string' ? value.kind : typeof value.name === 'string' ? value.name : 'UnknownError',
    ...(typeof value.status === 'number' ? { httpStatus: value.status } : {}),
    ...(safePayloadCode(value.payload) ? { payloadCode: safePayloadCode(value.payload) } : {}),
  }
} finally {
  await save()
  await closeContext(context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
