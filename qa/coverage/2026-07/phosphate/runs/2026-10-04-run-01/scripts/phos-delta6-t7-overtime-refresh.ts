import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a17, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const expectedPath = `${runDir}/calc/expected.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 overtime refresh refuses a non-Phosphate QA database.')
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const aliases = new Set(cohort.employees.map((row) => row.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasByName = new Map(Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([alias, name]) => [name, alias]))
type ExpectedEmployee = { alias: string; system_calculation: { daily_classification: Array<{ date: string; overtime_hours: string }> } }
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { employees: ExpectedEmployee[] }
const expectedHours = new Map<string, number>()
for (const employee of expected.employees.filter((row) => aliases.has(row.alias))) {
  for (const day of employee.system_calculation.daily_classification) expectedHours.set(`${employee.alias}/${day.date}`, Number(day.overtime_hours))
}
const site = { siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }
const kind = 'unauthorised_overtime'
type QueueRow = { id: string; person_name_ar?: string; status?: string; subject_ref?: Record<string, unknown>; evidence?: Record<string, unknown> }
const targetDate = (row: QueueRow): string => {
  const value = row.subject_ref?.entry_date
  return typeof value === 'string' && /^2026-07-\d{2}$/.test(value) ? value : ''
}
const outcomes: Array<Record<string, unknown>> = []
const persist = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/t7-post-authorization-overtime-decisions.json`, `${JSON.stringify({ screen: 'T-7 reviewer decisions via shared list/open/resolve actions; project_manager U-140', rules: 'Attach exact A-17 authorization when expected daily overtime is positive; otherwise accept_unauthorised without granting or paying it.', outcomes }, null, 2)}\n`, { mode: 0o600 })
}
const safeProductError = (error: unknown) => {
  const detail = error instanceof Error ? error as Error & { kind?: string; status?: number; payload?: unknown } : null
  const payload = detail?.payload && typeof detail.payload === 'object' ? detail.payload as Record<string, unknown> : {}
  const body = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : payload
  return { errorKind: detail?.kind ?? detail?.name ?? 'UnknownError', httpStatus: detail?.status, payloadCode: body.code }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const first = await t7.listQueueByKind(page, { kind, ...site, page: 1 }, { config })
  const pageSize = Math.max(1, first.rows.length)
  const pageCount = Math.ceil(first.totalRowCount / pageSize)
  const snapshotPages = new Map<number, QueueRow[]>([[1, first.rows as QueueRow[]]])
  for (let pageNumber = 2; pageNumber <= pageCount; pageNumber += 1) {
    const result = await t7.listQueueByKind(page, { kind, ...site, page: pageNumber }, { config })
    snapshotPages.set(pageNumber, result.rows as QueueRow[])
  }
  const eligible = [...snapshotPages.entries()].flatMap(([pageNumber, rows]) => rows.flatMap((row) => {
    const alias = aliasByName.get(String(row.person_name_ar ?? ''))
    const date = targetDate(row)
    const evidence = row.evidence ?? {}
    if (!alias || !aliases.has(alias) || date.slice(0, 7) !== '2026-07') return []
    if (row.status !== 'open' || evidence.policy !== 'required' || evidence.policy_note !== 'no_authorisation') {
      throw new Error(`T-7 July overtime item for ${alias} does not match required/no_authorisation.`)
    }
    return [{ pageNumber, id: row.id, alias, date, unauthorisedSeconds: Number(evidence.unauthorised_seconds ?? 0) }]
  }))
  const expectedCount = first.totalRowCount
  if (eligible.length !== expectedCount) throw new Error(`Expected every open T-7 overtime item to map to the cohort; got ${eligible.length} of ${expectedCount}.`)

  const locate = async (id: string) => {
    const opening = await t7.listQueueByKind(page, { kind, ...site, page: 1 }, { config })
    const currentPages = Math.ceil(opening.totalRowCount / Math.max(1, opening.rows.length))
    if (opening.rows.some((row) => row.id === id)) return 1
    for (let pageNumber = 2; pageNumber <= currentPages; pageNumber += 1) {
      const result = await t7.listQueueByKind(page, { kind, ...site, page: pageNumber }, { config })
      if (result.rows.some((row) => row.id === id)) return pageNumber
    }
    return 0
  }
  for (let pageNumber = pageCount; pageNumber >= 1; pageNumber -= 1) {
    const pageItems = eligible.filter((item) => item.pageNumber === pageNumber)
    for (const item of pageItems) {
      let authorizationId: string | null = null
      const referenceHours = expectedHours.get(`${item.alias}/${item.date}`) ?? 0
      if (referenceHours > 0) {
        const person = nameByAlias[item.alias]
        if (person) {
          try {
            const authorization = await a17.readPersonDayAuthorization(page, { siteName: site.siteName, person, date: item.date }, { config })
            if (authorization.found && Math.abs(Number(authorization.hoursCeiling) - referenceHours) < 0.00005) authorizationId = authorization.id ?? null
          } catch (error) {
            outcomes.push({ alias: item.alias, date: item.date, status: 'authorization_read_blocked', ...safeProductError(error) })
            persist()
          }
        }
      }

      try {
        const currentPage = await locate(item.id)
        if (!currentPage) {
          outcomes.push({ alias: item.alias, date: item.date, status: 'already_resolved_after_authorization_refresh', decision: 'automatic' })
          persist()
          continue
        }
        await t7.listQueueByKind(page, { kind, ...site, page: currentPage }, { config })
        const detail = await t7.openItem(page, { id: item.id }, { config })
        if (detail.status !== 'open') throw new Error('T-7 item stopped being open before review.')
        if (authorizationId) {
          try {
            const attached = await t7.attachAuthorisation(page, { authorisationId }, { config })
            outcomes.push({ alias: item.alias, date: item.date, status: 'authorization_attached', decision: 'authorisation_attached', httpStatus: attached.status, referenceCeiling: referenceHours.toFixed(2), unauthorisedSecondsReviewed: item.unauthorisedSeconds })
            persist()
            continue
          } catch (error) {
            const refusal = safeProductError(error)
            const refreshedPage = await locate(item.id)
            if (!refreshedPage) {
              outcomes.push({ alias: item.alias, date: item.date, status: 'authorization_attached_after_refresh', decision: 'authorization', referenceCeiling: referenceHours.toFixed(2), unauthorisedSecondsReviewed: item.unauthorisedSeconds })
              persist()
              continue
            }
            await t7.listQueueByKind(page, { kind, ...site, page: refreshedPage }, { config })
            const reopened = await t7.openItem(page, { id: item.id }, { config }).catch(() => null)
            if (!reopened || !reopened.admissible_resolutions.includes('accepted_unauthorised')) {
              outcomes.push({ alias: item.alias, date: item.date, status: 'attach_refused_and_no_fallback', decision: 'blocked', ...refusal })
              persist()
              continue
            }
            const accepted = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
            outcomes.push({ alias: item.alias, date: item.date, status: 'authorization_ceiling_did_not_cover_system_excess', decision: 'accepted_unauthorised', httpStatus: accepted.status, referenceCeiling: referenceHours.toFixed(2), unauthorisedSecondsReviewed: item.unauthorisedSeconds, attachRefusal: refusal })
            persist()
            continue
          }
        }
        if (!detail.admissible_resolutions.includes('accepted_unauthorised')) {
          outcomes.push({ alias: item.alias, date: item.date, status: 'no_authorization_and_no_review_action', decision: 'blocked', admissibleResolutions: detail.admissible_resolutions })
          persist()
          continue
        }
        const accepted = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
        outcomes.push({ alias: item.alias, date: item.date, status: 'accepted_unauthorised', decision: 'accepted_unauthorised', httpStatus: accepted.status, referenceCeiling: referenceHours > 0 ? referenceHours.toFixed(2) : '0.00', unauthorisedSecondsReviewed: item.unauthorisedSeconds })
      } catch (error) {
        outcomes.push({ alias: item.alias, date: item.date, status: 'blocked', decision: 'unresolved', ...safeProductError(error) })
      }
      persist()
    }
  }
  const resolvedCount = outcomes.filter((row) => ['authorization_attached', 'authorization_attached_after_refresh', 'accepted_unauthorised', 'authorization_ceiling_did_not_cover_system_excess', 'already_resolved_after_authorization_refresh'].includes(String(row.status))).length
  if (resolvedCount < eligible.length) process.exitCode = 2
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
