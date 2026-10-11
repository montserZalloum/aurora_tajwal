import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`, inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E25'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']`
const person=execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'}).trim()
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('T-6 completion readback refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config),context=await createContext(browser,{config,userId:'U-140'})
const localTime=(value:unknown):string|null=>{
 if(typeof value!=='string'||!value)return null
 if(/^\d{2}:\d{2}(?::\d{2})?$/.test(value))return value.slice(0,5)
 const date=new Date(value);if(Number.isNaN(date.getTime()))return null
 return new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Amman',hour:'2-digit',minute:'2-digit',hour12:false}).format(date)
}
try{
 const page=await loginAs(context,'U-140',config)
 const result=await t6.readPunchesForPersonDay(page,{alias:person,date:'2026-07-15'},{config})
 const pairs=(result.pairs as Array<Record<string,unknown>>).map(pair=>({
  inTime:localTime(pair.in_punched_at??pair.check_in_at??pair.in_at),
  outTime:localTime(pair.out_punched_at??pair.check_out_at??pair.out_at),
  method:typeof pair.method==='string'?pair.method:null,
  origin:typeof pair.origin==='string'?pair.origin:null,
 }))
 const paired=pairs.some(pair=>pair.inTime==='06:00'&&pair.outTime==='18:11')
 const safe={screen:'T-6 shared action readback; identifiers removed',actorRole:'project_manager',alias:'E25',date:'2026-07-15',punchRows:result.rows.length,pairs,sourceSupportedPairPresent:paired}
 mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/t6-completion-readback.json`,`${JSON.stringify(safe,null,2)}\n`,{mode:0o600});process.stdout.write(`${JSON.stringify(safe)}\n`)
}finally{await closeContext(context);await browser.close()}
