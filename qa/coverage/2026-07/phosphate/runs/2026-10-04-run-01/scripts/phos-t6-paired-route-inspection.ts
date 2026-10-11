import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`
const inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const targets=[{alias:'E12',date:'2026-07-03'},{alias:'E18',date:'2026-07-02'},{alias:'E18',date:'2026-07-12'},{alias:'E18',date:'2026-07-29'}]
const config=loadConfig()
if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('T-6 route inspection refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config),context=await createContext(browser,{config,userId:'U-140'})
const results:Array<Record<string,unknown>>=[]
const clock=(value:unknown)=>typeof value==='string'?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Amman',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'unknown'
try{
 const page=await loginAs(context,'U-140',config)
 for(const target of targets){
  const person=nameByAlias[target.alias]
  if(!person)throw new Error('Missing in-memory employee mapping.')
  const data=await t6.readPunchesForPersonDay(page,{alias:person,date:target.date},{config})
  const rows=data.rows as Array<Record<string,unknown>>,pairs=data.pairs as Array<Record<string,unknown>>
  const safeRows=rows.map(row=>({clock:clock(row.punched_at),punchState:row.punch_state??null,cleaningState:row.cleaning_state??null,paired:row.paired??null}))
  const safePairs=pairs.map(pair=>({fields:Object.keys(pair).filter(k=>!/id|name|person|employee|job/i.test(k)),clocks:Object.entries(pair).filter(([k,v])=>/time|punched_at|clock/i.test(k)&&typeof v==='string'&&/T/.test(v as string)).map(([field,value])=>({field,clock:clock(value)}))}))
  results.push({alias:target.alias,date:target.date,rowCount:rows.length,pairCount:pairs.length,rows:safeRows,pairs:safePairs,availableInCount:data.availableIn.length,availableOutCount:data.availableOut.length,repairModes:data.repairModes,pairRowButtons:data.pairRowButtons,unpairReplaceControls:data.unpairReplaceControls})
 }
 const result={screen:'T-6 shared readPunchesForPersonDay; U-140; identities resolved in memory and filtered before persistence',results}
 mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700})
 writeFileSync(`${runDir}/data/t6-paired-route-inspection.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(context);await browser.close()}
