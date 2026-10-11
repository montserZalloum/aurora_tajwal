// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
// Reads T-2/T-4 through the existing actions and compares with exact E18 punch-pair seconds.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
import * as t4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t4.js'
const config=loadConfig(); if(config.expectedDb!=='tajwal_qa_pfr2_a') throw new Error('S8 requires guarded R2 DB A')
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:config.worktree,encoding:'utf8'}).trim()
const cohort='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const name=execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']",cohort,inventory],{encoding:'utf8'}).trim()
const norm=(v:string)=>v.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/[^\p{L}\p{N}]/gu,'')
const dates=['2026-07-02','2026-07-12','2026-07-29']
const exact=JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('date',entry_date,'pairCount',pair_count,'exactSeconds',exact_seconds,'exactHours',round(exact_seconds::numeric/3600,4)::text) ORDER BY entry_date),'[]'::json) FROM (SELECT p.entry_date,count(*)::int pair_count,sum(p.duration_seconds)::int exact_seconds FROM punch_pair p JOIN punch_event i ON i.id=p.in_event_id AND i.punched_at=p.in_event_punched_at JOIN punch_event o ON o.id=p.out_event_id AND o.punched_at=p.out_event_punched_at WHERE i.raw_badge='PHO-E18' AND o.raw_badge='PHO-E18' AND p.entry_date=ANY(ARRAY[DATE '2026-07-02',DATE '2026-07-12',DATE '2026-07-29']) AND p.superseded_by_pair_id IS NULL GROUP BY p.entry_date) days`,{name:'s8-r2-exact-hours',config}).result) as Array<{date:string;pairCount:number;exactSeconds:number;exactHours:string}>
const browser=await launchBrowser(config);const prepCtx=await createContext(browser,{config,userId:'U-121'});let reviewCtx:any
try{
 const prep=await loginAs(prepCtx,'U-121',config);const t2Rows=[] as any[];let businessKey=''
 for(const date of dates){const sheet=await t2.readDailySheet(prep,{date,site:'الفوسفات — الشيدية',department:'الفوسفات'},{config});const row=sheet.rows.find((r:any)=>norm(String(r['اسم الموظف والمسمى التعاقدي']??'')).includes(norm(name))) as any;if(!row)throw new Error(`E18 T-2 table row missing for ${date}`);businessKey=String(row['الرقم الموحد']??'').trim();const grid=await t2.readDailySheetGridCell(prep,{date,site:'الفوسفات — الشيدية',department:'الفوسفات',worker:name},{config,evidence:'none'});t2Rows.push({date,recordPresent:grid.recordPresent,hours:grid.hours,locked:grid.locked,segmentCount:grid.segmentCount})}
 reviewCtx=await createContext(browser,{config,userId:'U-140'});const reviewer=await loginAs(reviewCtx,'U-140',config);const month=await t4.readEmployeeMonth(reviewer,{alias:businessKey,month:'2026-07'},{config});const monthRows=(month.rows as any[]).flatMap(x=>x.cells??[]).filter(x=>dates.includes(String(x.date))).map(x=>({date:x.date,recordPresent:Boolean(x.attendance_record_id),hours:x.hours??null,payableSeconds:x.payable_seconds?.seconds??null,locked:x.locked??null,segmentCount:Array.isArray(x.segments)?x.segments.length:0}))
 const days=dates.map(date=>({date,exact:exact.find(x=>x.date===date)??null,t2:t2Rows.find(x=>x.date===date)??null,t4:monthRows.find(x=>x.date===date)??null}))
 const result={buildCommit:commit,database:config.expectedDb,scenario:'S8 exact punch duration after E-4 remap',alias:'E18',days,run01:{activePairHours:'0.0000',differenceFromRun01Hours:exact.reduce((a,x)=>a+x.exactSeconds,0)/3600}}
 writeFileSync(`${config.runDir}/data/s8-r2-hours-readback.json`,JSON.stringify(result,null,2)+'\n',{mode:0o600});process.stdout.write(JSON.stringify(result)+'\n')
}finally{await closeContext(prepCtx);if(reviewCtx)await closeContext(reviewCtx);await browser.close()}
