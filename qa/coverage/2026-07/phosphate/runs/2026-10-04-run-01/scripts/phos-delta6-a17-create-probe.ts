import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/errors.js'
import { a17 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('A-17 create probe refuses a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E04'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};print(y&&y['name'])`
const person = execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' }).trim()
if (!person) throw new Error('A-17 create probe cannot resolve cohort alias E04.')
const safeText = (value: unknown) => String(value ?? '').replaceAll(person, 'E04')
const result: Record<string, unknown> = { screen: 'A-17 create person-day authorization via shared UI action', alias: 'E04', date: '2026-07-01', hoursCeiling: '3.0000', actorRole: 'project_manager' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  try {
    const created = await a17.createPersonDayAuthorization(page, {
      siteName: 'الفوسفات — الشيدية', departmentName: 'الفوسفات', personAlias: person,
      date: '2026-07-01', hoursCeiling: '3.0000', reasonText: 'عمل إضافي مطلوب من العميل',
      note: 'تصحيح مدخلات: سقف العمل الإضافي وفق expected.json اليومي.',
      attachmentPath: `${runDir}/data/qa-ot-approval-fixture.pdf`,
    }, { config })
    result.status = 'created'
    result.httpStatus = created.status
    result.hoursCeiling = created.hoursCeiling
  } catch (error) {
    result.status = 'refused'
    result.errorKind = error instanceof Error ? (error as { kind?: string }).kind ?? error.name : 'UnknownError'
    if (error instanceof ProductError) {
      result.httpStatus = error.status
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : payload
      result.payloadCode = nested.code
      result.message = safeText(nested.message_ar ?? nested.messageAr ?? nested.message_en ?? nested.messageEn ?? '')
      const details = nested.details && typeof nested.details === 'object' ? nested.details as Record<string, unknown> : {}
      const fields = Array.isArray(details.fields) ? details.fields : []
      result.fieldErrors = fields.map((entry) => {
        const field = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
        return { path: field.path, code: field.code, message: safeText(field.message_ar ?? field.messageAr ?? field.message_en ?? field.messageEn ?? '') }
      })
    }
  }
} finally {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/overtime-ceiling-create-probe.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  await closeContext(context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify(result)}\n`)
