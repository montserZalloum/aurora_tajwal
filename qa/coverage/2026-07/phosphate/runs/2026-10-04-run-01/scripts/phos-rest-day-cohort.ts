import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const statePath = `${runDir}/data/resume-live-readback.json`
const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Rest-day cohort refuses a non-Phosphate QA database.')

type Candidate = { alias: string; date: string; accepted: boolean }
const live = JSON.parse(readFileSync(statePath, 'utf8')) as { outOfRosterCandidates?: Candidate[] }
const candidates = (live.outOfRosterCandidates ?? []).filter((row) => !row.accepted)
if (!candidates.length) throw new Error('Rest-day cohort has no unaccepted out-of-roster rows to inspect.')

const aliases = [...new Set(candidates.map((row) => row.alias))]
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];a=ARGV.drop(2);puts JSON.generate(a.to_h{|k|x=c['employees'].find{|r|r['alias']==k};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[k,y&&y['name']]})`
const sourceNameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, ...aliases], { encoding: 'utf8' })) as Record<string, string>

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<Record<string, unknown>> = []
const jobNumberByKey = new Map<string, string>()
let screenshotTaken = false

function safeFailure(error: unknown) {
  const candidate = error as { name?: unknown; kind?: unknown; status?: unknown }
  return {
    errorKind: typeof candidate?.kind === 'string' ? candidate.kind : typeof candidate?.name === 'string' ? candidate.name : 'UnknownError',
    ...(typeof candidate?.status === 'number' ? { httpStatus: candidate.status } : {}),
  }
}

function save() {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/rest-day-cohort-results.json`, `${JSON.stringify({
    screen: 'T-2', actorRole: 'project_manager', cases: outcomes,
    source: 'out-of-roster candidates read from guarded live DB; aliases resolved to displayed job-number cells in memory',
  }, null, 2)}\n`, { mode: 0o600 })
}

try {
  const page = await loginAs(context, 'U-140', config)
  const dates = [...new Set(candidates.map((row) => row.date))]
  for (const date of dates) {
    const sheet = await t2.readDailySheet(page, { date, site: siteName, department: departmentName }, { config })
    for (const candidate of candidates.filter((row) => row.date === date)) {
      const sourceName = sourceNameByAlias[candidate.alias]
      const matches = sourceName
        ? sheet.rows.filter((row) => row['اسم الموظف والمسمى التعاقدي']?.includes(sourceName))
        : []
      const jobNumber = matches.length === 1 ? matches[0]!['الرقم الموحد']?.trim() ?? '' : ''
      if (jobNumber) jobNumberByKey.set(`${candidate.alias}|${date}`, jobNumber)
    }
  }

  for (const candidate of candidates) {
    const jobNumber = jobNumberByKey.get(`${candidate.alias}|${candidate.date}`)
    if (!jobNumber) {
      outcomes.push({ ...candidate, status: 'blocked', class: 'harness', errorKind: 'SELECTOR_NOT_FOUND', rowVisible: false })
      save()
      continue
    }
    try {
      const result = await t2.acceptOutOfRosterViaDailySheet(page, {
        alias: candidate.alias, jobNumber, date: candidate.date, siteName, departmentName,
      }, { config })
      outcomes.push({ ...candidate, status: result.status >= 200 && result.status < 300 && result.acceptedVisible ? 'done' : 'partial', class: 'product', httpStatus: result.status, acceptedVisible: result.acceptedVisible, rowVisible: true })
    } catch (error) {
      const failure = safeFailure(error)
      const disabled = failure.errorKind === 'CONFIGURATION'
      outcomes.push({ ...candidate, status: 'blocked', class: disabled ? 'environment/setup' : failure.errorKind === 'ProductError' ? 'product' : 'harness', ...failure, controlState: disabled ? 'disabled' : 'not-confirmed', rowVisible: true })
      if (!screenshotTaken) {
        mkdirSync(`${runDir}/screenshots`, { recursive: true, mode: 0o700 })
        // The live UI renders real employee names; keep alias-only JSON evidence instead of a screenshot.
        screenshotTaken = true
      }
    }
    save()
    process.stdout.write(`${JSON.stringify(outcomes.at(-1))}\n`)
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
