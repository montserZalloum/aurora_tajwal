import { execFileSync } from 'node:child_process'
import { mkdirSync,writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
const runDir='/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath=`${runDir}/calc/ui-cohort.json`,inventoryPath='/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby=`require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const names=JSON.parse(execFileSync('ruby',['-e',ruby,cohortPath,inventoryPath],{encoding:'utf8'})) as Record<string,string>
const quote=(x:string)=>`'${x.replaceAll("'","''")}'`
const caseSql=Object.entries(names).map(([a,n])=>`WHEN ${quote(n)} THEN ${quote(a)}`).join(' ')
const people=Object.values(names).map(quote).join(',')
const config=loadConfig()
if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('A-17 readback refuses a non-Phosphate QA database.')
const sql=`SELECT COALESCE(json_agg(json_build_object('alias',CASE p.name_ar ${caseSql} ELSE NULL END,'fromDate',to_char(oa.from_date,'YYYY-MM-DD'),'toDate',to_char(oa.to_date,'YYYY-MM-DD'),'scopeKind',oa.scope_kind,'status',oa.status,'hoursCeiling',oa.hours_ceiling::text,'consumedSeconds',oa.consumed_seconds,'authorisedAt',to_char(oa.authorised_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY p.name_ar,oa.from_date),'[]'::json)::text FROM overtime_authorization oa JOIN person p ON oa.scope_kind='person_day' AND oa.scope_ref=p.id WHERE p.name_ar IN (${people}) AND oa.from_date < DATE '2026-08-01' AND oa.to_date >= DATE '2026-07-01'`
const output=executePsql(config,`BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`,{applicationName:'tajwal-phosphate-a17-readback'})
const lines=output.split(/\r?\n/).filter(Boolean)
if(lines[0]!==config.expectedDb)throw new Error('A-17 readback connected to an unexpected database.')
const rows=JSON.parse(lines[1]??'[]')
const result={screen:'A-17 authorisation state verified by guarded read-only SQL; employee names and authorization IDs excluded',database:config.expectedDb,actorRole:'project_manager',rows}
mkdirSync(`${runDir}/data`,{recursive:true,mode:0o700})
writeFileSync(`${runDir}/data/overtime-authorization-readback.json`,`${JSON.stringify(result,null,2)}\n`,{mode:0o600})
process.stdout.write(JSON.stringify({rowCount:rows.length,rows})+'\n')
