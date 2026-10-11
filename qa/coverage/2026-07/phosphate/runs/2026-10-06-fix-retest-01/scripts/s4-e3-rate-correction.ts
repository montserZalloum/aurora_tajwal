// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// E-3 live retest using the existing shared contract actions. Person/job identifiers stay in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import * as e3 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/e3.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
const buildCommit='b3abd7b17180082ec1988a64c944ee012d85e735'
const config=loadConfig(); if(config.expectedDb!=='tajwal_qa_pfr_a') throw new Error('S4 requires guarded DB A.')
const cohort='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const name=execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E40'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']",cohort,inventory],{encoding:'utf8'}).trim()
const normalize=(v:string)=>v.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')
const browser=await launchBrowser(config);const preparer=await createContext(browser,{config,userId:'U-121'});let hr:any
try {
 const prep=await loginAs(preparer,'U-121',config)
 const day=await t2.readDailySheet(prep,{date:'2026-07-01',site:'الفوسفات — الشيدية',department:'الفوسفات'},{config})
 const rosterRow=day.rows.find(r=>normalize(String(r['اسم الموظف والمسمى التعاقدي']??'')).includes(normalize(name)))
 const personKey=String(rosterRow?.['الرقم الموحد']??'').trim()
 if(!personKey)throw new Error('E40 T-2 row lacks the searchable business key.')
 hr=await createContext(browser,{config,userId:'U-133'});const page=await loginAs(hr,'U-133',config)
 const before=await e3.readContracts(page,{person:personKey,asOf:'2026-07-01'},{config})
 if(before.contracts.length!==1)throw new Error('Expected one active E40 contract row at 2026-07-01.')
 const old=before.contracts[0]!
 const personId=new URL(page.url()).searchParams.get('person')??new URL(page.url()).searchParams.get('id')
 if(!personId||!old.id)throw new Error('E-3 did not expose its selected contract context.')
 const beforeSafe={attendanceType:old.att??'',range:old.range??'',rate:old.rate??'',rowCount:before.contracts.length}
 const amended=await e3.amendContract(page,{person:personKey,personId,contract:old.id,newRate:'36.4839',effectiveFrom:'2026-07-01',reason:'تصحيح سعر اليوميات من بداية العقد وفق الأجر اليومي المعتمد.',asOf:'2026-07-01',correctionFromStart:true},{config})
 const after=await e3.readContracts(page,{person:personKey,personId,asOf:'2026-07-01'},{config})
 const fresh=after.contracts[0]
 const ids=[old.id,...after.contracts.map(row=>row.id)].filter(Boolean)
 const literals=ids.map(id=>`'${id.replaceAll("'","''")}'`).join(',')
 const sql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','event_count',count(*),'events',COALESCE(json_agg(json_build_object('action',action,'reason_present',(reason IS NOT NULL AND btrim(reason)<>''),'before_rate',before->>'pay_rate','after_rate',after->>'pay_rate') ORDER BY at),'[]'::json)) FROM audit_event WHERE entity_type='employment_contract' AND entity_id IN (${literals}) AND at>now()-interval '10 minutes'`,{name:'s4-e3-contract-audit',config})
 await page.evaluate((source)=>{const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let node=walk.nextNode();while(node){let value=node.nodeValue??'';value=value.replaceAll(source,'E40').replace(/[0-9]{5,}/g,'[masked]');node.nodeValue=value;node=walk.nextNode()}const style=document.createElement('style');style.textContent='aside,header{display:none!important} input,textarea{color:transparent!important;text-shadow:none!important}';document.head.appendChild(style)},name)
 await page.screenshot({path:`${config.runDir}/screenshots/s4-e3-rate-correction.png`,fullPage:true,animations:'disabled'})
 writeFileSync(`${config.runDir}/screenshots/s4-e3-rate-correction.json`,`${JSON.stringify({buildCommit,database:config.expectedDb,actorRole:'HR',alias:'E40',masked:true},null,2)}\n`,{mode:0o600})
 const result={buildCommit,database:config.expectedDb,actorRole:'HR',alias:'E40',correction:{httpStatus:amended.status,reasonProvided:true,effectiveFrom:'2026-07-01',before:beforeSafe,after:{attendanceType:fresh?.att??'',range:fresh?.range??'',rate:fresh?.rate??'',rowCount:after.contracts.length},sameContractRow:Boolean(fresh&&fresh.id===old.id),auditSqlFile:sql.path.split('/').slice(-1)[0]}}
 writeFileSync(`${config.runDir}/data/s4-e3-rate-correction.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {await closeContext(preparer);if(hr)await closeContext(hr);await browser.close()}
