import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`, inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const quote=(value:string)=>`'${value.replaceAll("'","''")}'`
const caseSql=Object.entries(nameByAlias).map(([alias,name])=>`WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const people=Object.values(nameByAlias).map(quote).join(',')
const desired=new Map<string,'paired'|'discarded'>([
 ['E04|2026-07-01|orphan_out','discarded'],['E04|2026-07-28|orphan_out','discarded'],['E04|2026-07-31|unpaired_punch','discarded'],
 ['E05|2026-07-22|unpaired_punch','discarded'],['E12|2026-07-03|orphan_out','paired'],
 ['E18|2026-07-02|unpaired_punch','paired'],['E18|2026-07-12|unpaired_punch','paired'],['E18|2026-07-29|unpaired_punch','paired'],
 ['E20|2026-07-10|unpaired_punch','discarded'],['E20|2026-07-12|unpaired_punch','discarded'],['E20|2026-07-23|unpaired_punch','discarded'],
 ['E37|2026-07-01|orphan_out','discarded'],['E39|2026-07-01|orphan_out','discarded'],
])
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('T-7 punch resolution refuses non-Phosphate QA DB.')
const sql=`SELECT COALESCE(json_agg(json_build_object('itemId',q.id,'eventId',pe.id,'alias',CASE p.name_ar ${caseSql} ELSE NULL END,
 'date',COALESCE(to_char(pe.entry_date_provisional,'YYYY-MM-DD'),q.subject_ref->>'entry_date'),'kind',q.kind,'status',q.status,
 'pairId',COALESCE(pi.id,po.id)) ORDER BY p.name_ar,pe.entry_date_provisional,q.kind),'[]'::json)::text
FROM review_queue_item q JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id' JOIN person p ON p.id=pe.person_id
LEFT JOIN punch_pair pi ON pi.in_event_id=pe.id AND pi.superseded_by_pair_id IS NULL
LEFT JOIN punch_pair po ON po.out_event_id=pe.id AND po.superseded_by_pair_id IS NULL
WHERE q.status='open' AND q.kind IN ('unpaired_punch','orphan_out') AND p.name_ar IN (${people})`
const queryOutput=executePsql(config,`BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`,{applicationName:'tajwal-phosphate-t7-punch-resolution-input'})
const queryLines=queryOutput.split(/\r?\n/).filter(Boolean)
if(queryLines[0]!==config.expectedDb)throw new Error('T-7 punch resolution read connected to an unexpected database.')
const rows=JSON.parse(queryLines[1]??'[]') as Array<{itemId:string;eventId:string;alias:string;date:string;kind:string;status:string;pairId:string|null}>
const decisions=rows.filter(row=>desired.has(`${row.alias}|${row.date}|${row.kind}`)).map(row=>({...row,resolution:desired.get(`${row.alias}|${row.date}|${row.kind}`)!}))
if(decisions.length!==desired.size)throw new Error(`Expected ${desired.size} current T-7 cohort punch decisions, found ${decisions.length}.`)
const browser=await launchBrowser(config),context=await createContext(browser,{config,userId:'U-140'}),results:Array<Record<string,unknown>>=[]
const persist=()=>{const safe={screen:'T-7 resolveItem shared UI action; raw item/event/pair references were kept in memory only',actorRole:'project_manager',results};mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/t7-punch-hold-decisions.json`,`${JSON.stringify(safe,null,2)}\n`,{mode:0o600})}
try{
 const page=await loginAs(context,'U-140',config)
 for(const item of decisions){
  const list=await t7.listQueueByKind(page,{kind:item.kind,page:1},{config})
  const pageSize=Math.max(list.rows.length,1),pageCount=Math.ceil(list.totalRowCount/pageSize)
  let itemPage=0
  for(let current=1;current<=pageCount;current++){
   const data=current===1?list:await t7.listQueueByKind(page,{kind:item.kind,page:current},{config})
   if(data.rows.some(row=>row.id===item.itemId)){itemPage=current;break}
  }
  if(!itemPage)throw new Error(`T-7 UI no longer shows the expected ${item.alias} ${item.date} ${item.kind} item.`)
  if(itemPage>1)await t7.listQueueByKind(page,{kind:item.kind,page:itemPage},{config})
  const detail=await t7.openItem(page,{id:item.itemId},{config})
  if(detail.status!=='open')throw new Error(`T-7 item for ${item.alias} ${item.date} is ${detail.status}, not open.`)
  if(item.resolution==='paired'&&!item.pairId)throw new Error(`T-7 ${item.alias} ${item.date} has no active pair reference.`)
  const resolved=await t7.resolveItem(page,{resolution:item.resolution,...(item.resolution==='paired'?{reference:item.pairId!}:{})},{config})
  if(resolved.status<200||resolved.status>=300)throw new Error(`T-7 ${item.alias} ${item.date} ${item.resolution} returned HTTP ${resolved.status}.`)
  results.push({alias:item.alias,date:item.date,kind:item.kind,resolution:item.resolution,httpStatus:resolved.status})
  persist()
 }
 process.stdout.write(`${JSON.stringify({resolved:results.length,results})}\n`)
}finally{persist();await closeContext(context);await browser.close()}
