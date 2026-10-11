import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-2 smoke fixture resolution refuses a non-Phosphate QA database.')
const alias = 'E18'
const date = '2026-07-06'
const siteName = 'الفوسفات — الشيدية'
const departmentName = 'الفوسفات'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json'; require 'yaml'; c=JSON.parse(File.read(ARGV[0])); e=YAML.load_file(ARGV[1])['employees']; x=c['employees'].find{|r|r['alias']==ARGV[2]}; abort('Cohort source mapping failed') unless x; y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']}; abort('Cohort source mapping failed') unless y; print y.fetch('name')"
const sourceName = execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, alias], { encoding: 'utf8' }).trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let jobNumber = ''
try {
  const page = await loginAs(context, 'U-140', config)
  const sheet = await t2.readDailySheet(page, { date, site: siteName, department: departmentName }, { config })
  const matches = sheet.rows.filter((row) => row['اسم الموظف والمسمى التعاقدي']?.includes(sourceName))
  if (matches.length !== 1) throw new Error(`T-2 smoke fixture resolution expected one source-name match for ${alias}; found ${matches.length}.`)
  jobNumber = matches[0]!['الرقم الموحد']?.trim() ?? ''
  if (!jobNumber) throw new Error(`T-2 smoke fixture resolution found no visible unified job number for ${alias}.`)
} finally {
  await closeContext(context)
  await browser.close()
}
process.env.TAJWAL_E2E_T2_REST_ALIAS = alias
process.env.TAJWAL_E2E_T2_REST_JOB_NUMBER = jobNumber
process.env.TAJWAL_E2E_T2_REST_DATE = date
process.env.TAJWAL_E2E_T2_REST_SITE = siteName
process.env.TAJWAL_E2E_T2_REST_DEPARTMENT = departmentName
process.argv = [process.argv[0] ?? 'node', '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/smoke.ts', '--only', 'phosphate-rest-day-acceptance']
await import('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/smoke.ts')
