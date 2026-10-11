import {execFileSync} from 'node:child_process'
import {mkdirSync,writeFileSync} from 'node:fs'
import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import {readonlyQuery} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01';const cp=`${runDir}/calc/ui-cohort.json`;const inv='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml';const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|a|a['row']==x['salary_row']||a['dowam_sheet_row']==x['salary_row']};{alias:x['alias'],name:y['name']}})`
const people=JSON.parse(execFileSync('ruby',['-e',ruby,cp,inv],{encoding:'utf8'})) as Array<{alias:string;name:string}>;const escape=(s:string)=>s.replaceAll("'","''");const aliasCase=people.map(p=>`WHEN p.name_ar='${escape(p.name)}' THEN '${p.alias}'`).join(' ');const names=people.map(p=>`'${escape(p.name)}'`).join(',')
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('Leave readback refuses non-Phosphate QA DB.')
const sql=`SELECT COALESCE(json_agg(json_build_object(
  'alias', CASE ${aliasCase} ELSE 'OUT_OF_COHORT' END,
  'leaveType', lt.code,
  'from', lr.from_date::text,
  'to', lr.to_date::text,
  'status', lr.status,
  'payPercentages', COALESCE((SELECT json_agg(value->>'pay_percentage' ORDER BY ordinality) FROM jsonb_array_elements(COALESCE(lr.tier_applied,'[]'::jsonb)) WITH ORDINALITY AS tiers(value,ordinality)), '[]'::json),
  'cappedAtBalance', lr.capped_at_balance
) ORDER BY p.name_ar, lr.from_date, lt.code), '[]'::json)::text
FROM leave_request lr JOIN person p ON p.id=lr.person_id JOIN leave_type lt ON lt.id=lr.leave_type_id
WHERE p.name_ar IN (${names}) AND lr.from_date >= DATE '2026-07-01' AND lr.from_date < DATE '2026-08-01'`
const result=readonlyQuery(sql,{name:'phos-leave-safe-readback',config}).result.trim();const rows=JSON.parse(result||'[]') as Array<Record<string,unknown>>;mkdirSync(`${runDir}/system`,{recursive:true});writeFileSync(`${runDir}/system/leaves.json`,`${JSON.stringify({period:'2026-07',rows,source:'read-only leave_request/tier readback after P-5 UI approvals; identity fields removed'},null,2)}\n`,{mode:0o600});process.stdout.write(JSON.stringify({rowCount:rows.length,rows})+'\n')
