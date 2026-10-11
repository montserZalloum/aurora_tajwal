// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// One-off E-3 contract-key discovery from the shared contract reader; output is pseudonymous.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as e3 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/e3.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
const config=loadConfig(); if(config.expectedDb!=='tajwal_qa_pfr_a') throw new Error('S4 probe requires guarded DB A.')
const cohort='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const name=execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E40'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']",cohort,inventory],{encoding:'utf8'}).trim()
const browser=await launchBrowser(config); const preparer=await createContext(browser,{config,userId:'U-121'});let hr:any
try{const prep=await loginAs(preparer,'U-121',config);const day=await t2.readDailySheet(prep,{date:'2026-07-01',site:'الفوسفات — الشيدية',department:'الفوسفات'},{config});const normalize=(v:string)=>v.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');const row=day.rows.find(r=>normalize(String(r['اسم الموظف والمسمى التعاقدي']??'')).includes(normalize(name)));const job=String(row?.['الرقم الموحد']??'').trim();if(!job)throw new Error('E40 has no visible business key on T-2.');hr=await createContext(browser,{config,userId:'U-133'});const page=await loginAs(hr,'U-133',config);const read=await e3.readContracts(page,{person:job,asOf:'2026-07-01'},{config});const rows=read.contracts.map(row=>({fields:Object.keys(row),businessFields:{att:row.att??'',range:row.range??'',rate:row.rate??''}}));const result={buildCommit:'b3abd7b17180082ec1988a64c944ee012d85e735',database:config.expectedDb,actorRole:'HR',alias:'E40',asOf:'2026-07-01',rowCount:rows.length,rows};writeFileSync(`${config.runDir}/data/s4-e3-rate-baseline.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600});process.stdout.write(`${JSON.stringify(result)}\n`)}finally{await closeContext(preparer);if(hr)await closeContext(hr);await browser.close()}
