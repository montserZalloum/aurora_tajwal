import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
type RequestRow = { id: string; alias: string; jobNumber: string; from: string; to: string; days: string; status: string }

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
const hrLogin = 'QA-MAINT05-HR'
const sickName = 'إجازة مرضية'
const aliases = ['N01', 'N07', 'N16', 'N23']
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-5 approval requires the guarded 3640/4813 stack.')
}
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Person[]
const people = aliases.map((alias) => {
  const person = registered.find((row) => row.alias === alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Missing registered ${alias}.`)
  return person
})
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const peopleValues = people.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text,${quote(person.jobNumber)}::text)`).join(',')
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-stage2-sick-${name}`, config }).result.trim()
const requestsQuery = `
  WITH people(alias,person_id,job_number) AS (VALUES ${peopleValues})
  SELECT coalesce(json_agg(json_build_object('id',lr.id,'alias',x.alias,'jobNumber',x.job_number,
    'from',lr.from_date::text,'to',lr.to_date::text,'days',lr.days::text,'status',lr.status)
    ORDER BY x.alias,lr.from_date,lr.id),'[]'::json)::text
  FROM leave_request lr
  JOIN people x ON x.person_id=lr.person_id
  JOIN leave_type lt ON lt.id=lr.leave_type_id
  JOIN legal_entity e ON e.id=lr.legal_entity_id AND e.is_default IS TRUE AND e.status='active'
  WHERE lt.name_ar=${quote(sickName)} AND lt.kind='sick' AND lt.archived_at IS NULL
    AND lr.from_date >= DATE '2026-05-01' AND lr.to_date <= DATE '2026-05-31'
`
const before = JSON.parse(query(requestsQuery, 'before')) as RequestRow[]
const pending = before.filter((row) => row.status === 'requested')
if (before.length !== 18 || pending.length !== 14 || before.filter((row) => row.status === 'approved').length !== 4) {
  throw new HarnessError('DATABASE', `Expected the existing 18 Maint sick requests (4 approved, 14 pending); got ${JSON.stringify({ total: before.length, pending: pending.length, statuses: before.map(({ alias, from, status }) => ({ alias, from, status })) })}.`)
}
if (before.some((row) => !aliases.includes(row.alias) || Number(row.days) !== 1 || row.from !== row.to)) {
  throw new HarnessError('DATABASE', `Unexpected Maint sick request row shape: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: hrLogin })
const attempts: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
let uiReadback: Array<Record<string, unknown>> = []
let after: RequestRow[] = []
let balances: Array<Record<string, unknown>> = []
try {
  const hr = await loginAs(context, hrLogin, config)
  for (const [index, row] of pending.entries()) {
    try {
      const result = await p5.approveRequest(hr, {
        person: row.jobNumber,
        requestId: row.id,
        asOf: '2026-05-31',
      }, {
        config,
        ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p5-sick-approval-first' } : {}),
      })
      if (result.status < 200 || result.status >= 300) {
        failure = { requestId: row.id, alias: row.alias, from: row.from, status: result.status, response: result.json ?? null }
        attempts.push({ requestId: row.id, alias: row.alias, from: row.from, result: 'refused', status: result.status, response: result.json ?? null })
        break
      }
      attempts.push({ requestId: row.id, alias: row.alias, from: row.from, result: 'approved', status: result.status, tierApplied: result.tierApplied, cappedAtBalance: result.cappedAtBalance })
    } catch (error) {
      const value = error as { status?: number; payload?: unknown; kind?: string }
      failure = { requestId: row.id, alias: row.alias, from: row.from, status: value.status ?? null, kind: value.kind ?? null, message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
      attempts.push({ requestId: row.id, alias: row.alias, from: row.from, result: 'refused', status: value.status ?? null, kind: value.kind ?? null, message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null })
      break
    }
  }

  for (const [index, person] of people.entries()) {
    const visible = await p5.readRequests(hr, { person: person.jobNumber, asOf: '2026-05-31' }, {
      config,
      ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p5-sick-approval-readback-n01' } : {}),
    }) as Array<{ requestId: string; leaveType: string; dateRange: string; status: string }>
    uiReadback.push({ alias: person.alias, expectedRows: before.filter((row) => row.alias === person.alias).length, rows: visible })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

after = JSON.parse(query(requestsQuery, 'after')) as RequestRow[]
balances = JSON.parse(query(`
  WITH people(alias,person_id) AS (VALUES ${people.map((person) => `(${quote(person.alias)}::text,${quote(person.personId)}::text)`).join(',')}),
       sick AS (SELECT lt.id FROM leave_type lt JOIN legal_entity e ON e.id=lt.legal_entity_id
         WHERE e.is_default IS TRUE AND e.status='active' AND lt.name_ar=${quote(sickName)} AND lt.kind='sick' AND lt.archived_at IS NULL)
  SELECT coalesce(json_agg(json_build_object('alias',p.alias,'asOf',lb.as_of::text,
    'openingDays',lb.opening_days::text,'accrued',lb.accrued::text,'taken',lb.taken::text,
    'adjusted',lb.adjusted::text,'available',lb.available::text,'contractYearAnchor',lb.contract_year_anchor::text,
    'source',lb.source,'reasonCodeId',lb.reason_code_id)
    ORDER BY p.alias,lb.as_of,lb.id),'[]'::json)::text
  FROM people p JOIN leave_balance lb ON lb.person_id=p.person_id
  JOIN sick s ON s.id=lb.leave_type_id
`, 'balance-after')) as Array<Record<string, unknown>>

const output = {
  database,
  actor: `${hrLogin} / scoped HR owning role`,
  action: 'p5.approveRequest via the UI for the 14 pending requests; p5.readRequests used for the UI readback.',
  before,
  attempts,
  failure,
  after,
  approvedCount: after.filter((row) => row.status === 'approved').length,
  pendingCount: after.filter((row) => row.status === 'requested').length,
  totalCount: after.length,
  uiReadback,
  balances,
}
const outputPath = path.join(config.runDir, 'data/stage2-sick-approvals.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`MAINT05 sick approvals ${JSON.stringify({ database, attempted: attempts.length, approved: output.approvedCount, pending: output.pendingCount, total: output.totalCount, failure: failure?.status ?? null, output: 'data/stage2-sick-approvals.json' })}\n`)
if (failure || after.length !== 18 || after.some((row) => row.status !== 'approved')) {
  throw new HarnessError('AUTOMATION', `Not all 18 sick requests are approved; inspect ${outputPath}.`)
}
