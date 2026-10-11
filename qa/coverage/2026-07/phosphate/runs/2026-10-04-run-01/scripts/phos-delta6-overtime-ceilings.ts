import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const expectedPath = `${runDir}/calc/expected.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const existingPath = `${runDir}/data/overtime-authorization-readback.json`
const attachmentPath = `${runDir}/data/qa-ot-approval-fixture.pdf`
const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const reasonName = 'عمل إضافي مطلوب من العميل'
const reasonCode = 'OT-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Overtime ceiling correction refuses a non-Phosphate QA database.')

type ExpectedEmployee = { alias: string; system_calculation: { overtime_hours: string; daily_classification: Array<{ date: string; overtime_hours: string }> } }
type ExistingAuthorization = { alias: string; fromDate: string; status: string; hoursCeiling: string; consumedSeconds: number }
type Target = { alias: string; date: string; hours: string }
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const cohortAliases = new Set(cohort.employees.map((row) => row.alias))
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { employees: ExpectedEmployee[] }
const targets: Target[] = expected.employees
  .filter((employee) => cohortAliases.has(employee.alias))
  .flatMap((employee) => {
    const daily = employee.system_calculation.daily_classification
      .filter((day) => Number(day.overtime_hours) > 0)
      .map((day) => ({ alias: employee.alias, date: day.date, hours: Number(day.overtime_hours).toFixed(2) }))
    const total = daily.reduce((sum, day) => sum + Number(day.hours), 0)
    if (Math.abs(total - Number(employee.system_calculation.overtime_hours)) > 0.0001) {
      throw new Error(`Expected daily overtime does not sum to the monthly ceiling for ${employee.alias}.`)
    }
    return daily
  })
if (!targets.length) throw new Error('Expected overtime ceiling list is empty.')
const targetByKey = new Map(targets.map((target) => [`${target.alias}/${target.date}`, target]))
const current = JSON.parse(readFileSync(existingPath, 'utf8')) as { database: string; rows: ExistingAuthorization[] }
if (current.database !== config.expectedDb) throw new Error('A-17 readback was not produced from the guarded Phosphate database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const outcomes: Array<Record<string, unknown>> = []
const persist = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/overtime-ceiling-corrections.json`, `${JSON.stringify({ screen: 'A-17 person-day authorisations via shared actions; owning role U-140; source calc/expected.json daily overtime hours', reasonCode, expectedTargetCount: targets.length, outcomes }, null, 2)}\n`, { mode: 0o600 })
}
const correctReason = (alias: string, date: string, targetHours: string) =>
  `تصحيح مدخلات: تعديل سقف العمل الإضافي للمعرّف ${alias} في ${date} إلى ${targetHours} ساعة وفق ساعات الإضافي المرجعية اليومية؛ لا يشمل هذا التفويض يوم راحة.`

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const active = current.rows.filter((row) => row.status === 'authorised')
  for (const row of active) {
    const target = targetByKey.get(`${row.alias}/${row.fromDate}`)
    if (target && Math.abs(Number(row.hoursCeiling) - Number(target.hours)) < 0.00005) {
      outcomes.push({ alias: row.alias, date: row.fromDate, status: 'existing_ceiling_matches', hoursCeiling: row.hoursCeiling })
      persist()
      continue
    }
    const person = nameByAlias[row.alias]
    if (!person || row.consumedSeconds > 0) {
      outcomes.push({ alias: row.alias, date: row.fromDate, status: 'blocked', reason: !person ? 'cohort_person_not_resolved' : 'authorization_already_consumed' })
      persist()
      continue
    }
    try {
      const result = await a17.revokePersonDayAuthorization(page, {
        siteName, person, date: row.fromDate, reasonName,
        note: correctReason(row.alias, row.fromDate, target?.hours ?? '0.0000'),
      }, { config })
      outcomes.push({ alias: row.alias, date: row.fromDate, status: result.alreadyRevoked ? 'already_revoked' : 'revoked_for_input_correction', httpStatus: result.status, oldCeiling: row.hoursCeiling, targetCeiling: target?.hours ?? '0.0000' })
    } catch (error) {
      outcomes.push({ alias: row.alias, date: row.fromDate, status: 'blocked', oldCeiling: row.hoursCeiling, targetCeiling: target?.hours ?? '0.0000', errorKind: error instanceof Error ? (error as { kind?: string }).kind ?? error.name : 'UnknownError' })
    }
    persist()
  }

  for (const target of targets) {
    const existingTarget = active.find((row) => row.alias === target.alias && row.fromDate === target.date && Math.abs(Number(row.hoursCeiling) - Number(target.hours)) < 0.00005)
    if (existingTarget) continue
    const person = nameByAlias[target.alias]
    if (!person) {
      outcomes.push({ alias: target.alias, date: target.date, status: 'blocked', reason: 'cohort_person_not_resolved' })
      persist()
      continue
    }
    try {
      const created = await a17.createPersonDayAuthorization(page, {
        siteName, departmentName, personAlias: person, date: target.date, hoursCeiling: target.hours,
        reasonText: reasonName, note: correctReason(target.alias, target.date, target.hours), attachmentPath,
      }, { config })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-17 create returned HTTP ${created.status}.`)
      outcomes.push({ alias: target.alias, date: target.date, status: 'authorized_reference_ceiling', hoursCeiling: target.hours, authorizerRole: 'project_manager', reasonCode })
    } catch (error) {
      const detail = error instanceof Error ? error as Error & { kind?: string; status?: number; payload?: unknown } : null
      const payload = detail?.payload && typeof detail.payload === 'object' ? detail.payload as Record<string, unknown> : {}
      const body = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : payload
      const details = body.details && typeof body.details === 'object' ? body.details as Record<string, unknown> : {}
      const fields = Array.isArray(details.fields) ? details.fields.map((entry) => {
        const field = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
        return { path: field.path, code: field.code, message: field.message_ar ?? field.messageAr ?? field.message_en ?? field.messageEn }
      }) : []
      outcomes.push({ alias: target.alias, date: target.date, status: 'blocked', hoursCeiling: target.hours, errorKind: detail?.kind ?? detail?.name ?? 'UnknownError', httpStatus: detail?.status, payloadCode: body.code, fieldErrors: fields })
    }
    persist()
  }
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
