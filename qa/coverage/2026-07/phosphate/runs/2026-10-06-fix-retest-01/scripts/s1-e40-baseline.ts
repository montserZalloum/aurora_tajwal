// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// One-off read-only probe: determine whether the cloned T-2 grid exposes E40's missing July attendance.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('E40 probe requires guarded DB A.')
const cohortPath = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const source = execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E40'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']", cohortPath, inventoryPath], {encoding:'utf8'}).trim()
const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
const browser = await launchBrowser(config)
const context = await createContext(browser, {config,userId:'U-121'})
try {
 const page = await loginAs(context,'U-121',config)
 const scope={date:'2026-07-01',site:'الفوسفات — الشيدية',department:'الفوسفات'}
 const readiness=await t2.readDailySheetReadiness(page,scope,{config})
 const blockers=readiness.blockers.map(b=>({alias:normalize(b.employee.display_name).includes(normalize(source))?'E40':'other',kind:b.kind,day:b.day,resolverLinkPresent:Boolean(b.resolution)}))
 const sheet=await t2.readDailySheet(page,scope,{config})
 const rows=sheet.rows.filter(r=>normalize(String(r['اسم الموظف والمسمى التعاقدي']??'')).includes(normalize(source)))
 const row=rows[0]
 const result={buildCommit:'b3abd7b17180082ec1988a64c944ee012d85e735',database:config.expectedDb,actorRole:'preparer',date:scope.date,ready:readiness.ready,signDisabled:readiness.signDisabled,signReasonKind:readiness.signReason? 'present':'absent',blockers,gridE40RowCount:rows.length,rowState:row?.['حالة اليوم']??null,rowHours:row?.['الساعات المعتمدة']??null,rowSource:row?.['المصدر']??null,rowAction:row?.['إجراء']??null}
 writeFileSync(`${config.runDir}/data/s1-e40-baseline.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {await closeContext(context);await browser.close()}
