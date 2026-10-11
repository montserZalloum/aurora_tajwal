import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a21, c1, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Rest-day return-path run refuses a non-Phosphate QA database.')

const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const reasonCode = 'RC-W1'
const reasonLabel = 'الساعات لا تطابق كشف الموقع'
const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''

const sheets = [
  { alias: 'E04', date: '2026-07-03' },
  { alias: 'E18', date: '2026-07-06' },
  { alias: 'E18', date: '2026-07-07' },
  { alias: 'E04', date: '2026-07-10' },
  { alias: 'E04', date: '2026-07-17' },
  { alias: 'E18', date: '2026-07-20' },
  { alias: 'E18', date: '2026-07-21' },
  { alias: 'E04', date: '2026-07-24' },
  { alias: 'E12', date: '2026-07-28' },
  { alias: 'E12', date: '2026-07-29' },
  { alias: 'E12', date: '2026-07-30' },
  { alias: 'E12', date: '2026-07-31' },
]

const aliases = [...new Set(sheets.map((sheet) => sheet.alias))]
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];a=ARGV.drop(2);puts JSON.generate(a.to_h{|k|x=c['employees'].find{|r|r['alias']==k};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[k,y&&y['name']]})`
const sourceNameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, ...aliases], { encoding: 'utf8' })) as Record<string, string>
if (aliases.some((aliasName) => !sourceNameByAlias[aliasName])) throw new Error('A rest-day alias could not be resolved in memory for the UI action.')

const browser = await launchBrowser(config)
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const departmentHeadContext = await createContext(browser, { config, userId: 'U-112' })
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const representativeContext = await createContext(browser, { config, userId: 'qa-phos-client-rep' })
const adminContext = await createContext(browser, { config, userId: 'U-152' })
const outcomes: Array<Record<string, unknown>> = []

function failure(error: unknown) {
  const candidate = error as { name?: unknown; kind?: unknown; status?: unknown; message?: unknown }
  const kind = typeof candidate?.kind === 'string' ? candidate.kind : typeof candidate?.name === 'string' ? candidate.name : 'UnknownError'
  return {
    kind,
    classification: error instanceof ProductError ? 'product' : 'harness',
    ...(typeof candidate?.status === 'number' ? { httpStatus: candidate.status } : {}),
    ...(typeof candidate?.message === 'string' ? { message: candidate.message } : {}),
  }
}

function save() {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/rest-day-return-path.json`, `${JSON.stringify({
    screen: 'C-1',
    actorRole: 'external_client_representative',
    reasonCode,
    sheets: outcomes,
    screenshot: 'screenshots/phosphate-c1-completed-return.png',
    source: '12 distinct completed department/day sheets with the cohort out-of-roster rows; attendance row identities used only in memory',
  }, null, 2)}\n`, { mode: 0o600 })
}

type UiPage = Awaited<ReturnType<typeof loginAs>>

async function recordReapproval(sheet: { alias: string; date: string }, preparerPage: UiPage, departmentHeadPage: UiPage, hrPage: UiPage, representativePage: UiPage) {
  const key = { date: sheet.date, department: departmentName, client: clientName, site: siteName }
  const notes: Array<Record<string, unknown>> = []

  const hrReturn = await t16.reject(hrPage, { ...key, reason: { code: reasonCode, label: reasonLabel }, note: 'إرجاع متسلسل إلى مُعِدّ الكشف لقبول العمل خارج الروستر.' }, { config })
  notes.push({ role: 'hr_station', decision: 'returned_one_station', httpStatus: hrReturn.response.status })
  const headReturn = await t16.reject(departmentHeadPage, { ...key, reason: { code: reasonCode, label: reasonLabel }, note: 'إرجاع متسلسل إلى مُعِدّ الكشف لقبول العمل خارج الروستر.' }, { config })
  notes.push({ role: 'department_head_station', decision: 'returned_to_preparer', httpStatus: headReturn.response.status })

  const prepared = await t2.readDailySheet(preparerPage, { date: sheet.date, site: siteName, department: departmentName }, { config })
  const sourceName = sourceNameByAlias[sheet.alias]!
  const rowMatches = prepared.rows.filter((row) => row['اسم الموظف والمسمى التعاقدي']?.includes(sourceName))
  if (rowMatches.length !== 1) throw new Error(`T-2 did not show one preparer row for cohort alias ${sheet.alias} on ${sheet.date}.`)
  const jobNumber = rowMatches[0]!['الرقم الموحد']?.trim()
  if (!jobNumber) throw new Error(`T-2 preparer row for cohort alias ${sheet.alias} on ${sheet.date} has no displayed job number.`)
  const accepted = await t2.acceptOutOfRosterViaDailySheet(preparerPage, {
    alias: sheet.alias, jobNumber, date: sheet.date, siteName, departmentName,
  }, { config })
  if (accepted.status < 200 || accepted.status >= 300 || !accepted.acceptedVisible) throw new Error(`T-2 did not confirm out-of-roster acceptance for alias ${sheet.alias} on ${sheet.date}.`)
  notes.push({ role: 'preparer', decision: 'accepted_out_of_roster', httpStatus: accepted.status, acceptedVisible: accepted.acceptedVisible })

  const resubmitted = await t2.resubmit(preparerPage, { date: sheet.date, site: siteName, department: departmentName, route: ['رئيس القسم'] }, { config })
  notes.push({ role: 'preparer', decision: 'resubmitted', httpStatus: resubmitted.status })
  const departmentApproved = await t16.approve(departmentHeadPage, { ...key, route: ['الموارد البشرية'] }, { config })
  notes.push({ role: 'department_head_station', decision: 'approved', httpStatus: departmentApproved.status })
  const hrApproved = await t16.approve(hrPage, { ...key, route: ['ممثل العميل'] }, { config })
  notes.push({ role: 'hr_station', decision: 'approved', httpStatus: hrApproved.status })
  const clientApproved = await c1.approveSheet(representativePage, { date: sheet.date, department: departmentName, route: 'final' }, { config })
  notes.push({ role: 'client_representative_station', decision: 'approved', httpStatus: clientApproved.status })
  return notes
}

