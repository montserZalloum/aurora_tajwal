import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type Person = { alias: string; personId: string; jobNumber: string }

const config = loadConfig()
assertGuardedDatabase(config)
if (!['tajwal_qa_gfvc_sick', 'tajwal_qa_gfvc_sickpay', 'tajwal_qa_gfvc_proration'].includes(config.expectedDb ?? '')) {
  throw new HarnessError('CONFIGURATION', 'G-84 probe requires a lane-owned Maint May database.')
}
const source = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(source, 'utf8')) as Person[]
if (people.length !== 42 || people.some((person) => !person.alias || !person.personId || !person.jobNumber)) {
  throw new HarnessError('CONFIGURATION', 'Maint May registered alias map has an unexpected shape.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = people.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text,${quote(person.jobNumber)}::text)`).join(',')
const balancesSql = `
WITH people(alias,person_id,job_number) AS (VALUES ${values}),
latest AS (
  SELECT DISTINCT ON (lb.person_id, lt.kind)
    lb.person_id, lt.kind, lb.as_of, lb.opening_days, lb.accrued, lb.taken, lb.adjusted, lb.available
  FROM leave_balance lb
  JOIN leave_type lt ON lt.id=lb.leave_type_id
  WHERE lb.as_of <= DATE '2026-05-31' AND lt.kind IN ('sick','annual') AND lt.archived_at IS NULL
  ORDER BY lb.person_id,lt.kind,lb.as_of DESC,lb.created_at DESC
),
requests AS (
  SELECT lr.person_id, lt.kind, count(*)::int AS request_count,
    coalesce(sum(lr.days),0)::text AS requested_days,
    coalesce(sum(lr.days) FILTER (WHERE lr.status='approved'),0)::text AS approved_days,
    count(*) FILTER (WHERE lr.status='requested')::int AS pending_count
  FROM leave_request lr
  JOIN leave_type lt ON lt.id=lr.leave_type_id
  WHERE lr.from_date <= DATE '2026-05-31' AND lr.to_date >= DATE '2026-05-01'
    AND lt.kind IN ('sick','annual')
  GROUP BY lr.person_id,lt.kind
),
contracts AS (
  SELECT ec.person_id,
    min(ec.effective_from)::text AS first_contract_date,
    max(ec.pay_rate) FILTER (WHERE ec.is_primary IS TRUE AND ec.effective_from <= DATE '2026-05-31'
      AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-05-01'))::text AS primary_pay_rate,
    max(ec.pay_rate_kind) FILTER (WHERE ec.is_primary IS TRUE AND ec.effective_from <= DATE '2026-05-31'
      AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-05-01')) AS primary_pay_rate_kind
  FROM employment_contract ec
  GROUP BY ec.person_id
)
SELECT coalesce(json_agg(json_build_object(
  'alias',p.alias,
  'sickAsOf',s.as_of::text,'sickOpening',s.opening_days::text,'sickAccrued',s.accrued::text,
  'sickTaken',s.taken::text,'sickAvailable',s.available::text,
  'sickRequests',coalesce(sr.request_count,0),'sickRequestedDays',coalesce(sr.requested_days,'0'),
  'sickApprovedDays',coalesce(sr.approved_days,'0'),'sickPendingRequests',coalesce(sr.pending_count,0),
  'annualAsOf',a.as_of::text,'annualOpening',a.opening_days::text,'annualAccrued',a.accrued::text,
  'annualTaken',a.taken::text,'annualAvailable',a.available::text,
  'annualRequests',coalesce(ar.request_count,0),'annualApprovedDays',coalesce(ar.approved_days,'0'),
  'hireDate',person.hire_date::text,'firstContractDate',c.first_contract_date,
  'primaryPayRate',c.primary_pay_rate,'primaryPayRateKind',c.primary_pay_rate_kind
) ORDER BY p.alias),'[]'::json)::text
FROM people p
LEFT JOIN latest s ON s.person_id=p.person_id AND s.kind='sick'
LEFT JOIN latest a ON a.person_id=p.person_id AND a.kind='annual'
LEFT JOIN requests sr ON sr.person_id=p.person_id AND sr.kind='sick'
LEFT JOIN requests ar ON ar.person_id=p.person_id AND ar.kind='annual'
LEFT JOIN person ON person.id=p.person_id
LEFT JOIN contracts c ON c.person_id=p.person_id
`
const typesSql = `SELECT coalesce(json_agg(json_build_object('kind',kind,'nameAr',name_ar,
  'annualEntitlement',annual_entitlement_days::text,'accrualRule',accrual_rule)
  ORDER BY kind,name_ar),'[]'::json)::text FROM leave_type WHERE archived_at IS NULL AND kind IN ('sick','annual')`
const balances = JSON.parse(readonlyQuery(balancesSql, { name: 'g84-maint-leave-balance-candidates', config }).result) as Array<Record<string, unknown>>
const types = JSON.parse(readonlyQuery(typesSql, { name: 'g84-maint-leave-types', config }).result) as Array<Record<string, unknown>>
const candidates = {
  sick14NoOpening: balances.filter((row) => Number(row.sickAvailable) === 14 && Number(row.sickOpening ?? 0) === 0 && Number(row.sickRequests) === 0).map((row) => row.alias),
  sick10Remaining: balances.filter((row) => Number(row.sickAvailable) === 10 && Number(row.sickRequests) > 0).map((row) => row.alias),
  annual14NoRequest: balances.filter((row) => Number(row.annualAvailable) === 14 && Number(row.annualRequests) === 0).map((row) => row.alias),
  aprilJoiners: balances.filter((row) => String(row.hireDate ?? row.firstContractDate ?? '').startsWith('2026-04-01')).map((row) => row.alias),
}
const result = { database: config.expectedDb, asOf: '2026-05-31', period: '2026-05', types, people: balances, candidates }
const output = path.join(config.runDir, 'data', `g84-preflight-${config.expectedDb}.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`G84 PREFLIGHT ${JSON.stringify({ database: config.expectedDb, people: balances.length, candidates, types: types.map((type) => ({ kind: type.kind, nameAr: type.nameAr, annualEntitlement: type.annualEntitlement, accrualRule: type.accrualRule })), output: path.basename(output) })}\n`)
