import { readFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'

type SourcePerson = { alias: string; personId: string }
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Attendance scan requires the imported-stage guarded GDP QA clone.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const tuples = people.map((person) => `('${person.alias}','${person.personId.replaceAll("'", "''")}')`).join(',')
const query = `
WITH target(alias, person_id) AS (VALUES ${tuples}),
contracts AS (
  SELECT t.alias, c.id AS contract_id, c.person_id, c.pay_rate::text AS salary,
         c.pay_rate_kind, c.attendance_type, c.effective_from, c.effective_to
    FROM target t JOIN employment_contract c ON c.person_id=t.person_id
   WHERE c.effective_from <= DATE '2026-05-31'
     AND (c.effective_to IS NULL OR c.effective_to >= DATE '2026-05-01')
     AND c.status='active'
), work_attendance AS (
  SELECT DISTINCT c.alias, c.contract_id, c.salary, c.pay_rate_kind, c.attendance_type,
         ar.entry_date, ar.payable_seconds, ar.source_flag, pd.day_kind
    FROM contracts c
    JOIN attendance_record ar ON ar.person_id=c.person_id AND ar.employment_contract_id=c.contract_id
    JOIN pattern_assignment pa ON pa.employment_contract_id=c.contract_id
      AND pa.valid_from <= ar.entry_date AND (pa.valid_to IS NULL OR pa.valid_to >= ar.entry_date)
    JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date=ar.entry_date
   WHERE ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
     AND ar.payable_seconds > 0 AND NOT ar.voided_by_reattribution AND ar.source_flag='آلي' AND pd.day_kind='work'
)
SELECT COALESCE(json_agg(json_build_object('alias',alias,'salary',salary,'payRateKind',pay_rate_kind,
  'attendanceType',attendance_type,'date',entry_date,'dayKind',day_kind,'payableSeconds',payable_seconds,'source',source_flag)
  ORDER BY alias,entry_date,contract_id),'[]'::json)::text FROM work_attendance;
`
process.stdout.write(`${executePsql(config, `BEGIN READ ONLY;\n${query}\nROLLBACK;`, { applicationName: 'gdpa-imported-workday-scan' })}\n`)
