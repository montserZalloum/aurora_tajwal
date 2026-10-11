// Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
// E-4 mapping through the shared business action; employee and device keys are memory-only.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/db.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/sql.js'
import * as e4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/e4.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t2.js'
import * as t6 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t6.js'
const buildCommit='856c5c9a234779cbc2426bc833e1d1c2abe7642d'
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_pfr2_a')throw new Error('S3 requires guarded DB A.')
const cohort='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const sourceNames=JSON.parse(execFileSync('ruby',['-e',"require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]}.to_h)",cohort,inventory],{encoding:'utf8'})) as Record<string,string>
const normalize=(value:string)=>value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/[^\p{L}\p{N}]/gu,'')
const raw=executePsql(config,`BEGIN READ ONLY; SELECT COALESCE(json_agg(json_build_object('serial',u.device_serial,'punchCount',u.punch_count,'status',u.status,'deviceName',d.name,'location',d.location) ORDER BY u.punch_count),'[]'::json)::text FROM unresolved_badge_sighting u JOIN device d ON d.serial=u.device_serial WHERE u.raw_badge='PHO-E18'; ROLLBACK;`,{applicationName:'tajwal-e2e-s3-readonly'}).split(/\r?\n/).filter(Boolean).at(-1)??'[]'
const sightings=JSON.parse(raw) as Array<{serial:string;punchCount:number;status:string;deviceName:string;location:string|null}>
const karaj=sightings.filter(item=>item.status==='open'&&item.punchCount===9)
const other=sightings.find(item=>item.serial!==karaj[0]?.serial)
if(karaj.length!==1||!other)throw new Error('E18 Karaj sighting is not uniquely present in the cloned E-4 queue.')
const karajSerial=karaj[0]!.serial
const otherSerial=other.serial
const beforeSql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','readers',(SELECT COALESCE(json_agg(json_build_object('reader',CASE WHEN u.device_serial='${karajSerial}' THEN 'Karaj' ELSE 'Restaurant' END,'status',u.status,'quarantinedPunches',u.punch_count) ORDER BY u.punch_count),'[]'::json) FROM unresolved_badge_sighting u WHERE u.raw_badge='PHO-E18'))`,{name:'s3-r2-e4-quarantine-before',config})
const browser=await launchBrowser(config);const preparer=await createContext(browser,{config,userId:'U-121'});let hr:any;let reviewer:any
try {
 const prep=await loginAs(preparer,'U-121',config)
 const sheet=await t2.readDailySheet(prep,{date:'2026-07-02',site:'الفوسفات — الشيدية',department:'الفوسفات'},{config})
 const row=sheet.rows.find(item=>normalize(String(item['اسم الموظف والمسمى التعاقدي']??'')).includes(normalize(sourceNames.E18!)))
 const personKey=String(row?.['الرقم الموحد']??'').trim();if(!personKey)throw new Error('E18 has no searchable T-2 business key.')
 hr=await createContext(browser,{config,userId:'U-133'});const hrPage=await loginAs(hr,'U-133',config)
 const mapping=await e4.mapUnknownBadge(hrPage,{deviceSerial:karajSerial,punchCount:9,personAlias:personKey,validFrom:'2026-07-01'},{config})
 if(mapping.status<200||mapping.status>=300||mapping.scope!=='site'||!mapping.siteScopeDefault||!mapping.deviceScopeOption.includes('هذا الجهاز فقط'))throw new Error('E-4 mapping did not complete with site-wide default and explicit device exception.')
 const afterSql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','readers',(SELECT COALESCE(json_agg(json_build_object('reader',g.reader,'totalPunches',g.total_punches,'resolvedPunches',g.resolved_punches,'quarantinedPunches',g.quarantined_punches,'sightingStatus',g.sighting_status) ORDER BY g.reader),'[]'::json) FROM (SELECT CASE WHEN u.device_serial='${karajSerial}' THEN 'Karaj' ELSE 'Restaurant' END reader, u.punch_count total_punches,u.status sighting_status, (SELECT count(*) FROM punch_event e WHERE e.raw_badge='PHO-E18' AND e.device_serial=u.device_serial AND e.resolution_status='resolved') resolved_punches, (SELECT count(*) FROM punch_event e WHERE e.raw_badge='PHO-E18' AND e.device_serial=u.device_serial AND e.resolution_status='quarantined') quarantined_punches FROM unresolved_badge_sighting u WHERE u.raw_badge='PHO-E18') g)`,{name:'s3-r2-e4-quarantine-after',config})
 const pairsSql=readonlyQuery(`SELECT json_build_object('buildCommit','${buildCommit}','alias','E18','pairs',COALESCE(json_agg(json_build_object('date',p.entry_date,'inReader',CASE WHEN i.device_serial='${karajSerial}' THEN 'Karaj' ELSE 'Restaurant' END,'outReader',CASE WHEN o.device_serial='${karajSerial}' THEN 'Karaj' ELSE 'Restaurant' END,'crossReader',i.device_serial<>o.device_serial,'durationSeconds',p.duration_seconds) ORDER BY p.entry_date,p.in_at),'[]'::json)) FROM punch_pair p JOIN punch_event i ON i.id=p.in_event_id AND i.punched_at=p.in_event_punched_at JOIN punch_event o ON o.id=p.out_event_id AND o.punched_at=p.out_event_punched_at WHERE i.raw_badge='PHO-E18' AND o.raw_badge='PHO-E18' AND p.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31' AND i.device_serial IN ('${karajSerial}','${otherSerial}') AND o.device_serial IN ('${karajSerial}','${otherSerial}')`,{name:'s3-r2-e4-cross-reader-pairs',config})
 reviewer=await createContext(browser,{config,userId:'U-140'});const reviewPage=await loginAs(reviewer,'U-140',config)
 const uiDays=[] as Array<Record<string,unknown>>
 for(const date of ['2026-07-02','2026-07-12','2026-07-29']){
  const read=await t6.readPunchesForPersonDay(reviewPage,{alias:personKey,date},{config})
  const events=read.rows as Array<Record<string,any>>
  const paired=read.pairs as Array<Record<string,any>>
  const cross=paired.map(pair=>{
   const inEvent=events.find(event=>event.id===pair.in_event_id)
   const outEvent=events.find(event=>event.id===pair.out_event_id)
   if(!inEvent||!outEvent)return null
   const inReader=inEvent.device_serial===karajSerial?'Karaj':'Restaurant'
   const outReader=outEvent.device_serial===karajSerial?'Karaj':'Restaurant'
   return{inReader,outReader,crossReader:inReader!==outReader,durationSeconds:pair.duration_seconds??null}
  }).filter(Boolean)
  uiDays.push({date,eventCount:events.length,resolvedEventCount:events.filter(e=>e.resolution_status==='resolved').length,pairedPunchCount:paired.length,crossReaderPairs:cross})
 }
 const before=JSON.parse(beforeSql.result) as Record<string,any>
 const after=JSON.parse(afterSql.result) as Record<string,any>
 const pairReadback=JSON.parse(pairsSql.result) as Record<string,any>
 const result={buildCommit,database:config.expectedDb,scenario:'S3 E-4 one badge two readers',actorRoles:{mapping:'HR',inspection:'project_manager'},alias:'E18',targetReader:'Karaj',quarantineBefore:before.readers,mapping:{httpStatus:mapping.status,scope:mapping.scope,siteScopeDefault:mapping.siteScopeDefault,deviceScopeOption:mapping.deviceScopeOption,reprocessReported:mapping.reprocess!==null&&mapping.reprocess!==undefined},readbackAfter:after.readers,crossReaderPairCount:(pairReadback.pairs??[]).filter((p:any)=>p.crossReader).length,crossReaderPairs:pairReadback.pairs,uiDays}
 writeFileSync(`${config.runDir}/data/s3-r2-e4-cross-reader.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
 process.stdout.write(`${JSON.stringify({buildCommit,database:config.expectedDb,alias:'E18',mappingStatus:mapping.status,scope:mapping.scope,siteScopeDefault:mapping.siteScopeDefault,quarantineAfter:after.readers,crossReaderPairCount:result.crossReaderPairCount,uiDays})}\n`)
}finally{await closeContext(preparer);if(hr)await closeContext(hr);if(reviewer)await closeContext(reviewer);await browser.close()}
