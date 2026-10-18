import { readFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'

type SourcePerson = { alias: string; jobNumber: string; personId: string }
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('Fixture inspection requires the imported-stage guarded GDP QA clone.')
const sourcePath = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as SourcePerson[]
const aliases = ['D01', 'D02', 'D03', 'D04']
const targets = aliases.map((alias) => {
  const person = source.find((candidate) => candidate.alias === alias)
  if (!person) throw new Error(`Golden fixture alias ${alias} is unavailable.`)
  return person
})
const tuples = targets.map((person) => `('${person.alias}','${person.jobNumber.replaceAll("'", "''")}','${person.personId.replaceAll("'", "''")}')`).join(',')
const query = `
WITH target(alias, job_number, person_id) AS (VALUES ${tuples}),
contracts AS (
  SELECT t.alias, t.person_id, ec.id AS contract_id, ec.pay_rate::text AS salary,
         ec.pay_rate_kind, ec.attendance_type, ec.effective_from, ec.effective_to,
         ec.legal_entity_id, ec.site_id, ec.department_id
    FROM target t JOIN employment_contract ec ON ec.person_id=t.person_id
   WHERE ec.effective_from <= DATE '2026-05-31'
     AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-05-01')
     AND ec.status='active'
),
facts AS (
  SELECT c.alias, c.salary, c.pay_rate_kind, c.attendance_type,
         s.name_ar AS site_name, d.name_ar AS department_name,
         COALESCE((SELECT json_agg(json_build_object('date',pd.date,'dayKind',pd.day_kind,'seconds',pd.seconds) ORDER BY pd.date)
           FROM pattern_assignment pa JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id
          WHERE pa.employment_contract_id=c.contract_id AND pa.valid_from<=pd.date
            AND (pa.valid_to IS NULL OR pa.valid_to>=pd.date)
            AND pd.date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'), '[]'::json) AS roster,
         COALESCE((SELECT json_agg(json_build_object('date',ar.entry_date,'payableSeconds',ar.payable_seconds,'source',ar.source_flag) ORDER BY ar.entry_date)
           FROM attendance_record ar WHERE ar.person_id=c.person_id AND ar.employment_contract_id=c.contract_id
            AND ar.entry_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'
            AND ar.payable_seconds>0 AND ar.voided_by_reattribution IS NULL), '[]'::json) AS attendance,
         COALESCE((SELECT json_agg(json_build_object('type',lt.name_ar,'kind',lt.kind,'from',lr.from_date,'to',lr.to_date,'days',lr.days,'status',lr.status) ORDER BY lr.from_date)
           FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
          WHERE lr.person_id=c.person_id AND lr.from_date <= DATE '2026-05-31' AND lr.to_date >= DATE '2026-05-01'
            AND lr.status IN ('requested','approved')), '[]'::json) AS leaves,
         COALESCE((SELECT json_agg(json_build_object('type',lt.name_ar,'kind',lt.kind,'asOf',lb.as_of,'opening',lb.opening_days,'accrued',lb.accrued,'taken',lb.taken,'adjusted',lb.adjusted,'available',lb.available) ORDER BY lt.kind)
           FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
          WHERE lb.person_id=c.person_id AND lb.as_of <= DATE '2026-05-31' AND lt.archived_at IS NULL), '[]'::json) AS balances
    FROM contracts c
    JOIN site s ON s.id=c.site_id
    JOIN department d ON d.id=c.department_id
)
SELECT alias, salary, pay_rate_kind, attendance_type, site_name, department_name, roster, attendance, leaves, balances
FROM facts ORDER BY alias;
`
const result = executePsql(config, `BEGIN READ ONLY;\n${query}\nROLLBACK;`, { applicationName: 'gdpa-fixture-inspection' })
process.stdout.write(`${result}\n`)
