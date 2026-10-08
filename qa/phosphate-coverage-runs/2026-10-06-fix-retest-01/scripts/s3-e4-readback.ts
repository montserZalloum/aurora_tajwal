// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only continuation after the E-4 site-wide mapping action completed.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t6.js'
const buildCommit='b3abd7b17180082ec1988a64c944ee012d85e735'
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_pfr_a')throw new Error('S3 readback requires guarded DB A.')
const cohort='/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const sourceName=execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']=='E18'};y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y['name']",cohort,inventory],{encoding:'utf8'}).trim()
const normalize=(value:string)=>value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/[^\p{L}\p{N}]/gu,'')
const pairReaderSqlSerial=executePsql(config,`BEGIN READ ONLY; SELECT u.device_serial FROM unresolved_badge_sighting u WHERE u.raw_badge='PHO-E18' AND (SELECT count(*) FROM punch_event e WHERE e.raw_badge=u.raw_badge AND e.device_serial=u.device_serial)=9 LIMIT 1; ROLLBACK;`,{applicationName:'tajwal-e2e-s3-readonly'}).split(/\r?\n/).filter(Boolean).at(-1)??''
if(!pairReaderSqlSerial)throw new Error('E18 Karaj sighting missing during readback.')
const readerSql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','readers',COALESCE(json_agg(json_build_object('reader',CASE WHEN q.total_punches=9 THEN 'Karaj' ELSE 'Restaurant' END,'sightingStatus',q.status,'totalPunches',q.total_punches,'resolvedPunches',q.resolved_punches,'quarantinedPunches',q.quarantined_punches) ORDER BY q.total_punches),'[]'::json)) FROM (SELECT u.status,counts.total_punches,counts.resolved_punches,counts.quarantined_punches FROM unresolved_badge_sighting u LEFT JOIN LATERAL (SELECT count(*)::int total_punches,count(*) FILTER(WHERE e.resolution_status='resolved')::int resolved_punches,count(*) FILTER(WHERE e.resolution_status='quarantined')::int quarantined_punches FROM punch_event e WHERE e.raw_badge=u.raw_badge AND e.device_serial=u.device_serial) counts ON TRUE WHERE u.raw_badge='PHO-E18') q`,{name:'s3-e4-quarantine-after-readback',config})
const pairSql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','pairs',COALESCE(json_agg(json_build_object('date',p.entry_date,'inReader',CASE WHEN i.device_serial=(SELECT device_serial FROM unresolved_badge_sighting WHERE raw_badge='PHO-E18' AND (SELECT count(*) FROM punch_event e WHERE e.raw_badge='PHO-E18' AND e.device_serial=unresolved_badge_sighting.device_serial)=9 LIMIT 1) THEN 'Karaj' ELSE 'Restaurant' END,'outReader',CASE WHEN o.device_serial=(SELECT device_serial FROM unresolved_badge_sighting WHERE raw_badge='PHO-E18' AND (SELECT count(*) FROM punch_event e WHERE e.raw_badge='PHO-E18' AND e.device_serial=unresolved_badge_sighting.device_serial)=9 LIMIT 1) THEN 'Karaj' ELSE 'Restaurant' END,'crossReader',i.device_serial<>o.device_serial,'durationSeconds',p.duration_seconds) ORDER BY p.entry_date,p.in_at),'[]'::json)) FROM punch_pair p JOIN punch_event i ON i.id=p.in_event_id AND i.punched_at=p.in_event_punched_at JOIN punch_event o ON o.id=p.out_event_id AND o.punched_at=p.out_event_punched_at WHERE i.raw_badge='PHO-E18' AND o.raw_badge='PHO-E18' AND p.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND p.superseded_by_pair_id IS NULL`,{name:'s3-e4-active-cross-reader-pairs-readback',config})
const browser=await launchBrowser(config);const preparer=await createContext(browser,{config,userId:'U-121'});let reviewer:any
try {
 const prep=await loginAs(preparer,'U-121',config);const sheet=await t2.readDailySheet(prep,{date:'2026-07-02',site:'الفوسفات — الشيدية',department:'الفوسفات'},{config})
 const row=sheet.rows.find(item=>normalize(String(item['اسم الموظف والمسمى التعاقدي']??'')).includes(normalize(sourceName)));const personKey=String(row?.['الرقم الموحد']??'').trim();if(!personKey)throw new Error('E18 T-2 key absent during readback.')
 reviewer=await createContext(browser,{config,userId:'U-140'});const page=await loginAs(reviewer,'U-140',config);const uiDays=[] as Array<Record<string,unknown>>
 for(const date of ['2026-07-02','2026-07-12','2026-07-29']){
  const read=await t6.readPunchesForPersonDay(page,{alias:personKey,date},{config});const events=read.rows as Array<Record<string,any>>;const pairs=read.pairs as Array<Record<string,any>>
  const cross=pairs.map(pair=>{const inp=events.find(event=>event.id===pair.in_event_id);const out=events.find(event=>event.id===pair.out_event_id);if(!inp||!out)return null;return{inReader:inp.device_serial===pairReaderSqlSerial?'Karaj':'Restaurant',outReader:out.device_serial===pairReaderSqlSerial?'Karaj':'Restaurant',crossReader:inp.device_serial!==out.device_serial,durationSeconds:pair.duration_seconds??null}}).filter(Boolean)
  uiDays.push({date,eventCount:events.length,resolvedEventCount:events.filter(event=>event.resolution_status==='resolved').length,pairedPunchCount:pairs.length,crossReaderPairs:cross})
 }
 const readback=JSON.parse(readerSql.result) as Record<string,any>;const pairs=JSON.parse(pairSql.result) as Record<string,any>
 const result={buildCommit,database:config.expectedDb,scenario:'S3 E-4 one badge two readers',actorRoles:{mapping:'HR',inspection:'project_manager'},alias:'E18',targetReader:'Karaj',mappingStatusClass:'2xx',scope:'site',siteScopeDefault:true,deviceScopeOption:'هذا الجهاز فقط (استثناء)',quarantineToResolved:readback.readers,crossReaderPairCount:(pairs.pairs??[]).filter((pair:any)=>pair.crossReader).length,crossReaderPairs:pairs.pairs,uiDays}
 writeFileSync(`${config.runDir}/data/s3-e4-cross-reader.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(`${JSON.stringify({buildCommit,database:config.expectedDb,alias:'E18',mappingStatusClass:'2xx',scope:'site',quarantineToResolved:readback.readers,crossReaderPairCount:result.crossReaderPairCount,uiDays})}\n`)
}finally{await closeContext(preparer);if(reviewer)await closeContext(reviewer);await browser.close()}
