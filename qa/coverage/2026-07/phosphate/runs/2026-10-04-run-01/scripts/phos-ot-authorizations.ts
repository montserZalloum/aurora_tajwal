import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a17, a21, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const attachmentPath = `${runDir}/data/qa-ot-approval-fixture.pdf`
const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const reasonCode = 'OT-01'
const reasonName = 'عمل إضافي مطلوب من العميل'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('OT authorization scenario refuses a non-Phosphate QA database.')

type QueueRow = { id: string; person_name_ar?: string; kind?: string; evidence?: Record<string, unknown> }
type WorkDay = { alias: string; date: string; seconds: number }
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const sourceNameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string>
const aliasByName = new Map(Object.entries(sourceNameByAlias).filter((entry): entry is [string, string] => Boolean(entry[1])).map(([aliasName, sourceName]) => [sourceName, aliasName]))
function findJulyDates(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const dates: string[] = []
  for (const nested of Object.values(value)) {
    if (typeof nested === 'string') for (const match of nested.matchAll(/2026-07-\d{2}/g)) dates.push(match[0])
    else if (nested && typeof nested === 'object') dates.push(...findJulyDates(nested))
  }
  return [...new Set(dates)]
}

const outcomes: Array<Record<string, unknown>> = []
function save() {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/overtime-authorizations.json`, `${JSON.stringify({ screen: 'A-17 and T-7', actor: 'project_manager', requester: 'active_staff_excluding_authoriser', reasonCode, outcomes }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const admin = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-140', config)
  const adminPage = await loginAs(admin, 'U-152', config)
  const firstQueue = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName, page: 1 }, { config })
  const queuePages = [firstQueue]
  const pageCount = Math.ceil(firstQueue.totalRowCount / Math.max(1, firstQueue.rows.length))
  for (let current = 2; current <= pageCount; current++) queuePages.push(await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName, page: current }, { config }))
  const daysByDate = new Map<string, WorkDay>()
  for (const queue of queuePages) for (const row of queue.rows as QueueRow[]) {
    if (aliasByName.get(String(row.person_name_ar ?? '')) !== 'E18') continue
    const date = findJulyDates(row).find((value) => /^2026-07-\d{2}$/.test(value))
    const seconds = Number(row.evidence?.['unauthorised_seconds'] ?? 0)
    if (!date || seconds <= 0) continue
    const existing = daysByDate.get(date)
    daysByDate.set(date, { alias: 'E18', date, seconds: (existing?.seconds ?? 0) + seconds })
  }
  const workDays = [...daysByDate.values()].sort((left, right) => left.date.localeCompare(right.date))
  if (!sourceNameByAlias.E18 || workDays.length === 0) throw new Error('No open E18 July overtime queue rows remain to authorize.')

  const reasonRows = await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
  let hasReason = reasonRows.some((row) => Object.values(row).includes(reasonCode))
  if (!hasReason) {
    await a21.addReasonCode(adminPage, { domain: 'overtime_authorization', code: reasonCode, nameAr: reasonName, nameEn: 'Phosphate July 2026 OT coverage', requiresNote: true }, { config })
    const refreshed = await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
    hasReason = refreshed.some((row) => Object.values(row).includes(reasonCode))
  }
  if (!hasReason) throw new Error('A-21 did not show the OT-01 reason after the UI save.')

  const authorisations = new Map<string, string>()
  for (const day of workDays) {
    const created = await a17.createPersonDayAuthorization(page, {
      siteName, departmentName, personAlias: sourceNameByAlias.E18, date: day.date,
      hoursCeiling: (day.seconds / 3600).toFixed(2), reasonText: reasonName,
      note: `اختبار تغطية QA للمعرّف E18 في ${day.date}؛ عمل إضافي على يوم مجدول فقط. التفويض لا يشمل أيام الراحة غير المقبولة.`,
      attachmentPath,
    }, { config })
    if (created.status < 200 || created.status >= 300 || !created.id) throw new Error(`A-17 did not return a usable authorization for E18 ${day.date}.`)
    authorisations.set(day.date, created.id)
    outcomes.push({ alias: day.alias, date: day.date, status: 'authorized', scope: created.scopeKind, hoursCeiling: (day.seconds / 3600).toFixed(2), requester: 'another_active_staff', authorizerRole: 'project_manager', reasonCode })
    save()
  }

  for (const day of workDays) {
    let matching: QueueRow | undefined
    const first = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName, page: 1 }, { config })
    const pages = Math.ceil(first.totalRowCount / Math.max(1, first.rows.length))
    const queuePages = [first]
    for (let current = 2; current <= pages; current++) queuePages.push(await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName, page: current }, { config }))
    for (const queue of queuePages) {
      matching = queue.rows.find((row) => aliasByName.get(String(row.person_name_ar ?? '')) === day.alias && findJulyDates(row).includes(day.date)) as QueueRow | undefined
      if (matching) break
    }
    if (!matching) {
      outcomes.push({ alias: day.alias, date: day.date, status: 'resolved_after_authorization', verification: 'absent_from_T7_open_queue' })
      save()
      continue
    }
    await t7.openItem(page, { id: matching.id }, { config })
    const attached = await t7.attachAuthorisation(page, { authorisationId: authorisations.get(day.date)! }, { config })
    const success = attached.status >= 200 && attached.status < 300
    outcomes.push({ alias: day.alias, date: day.date, status: success ? 'resolved' : 'partial', decision: 'authorisation_attached', httpStatus: attached.status, verification: success ? 'T7 resolution response' : 'resolution response was non-2xx' })
    save()
  }
} finally {
  save()
  await closeContext(admin)
  await closeContext(context)
  await browser.close()
}
