import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`, inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const aliasByName=new Map(Object.entries(nameByAlias).map(([a,n])=>[n,a]))
const quote=(s:string)=>`'${s.replaceAll("'","''")}'`
const caseSql=Object.entries(nameByAlias).map(([a,n])=>`WHEN ${quote(n)} THEN ${quote(a)}`).join(' ')
const config=loadConfig(); if(config.expectedDb!=='tajwal_qa_phosphate') throw new Error('T-7 pending-hold read refuses non-Phosphate QA DB.')
const browser=await launchBrowser(config), context=await createContext(browser,{config,userId:'U-140'})
const rows:Array<Record<string,unknown>>=[]
try {
 const page=await loginAs(context,'U-140',config)
 for(const kind of ['unpaired_punch','orphan_out']) {
  const first=await t7.listQueueByKind(page,{kind,page:1},{config}), all=[...first.rows]
  const pages=Math.ceil(first.totalRowCount/Math.max(first.rows.length,1))
  for(let current=2;current<=pages;current++){const result=await t7.listQueueByKind(page,{kind,page:current},{config});all.push(...result.rows)}
  for(const row of all) {
   const id=String(row.id??''); if(!id) continue
   const aliasDate=JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('alias',CASE p.name_ar ${caseSql} ELSE NULL END,'date',COALESCE(to_char(pe.entry_date_provisional,'YYYY-MM-DD'),q.subject_ref->>'entry_date'),'kind',q.kind,'status',q.status)),'[]'::json)::text FROM review_queue_item q LEFT JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id' LEFT JOIN person p ON p.id=COALESCE(pe.person_id,q.subject_ref->>'person_id') WHERE q.id=${quote(id)} AND p.name_ar=ANY(ARRAY[${Object.values(nameByAlias).map(quote).join(',')}])`,{name:'phos-t7-hold-alias-date',config}).result.trim()) as Array<{alias:string|null,date:string|null,kind:string,status:string}>
   if(!aliasDate.length||!aliasDate[0]?.alias) continue
   const detail=await t7.openItem(page,{id},{config})
   const evidence=detail.evidence&&typeof detail.evidence==='object'?detail.evidence as Record<string,unknown>:{}
   rows.push({alias:aliasDate[0].alias,cases:JSON.parse(readFileSync(cohortPath,'utf8')).employees.find((e:{alias:string})=>e.alias===aliasDate[0]!.alias)?.cases_covered??[],date:aliasDate[0].date,kind:aliasDate[0].kind,status:detail.status,admissibleResolutions:detail.admissible_resolutions,evidence:Object.fromEntries(['suggested_out','suggested_out_crosses_midnight','duration_seconds','policy','policy_note','reason'].filter(k=>k in evidence).map(k=>[k,evidence[k]]))})
  }
 }
 const result={screen:'T-7 list/detail shared UI actions; readonly alias/date join only for punch-event queue rows; no person names or item keys persisted',actorRole:'project_manager',rows:rows.sort((a,b)=>String(a.alias).localeCompare(String(b.alias))||String(a.date).localeCompare(String(b.date))||String(a.kind).localeCompare(String(b.kind)))}
 mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/t7-pending-holds.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')
} finally {await closeContext(context);await browser.close()}
