import { readFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'

type SourcePerson = { alias: string; personId: string }
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Workday scan requires the imported-stage guarded GDP QA clone.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const tuples = people.map((person) => `('${person.alias}','${person.personId.replaceAll("'", "''")}')`).join(',')
const query = `
WITH target(alias, person_id) AS (VALUES ${tuples}),
contracts AS (
  SELECT t.alias,c.id AS contract_id,c.person_id,c.pay_rate::text AS salary,c.pay_rate_kind,c.attendance_type
    FROM target t JOIN employment_contract c ON c.person_id=t.person_id
   WHERE c.effective_from<=DATE '2026-05-31' AND (c.effective_to IS NULL OR c.effective_to>=DATE '2026-05-01') AND c.status='active'
), dates AS (
  SELECT DISTINCT c.alias,c.contract_id,c.person_id,c.salary,c.pay_rate_kind,c.attendance_type,pd.date,pd.seconds
    FROM contracts c JOIN pattern_assignment pa ON pa.employment_contract_id=c.contract_id
     AND pa.valid_from<=DATE '2026-05-31' AND (pa.valid_to IS NULL OR pa.valid_to>=DATE '2026-05-01')
    JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
   WHERE pd.day_kind='work'
), candidates AS (
  SELECT d.*, EXISTS(SELECT 1 FROM attendance_record ar WHERE ar.person_id=d.person_id
      AND ar.employment_contract_id=d.contract_id AND ar.entry_date=d.date) AS anyAttendanceRow,
    EXISTS(SELECT 1 FROM attendance_record ar WHERE ar.person_id=d.person_id AND ar.employment_contract_id=d.contract_id
      AND ar.entry_date=d.date AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution) AS activePositiveAttendance,
    COALESCE((SELECT json_agg(json_build_object('kind',lt.kind,'status',lr.status,'from',lr.from_date,'to',lr.to_date)
      ORDER BY lr.from_date) FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id=d.person_id AND lr.status IN ('requested','approved') AND d.date BETWEEN lr.from_date AND lr.to_date),'[]'::json) AS leaves
    FROM dates d
)
SELECT COALESCE(json_agg(json_build_object('alias',alias,'salary',salary,'payRateKind',pay_rate_kind,'attendanceType',attendance_type,
  'date',date,'rosterSeconds',seconds,'anyAttendanceRow',anyAttendanceRow,'activePositiveAttendance',activePositiveAttendance,'leaves',leaves)
  ORDER BY alias,date),'[]'::json)::text FROM candidates;
`
process.stdout.write(`${executePsql(config, `BEGIN READ ONLY;\n${query}\nROLLBACK;`, { applicationName: 'gdpa-workday-candidate-scan' })}\n`)
