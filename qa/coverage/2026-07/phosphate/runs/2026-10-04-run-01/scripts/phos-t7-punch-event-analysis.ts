import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'

const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`, inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const quote=(value:string)=>`'${value.replaceAll("'","''")}'`
const caseSql=Object.entries(nameByAlias).map(([alias,name])=>`WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const people=Object.values(nameByAlias).map(quote).join(',')
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('T-7 punch analysis refuses non-Phosphate QA DB.')
const sql=`SELECT COALESCE(json_agg(json_build_object(
 'itemId',q.id,'eventId',pe.id,'alias',CASE p.name_ar ${caseSql} ELSE NULL END,
 'date',COALESCE(to_char(pe.entry_date_provisional,'YYYY-MM-DD'),q.subject_ref->>'entry_date'),
 'kind',q.kind,'status',q.status,'punchState',pe.punch_state,'cleaningState',pe.cleaning_state,
 'time',to_char(pe.punched_at AT TIME ZONE 'Asia/Amman','HH24:MI'),
 'pairId',COALESCE(pi.id,po.id),'pairMethod',COALESCE(pi.pairing_method,po.pairing_method),
 'pairInTime',to_char(COALESCE(pi.in_at,po.in_at) AT TIME ZONE 'Asia/Amman','HH24:MI'),
 'pairOutTime',to_char(COALESCE(pi.out_at,po.out_at) AT TIME ZONE 'Asia/Amman','HH24:MI'),'pairEntryDate',to_char(COALESCE(pi.entry_date,po.entry_date),'YYYY-MM-DD'),'pairOwnerMatchesPunch',CASE WHEN COALESCE(pi.id,po.id) IS NULL THEN NULL ELSE COALESCE(pi.person_id,po.person_id)=pe.person_id END
) ORDER BY p.name_ar,pe.entry_date_provisional,q.kind),'[]'::json)::text
FROM review_queue_item q
JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id'
JOIN person p ON p.id=pe.person_id
LEFT JOIN punch_pair pi ON pi.in_event_id=pe.id AND pi.superseded_by_pair_id IS NULL
LEFT JOIN punch_pair po ON po.out_event_id=pe.id AND po.superseded_by_pair_id IS NULL
WHERE q.status='open' AND q.kind IN ('unpaired_punch','orphan_out') AND p.name_ar IN (${people})`
const output=executePsql(config,`BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`,{applicationName:'tajwal-phosphate-t7-punch-analysis'})
const lines=output.split(/\r?\n/).filter(Boolean)
if(lines[0]!==config.expectedDb)throw new Error('T-7 analysis connected to an unexpected database.')
const raw=JSON.parse(lines[1]??'[]') as Array<Record<string,unknown>>
const safe=raw.map(row=>({alias:row.alias,date:row.date,kind:row.kind,status:row.status,punchState:row.punchState,cleaningState:row.cleaningState,time:row.time,paired:!!row.pairId,pairMethod:row.pairMethod,pairInTime:row.pairInTime,pairOutTime:row.pairOutTime,pairEntryDate:row.pairEntryDate,pairOwnerMatchesPunch:row.pairOwnerMatchesPunch}))
const companionsSql=`WITH queued AS (
 SELECT DISTINCT pe.person_id,(pe.punched_at AT TIME ZONE 'Asia/Amman')::date punch_date
 FROM review_queue_item q JOIN punch_event pe ON pe.id=q.subject_ref->>'punch_event_id'
 JOIN person p ON p.id=pe.person_id
 WHERE q.status='open' AND q.kind IN ('unpaired_punch','orphan_out') AND p.name_ar IN (${people})
), candidates AS (
 SELECT DISTINCT pe.id,CASE p.name_ar ${caseSql} ELSE NULL END alias,pe.entry_date_provisional,(pe.punched_at AT TIME ZONE 'Asia/Amman')::date punch_date,pe.punch_state,pe.cleaning_state,pe.punched_at,
  COALESCE(pi.pairing_method,po.pairing_method) pair_method,COALESCE(pi.in_at,po.in_at) pair_in,COALESCE(pi.out_at,po.out_at) pair_out,
  COALESCE(pi.entry_date,po.entry_date) pair_entry_date,COALESCE(pi.person_id,po.person_id)=pe.person_id pair_owner_matches_punch,COALESCE(pi.id,po.id) pair_id
 FROM queued q JOIN punch_event pe ON pe.person_id=q.person_id AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date BETWEEN q.punch_date-1 AND q.punch_date+1
 JOIN person p ON p.id=pe.person_id
 LEFT JOIN punch_pair pi ON pi.in_event_id=pe.id AND pi.superseded_by_pair_id IS NULL
 LEFT JOIN punch_pair po ON po.out_event_id=pe.id AND po.superseded_by_pair_id IS NULL
)
SELECT COALESCE(json_agg(json_build_object('alias',alias,'date',to_char(entry_date_provisional,'YYYY-MM-DD'),'punchDateLocal',to_char(punch_date,'YYYY-MM-DD'),'punchState',punch_state,'cleaningState',cleaning_state,
 'time',to_char(punched_at AT TIME ZONE 'Asia/Amman','HH24:MI'),'paired',pair_id IS NOT NULL,'pairMethod',pair_method,
 'pairInTime',to_char(pair_in AT TIME ZONE 'Asia/Amman','HH24:MI'),'pairOutTime',to_char(pair_out AT TIME ZONE 'Asia/Amman','HH24:MI'),'pairEntryDate',to_char(pair_entry_date,'YYYY-MM-DD'),'pairOwnerMatchesPunch',pair_owner_matches_punch) ORDER BY alias,entry_date_provisional,punched_at),'[]'::json)::text FROM candidates`
const companionsOutput=executePsql(config,`BEGIN READ ONLY; SELECT current_database(); ${companionsSql}; ROLLBACK;`,{applicationName:'tajwal-phosphate-t7-companion-punch-analysis'})
const companionLines=companionsOutput.split(/\r?\n/).filter(Boolean)
if(companionLines[0]!==config.expectedDb)throw new Error('T-7 companion analysis connected to an unexpected database.')
const companionEvents=JSON.parse(companionLines[1]??'[]') as Array<Record<string,unknown>>
const result={screen:'Readonly QA DB reconciliation of T-7 punch-event rows with active pairs; item/event/pair identifiers and employee names were kept in memory only',database:config.expectedDb,rowCount:safe.length,rows:safe,companionEvents}
mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700});writeFileSync(`${runDir}/data/t7-punch-event-analysis.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600});process.stdout.write(`${JSON.stringify(result)}\n`)
