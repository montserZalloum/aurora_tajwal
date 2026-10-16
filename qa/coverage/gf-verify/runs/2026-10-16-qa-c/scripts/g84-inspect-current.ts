import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_sickpay') throw new HarnessError('CONFIGURATION', 'G84 current readback requires the lane-owned Maint computed clone.')
const file = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
const people = JSON.parse(readFileSync(file, 'utf8')) as Person[]
const selected = ['N02', 'N03'].map((alias) => {
  const row = people.find((person) => person.alias === alias)
  if (!row) throw new HarnessError('CONFIGURATION', `Missing Maint alias ${alias}.`)
  return row
})
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = selected.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text)`).join(',')
const sql = `
WITH people(alias,person_id) AS (VALUES ${values}),
types AS (
  SELECT kind,name_ar,annual_entitlement_days::text AS annual_entitlement_days,accrual_rule,
    expires_with_contract_year
  FROM leave_type WHERE archived_at IS NULL AND kind IN ('sick','annual')
),
balances AS (
  SELECT p.alias,lt.kind,lb.as_of::text AS as_of,lb.contract_year_anchor::text AS anchor,lb.source,
    lb.opening_days::text AS opening_days,lb.accrued::text AS accrued,lb.taken::text AS taken,
    lb.unpaid_days::text AS unpaid_days,lb.adjusted::text AS adjusted,lb.available::text AS available
  FROM people p JOIN leave_balance lb ON lb.person_id=p.person_id
  JOIN leave_type lt ON lt.id=lb.leave_type_id
),
requests AS (
  SELECT p.alias,lt.kind,lr.from_date::text AS from_date,lr.to_date::text AS to_date,
    lr.days::text AS days,lr.entitlement_days_taken::text AS entitlement_days_taken,
    lr.unpaid_days::text AS unpaid_days,lr.status,lr.capped_at_balance
  FROM people p JOIN leave_request lr ON lr.person_id=p.person_id
  JOIN leave_type lt ON lt.id=lr.leave_type_id
  WHERE lr.from_date < DATE '2026-06-01' AND lr.to_date >= DATE '2026-05-01'
),
contracts AS (
  SELECT p.alias,ec.effective_from::text AS effective_from,ec.effective_to::text AS effective_to,
    ec.pay_rate::text AS pay_rate,ec.pay_rate_kind
  FROM people p JOIN employment_contract ec ON ec.person_id=p.person_id
)
SELECT json_build_object('database',current_database(),'serverDate',current_date::text,
  'types',COALESCE((SELECT json_agg(row_to_json(types)) FROM types),'[]'::json),
  'balances',COALESCE((SELECT json_agg(row_to_json(balances) ORDER BY alias,kind,as_of) FROM balances),'[]'::json),
  'requests',COALESCE((SELECT json_agg(row_to_json(requests) ORDER BY alias,from_date) FROM requests),'[]'::json),
  'contracts',COALESCE((SELECT json_agg(row_to_json(contracts) ORDER BY alias,effective_from) FROM contracts),'[]'::json)
)::text
`
const result = JSON.parse(readonlyQuery(sql, { name: 'g84-current-entitlement-date-debug', config }).result.trim()) as Record<string, unknown>
const outputPath = path.join(config.runDir, 'data', 'g84-current-entitlement-debug.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G84 CURRENT DEBUG ${JSON.stringify({ database: result.database, serverDate: result.serverDate,
  balanceRows: Array.isArray(result.balances) ? result.balances.length : null,
  requestRows: Array.isArray(result.requests) ? result.requests.length : null,
  contracts: Array.isArray(result.contracts) ? (result.contracts as unknown[]).length : null,
  types: Array.isArray(result.types) ? (result.types as unknown[]).length : null, output: path.basename(outputPath) })}\n`)
