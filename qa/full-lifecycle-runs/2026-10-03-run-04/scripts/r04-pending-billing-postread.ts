import { writeFile } from 'node:fs/promises'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Pending billing post-read refuses a non-R04b database.')
const runId = '01M41P14F8NCQVTBKERMPRB1PA'
const sql = `SELECT json_build_object(
  'database',current_database(),'runId',br.id,'scopeKind',br.scope_kind,'scopeRef',br.scope_ref,'period',br.period,'status',br.status,'counts',br.counts,
  'r04LineCount',(SELECT count(*) FROM billing_line l JOIN employment_contract ec ON ec.id=l.employment_contract_id JOIN site s ON s.id=ec.site_id WHERE l.run_id=br.id AND s.code='QA-PHX-R04-S1'),
  'r04ByEmployee',(SELECT COALESCE(json_agg(json_build_object('employee',p.master_job_number,'lineCount',x.n,'amount',x.amount,'kinds',x.kinds) ORDER BY p.master_job_number),'[]'::json) FROM (SELECT l.person_id,count(*)::int AS n,sum(l.amount)::numeric(18,4)::text AS amount,json_agg(DISTINCT l.source_kind) AS kinds FROM billing_line l JOIN employment_contract ec ON ec.id=l.employment_contract_id JOIN site s ON s.id=ec.site_id WHERE l.run_id=br.id AND s.code='QA-PHX-R04-S1' GROUP BY l.person_id) x JOIN person p ON p.id=x.person_id),
  'e02July29',(SELECT json_build_object('records',count(DISTINCT l.attendance_record_id),'lines',count(*)) FROM billing_line l JOIN person p ON p.id=l.person_id WHERE l.run_id=br.id AND p.master_job_number='88162' AND l.entry_date=DATE '2026-07-29'),
  'r04Lines',(SELECT COALESCE(json_agg(json_build_object('employee',p.master_job_number,'date',to_char(l.entry_date,'YYYY-MM-DD'),'source',l.source_kind,'quantitySeconds',l.quantity_seconds,'amount',l.amount,'status',l.status,'hold',l.hold_reason) ORDER BY p.master_job_number,l.entry_date,l.hour_class),'[]'::json) FROM billing_line l JOIN employment_contract ec ON ec.id=l.employment_contract_id JOIN site s ON s.id=ec.site_id JOIN person p ON p.id=l.person_id WHERE l.run_id=br.id AND s.code='QA-PHX-R04-S1' AND l.source_kind='attendance'))
FROM billing_run br WHERE br.id='${runId}'`
const result = readonlyQuery(sql, { name: 'r04-pending-billing-postread', config })
const raw = result.result.trim()
if (!raw) throw new Error('Pending billing SQL post-read was empty.')
const readback = JSON.parse(raw)
if (readback.database !== config.expectedDb || readback.status !== 'complete' || readback.e02July29.lines !== 0) throw new Error(`Unexpected pending billing read-back: ${raw}`)
const evidence = { database: config.expectedDb, readOnly: true, outcome: 'B-1 completed despite the T-4 pending no-record day; no QA-E02 2026-07-29 attendance billing line exists.', readback, sqlEvidence: result.path }
await writeFile(`${config.runDir}/data/pending-billing-postread.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(evidence)}\n`)
