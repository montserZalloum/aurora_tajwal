import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/t7.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`
const inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json'; require 'yaml'; c=JSON.parse(File.read(ARGV[0])); es=YAML.load_file(ARGV[1])['employees']; puts JSON.generate(c['employees'].map{|x| y=es.find{|e| e['row']==x['salary_row']||e['dowam_sheet_row']==x['salary_row']}; {alias:x['alias'],name:y['name']}})`
const people=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Array<{alias:string;name:string}>
const nameToAlias=new Map(people.map(p=>[p.name,p.alias]))
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('T-7 details refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config);const context=await createContext(browser,{config,userId:'U-140'})
const kinds=['unpaired_punch','orphan_out','over_20h_span','over_16h_person_day','over_24h_person_day','unknown_badge','roster_mismatch','unauthorised_overtime','classification_missing','segment_conflict']
function dates(value:unknown):string[]{if(!value||typeof value!=='object')return[];const found:string[]=[];for(const nested of Object.values(value)){if(typeof nested==='string'){for(const match of nested.matchAll(/2026-07-\d{2}/g))found.push(match[0])}else if(nested&&typeof nested==='object')found.push(...dates(nested))}return[...new Set(found)]}
function periods(value:unknown):string[]{if(!value||typeof value!=='object')return[];const found:string[]=[];for(const nested of Object.values(value)){if(typeof nested==='string'){for(const match of nested.matchAll(/2026-(?:0[1-9]|1[0-2])(?:-\d{2})?/g))found.push(match[0])}else if(nested&&typeof nested==='object')found.push(...periods(nested))}return[...new Set(found)]}
const representativeDetails:Array<Record<string,unknown>>=[]
try{
 const page=await loginAs(context,'U-140',config)
  const details:Array<Record<string,unknown>>=[]
  let rail:Array<Record<string,unknown>>=[]
  for(const kind of kinds){
  const first=await t7.listQueueByKind(page,{kind,siteCode:'PH-001',siteName:'الفوسفات — الشيدية',page:1},{config})
  if(!rail.length)rail=(first.kinds as Array<Record<string,unknown>>).map(entry=>({kind:String(entry.kind??'unknown'),openCount:Number(entry.open_count??0),blocksClose:entry.blocks_close===true,detectorShipped:entry.detector_shipped===true}))
  const allRows=[...first.rows]
  const pageById=new Map(first.rows.map(row=>[row.id,1]))
  const pages=Math.ceil(first.totalRowCount/Math.max(1,first.rows.length))
  for(let current=2;current<=pages;current++){
   const next=await t7.listQueueByKind(page,{kind,siteCode:'PH-001',siteName:'الفوسفات — الشيدية',page:current},{config})
   allRows.push(...next.rows)
   for(const row of next.rows)pageById.set(row.id,current)
  }
  const items=allRows.map(row=>{
   const evidence=row.evidence&&typeof row.evidence==='object'?row.evidence as Record<string,unknown>:{ }
   const alias=nameToAlias.get(String(row.person_name_ar??''))??null
   return {alias,kind:String(row.kind??kind),status:String(row.status??'unknown'),dates:dates(row),evidenceKeys:Object.keys(evidence).sort(),candidateCount:Array.isArray(row.candidates)?row.candidates.length:0,aliasMatched:Boolean(alias),...(typeof evidence['unauthorised_seconds']==='number'?{unauthorisedSeconds:evidence['unauthorised_seconds']}:{}),...(typeof evidence['policy']==='string'?{policy:evidence['policy']}:{}),...(typeof evidence['policy_note']==='string'?{policyNote:evidence['policy_note']}:{}),...(typeof evidence['deviation_vs_roster']==='number'?{deviationVsRosterSeconds:evidence['deviation_vs_roster']}:{}),...(typeof evidence['actual_seconds']==='number'?{actualSeconds:evidence['actual_seconds']}:{}),...(typeof evidence['roster_seconds']==='number'?{rosterSeconds:evidence['roster_seconds']}:{}),...(typeof evidence['declared_seconds']==='number'?{declaredSeconds:evidence['declared_seconds']}:{}),...(typeof evidence['tolerance_seconds']==='number'?{toleranceSeconds:evidence['tolerance_seconds']}:{}),...(typeof evidence['duration_seconds']==='number'?{durationSeconds:evidence['duration_seconds']}:{}),...(typeof evidence['suggested_out_crosses_midnight']==='boolean'?{suggestedOutCrossesMidnight:evidence['suggested_out_crosses_midnight']}:{}),...(typeof evidence['suggested_out']==='string'?{suggestedOut:evidence['suggested_out']}: {})}
  })
  const inspected=new Set<string>()
  for(const row of allRows){
   const alias=nameToAlias.get(String(row.person_name_ar??''))
   if(!alias||inspected.has(alias)||!['unpaired_punch','roster_mismatch','unauthorised_overtime'].includes(kind))continue
   inspected.add(alias)
   const itemPage=pageById.get(row.id)??1
   await t7.listQueueByKind(page,{kind,siteCode:'PH-001',siteName:'الفوسفات — الشيدية',page:itemPage},{config})
   const detail=await t7.openItem(page,{id:row.id},{config})
   const evidence=detail.evidence&&typeof detail.evidence==='object'?detail.evidence as Record<string,unknown>:{}
   const evidenceSummary:Record<string,unknown>={}
   for(const key of ['actual_seconds','declared_seconds','deviation_vs_declared','deviation_vs_roster','roster_seconds','tolerance_seconds','unauthorised_seconds','authorised_seconds','policy','policy_note','duration_seconds','suggested_out_crosses_midnight']){
    const value=evidence[key]
    if(typeof value==='number'||typeof value==='boolean'||typeof value==='string')evidenceSummary[key]=value
   }
   representativeDetails.push({alias,kind:String(detail.kind??kind),status:String(detail.status??row.status??'unknown'),periods:periods(detail),evidenceKeys:Object.keys(evidence).sort(),evidenceSummary,admissibleResolutions:Array.isArray(detail.admissible_resolutions)?detail.admissible_resolutions:[]})
  }
  details.push({kind,rowCount:items.length,totalRowCount:first.totalRowCount,items})
 }
 const safe={screen:'T-7',siteCode:'PH-001',rail,details,representativeDetails}
 mkdirSync(`${runDir}/data`,{recursive:true});writeFileSync(`${runDir}/data/attendance-review-queue-safe.json`,`${JSON.stringify(safe,null,2)}\n`,{mode:0o600})
 process.stdout.write(JSON.stringify(details.map(x=>({kind:x.kind,rowCount:x.rowCount,items:(x.items as Array<Record<string,unknown>>).map(i=>({alias:i.alias,date:i.date,kind:i.kind,status:i.status,evidenceKeys:i.evidenceKeys,candidateCount:i.candidateCount,aliasMatched:i.aliasMatched}))})))+'\n')
}finally{await closeContext(context);await browser.close()}
