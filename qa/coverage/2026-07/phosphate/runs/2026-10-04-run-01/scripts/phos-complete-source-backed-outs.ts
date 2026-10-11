import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`, inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const fixtures=[
 {alias:'E04',date:'2026-07-31',existingPunchTime:'16:15',missingTime:'16:05'},
 {alias:'E25',date:'2026-07-27',existingPunchTime:'17:48',missingTime:'06:00'},
 {alias:'E25',date:'2026-07-31',existingPunchTime:'17:44',missingTime:'06:06'},
 {alias:'E37',date:'2026-07-31',existingPunchTime:'17:44',missingTime:'06:00'},
 {alias:'E39',date:'2026-07-31',existingPunchTime:'18:06',missingTime:'06:13'},
] as const
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('Source-backed completion refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config),context=await createContext(browser,{config,userId:'U-140'}),results:Array<Record<string,unknown>>=[]
const persist=()=>{const safe={screen:'T-6 completeMissingPunch shared UI action; source-backed OUT times; employee and event identifiers omitted',actorRole:'project_manager',results};mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/t6-source-backed-completions.json`,`${JSON.stringify(safe,null,2)}\n`,{mode:0o600})}
try{
 const page=await loginAs(context,'U-140',config)
 for(const fixture of fixtures){
  try{
   const result=await t6.completeMissingPunch(page,{alias:nameByAlias[fixture.alias]!,date:fixture.date,side:'complete-out',existingPunchTime:fixture.existingPunchTime,missingTime:fixture.missingTime,reasonCode:'نسيان البصمة',reasonName:'نسيان البصمة',note:`Source-backed July shift: ${fixture.existingPunchTime} IN; next-day ${fixture.missingTime} OUT.`},{config})
   if(result.status<200||result.status>=300)throw new Error(`T-6 source-backed completion failed for ${fixture.alias} ${fixture.date} (HTTP ${result.status}).`)
   results.push({alias:fixture.alias,date:fixture.date,side:'complete-out',existingPunchTime:fixture.existingPunchTime,missingTime:fixture.missingTime,reason:'forgotten-punch-worker-statement',httpStatus:result.status,outcome:'completed'})
  }catch(error){
   const failure=error as {kind?:string;status?:number;payload?:{code?:string;message_en?:string;details?:{fields?:Array<{path?:string;code?:string}>}}}
   if(failure.status!==422||failure.payload?.code!=='ValidationFailed')throw error
   results.push({alias:fixture.alias,date:fixture.date,side:'complete-out',existingPunchTime:fixture.existingPunchTime,missingTime:fixture.missingTime,reason:'forgotten-punch-worker-statement',httpStatus:failure.status,outcome:'refused',validationCode:failure.payload.details?.fields?.[0]?.code??'validation_failed',field:failure.payload.details?.fields?.[0]?.path??null,message:failure.payload.message_en??'T-6 validation refusal',classification:'input'})
  }
  persist()
 }
 process.stdout.write(`${JSON.stringify({completed:results.length,results})}\n`)
}finally{persist();await closeContext(context);await browser.close()}