try {
  if (!seedPassword) throw new Error('The Phosphate QA seeded-account password is unavailable.')
  const adminPage = await loginAs(adminContext, 'U-152', config)
  let reasonRows = await a21.listReasonCodes(adminPage, { domain: 'workflow' }, { config })
  const reasonExists = () => reasonRows.some((row) => Object.values(row).some((value) => value.includes(reasonCode)))
  let createdThroughUi = false
  if (!reasonExists()) {
    await a21.addReasonCode(adminPage, {
      domain: 'workflow', code: reasonCode, nameAr: reasonLabel,
      nameEn: 'Hours do not match the site sheet', requiresNote: false,
    }, { config })
    createdThroughUi = true
    reasonRows = await a21.listReasonCodes(adminPage, { domain: 'workflow' }, { config })
  }
  const verifiedReason = reasonRows.some((row) => {
    const values = Object.values(row)
    return values.includes(reasonCode) && values.includes(reasonLabel)
  })
  if (!verifiedReason) throw new Error('A-21 did not show the configured RC-W1 workflow reason with its expected Arabic label.')
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/workflow-return-reason-setup.json`, `${JSON.stringify({
    screen: 'A-21', actorRole: 'super_admin', domain: 'workflow', code: reasonCode,
    label: reasonLabel, existedBeforeUiRead: !createdThroughUi, createdThroughUi,
    ...(createdThroughUi ? { workaround: 'WORKAROUND: p0 did not seed a workflow return reason; requested RC-W1 through A-21 to permit the approved-sheet return attempt.' } : {}),
  }, null, 2)}\n`, { mode: 0o600 })
  const preparerPage = await loginAs(preparerContext, 'U-121', config)
  const departmentHeadPage = await loginAs(departmentHeadContext, 'U-112', config)
  const hrPage = await loginAs(hrContext, 'U-133', config)
  process.env.SEED_DEFAULT_PASSWORD = `${seedPassword}A18-QA!2026`
  const representativePage = await loginAs(representativeContext, 'qa-phos-client-rep', config, 'external')
  process.env.SEED_DEFAULT_PASSWORD = seedPassword

  for (const sheet of sheets) {
    const result: Record<string, unknown> = {
      alias: sheet.alias,
      date: sheet.date,
      departmentCode: 'PHOSPHATE',
      stage: 'final_client_station_return',
      role: 'external_client_representative',
      control: 'إرجاع مع سبب',
    }
    try {
      const returned = await c1.rejectSheet(representativePage, {
        date: sheet.date, department: departmentName,
        reason: { code: reasonCode, label: reasonLabel },
        note: 'إرجاع الكشف إلى المُعِدّ لقبول صف عمل خارج الروستر.',
      }, { config })
      const status = returned.response.status
      result.returnAttempt = { outcome: 'returned_one_station', httpStatus: status, target: returned.returnsTo }
      try {
        const steps = await recordReapproval(sheet, preparerPage, departmentHeadPage, hrPage, representativePage)
        result.status = 'done'
        result.classification = null
        result.steps = [{ role: 'client_representative_station', decision: 'returned_one_station', httpStatus: status }, ...steps]
      } catch (error) {
        result.status = 'partial'
        Object.assign(result, { failure: failure(error) })
      }
    } catch (error) {
      const problem = failure(error)
      result.status = 'blocked'
      result.classification = problem.classification
      result.failure = { kind: problem.kind, message: problem.message }
    }
    outcomes.push(result)
    save()
    process.stdout.write(`${JSON.stringify(result)}\n`)
  }
} finally {
  process.env.SEED_DEFAULT_PASSWORD = seedPassword
  save()
  await closeContext(representativeContext)
  await closeContext(hrContext)
  await closeContext(departmentHeadContext)
  await closeContext(preparerContext)
  await closeContext(adminContext)
  await browser.close()
}
