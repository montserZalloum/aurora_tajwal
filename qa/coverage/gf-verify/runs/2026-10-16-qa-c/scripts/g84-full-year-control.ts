import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_proration_full_year' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'The derived full-year control requires its dedicated gfvc proration clone on ports 3743/4943.')
}
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((row) => row.alias === 'N07')
if (!person) throw new HarnessError('CONFIGURATION', 'Maint May N07 is missing from the source alias map.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('currentStart',ec.effective_from::text,'contractCount',count(*) OVER())::text
    FROM employment_contract ec
   WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary=true AND ec.status='active'
   ORDER BY ec.effective_from,ec.id LIMIT 1
`, { name: 'g84-derived-full-year-before-setup', config }).result.trim()
if (!beforeRaw) throw new HarnessError('CONFIGURATION', 'The derived full-year control could not find N07’s active primary contract.')
const before = JSON.parse(beforeRaw) as { currentStart: string; contractCount: number }
if (before.currentStart !== '2026-05-01' || before.contractCount !== 1) {
  throw new HarnessError('CONFIGURATION', `The derived control expected one May 1 contract but found ${JSON.stringify(before)}.`)
}
const contractId = readonlyQuery(`
  SELECT ec.id FROM employment_contract ec
   WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary=true AND ec.status='active'
     AND ec.effective_from=DATE '2026-05-01' AND ec.effective_to IS NULL
`, { name: 'g84-derived-full-year-contract-key', config }).result.trim()
if (!contractId) throw new HarnessError('DATABASE', 'The derived full-year contract key did not resolve exactly.')
const update = executePsql(config, `
  UPDATE employment_contract
     SET effective_from=DATE '2026-01-01'
   WHERE id=${quote(contractId)} AND person_id=${quote(person.personId)}
     AND effective_from=DATE '2026-05-01' AND effective_to IS NULL
  RETURNING id
`, { applicationName: 'tajwal-e2e-derived-fixture' })
if (!update.trim()) throw new HarnessError('DATABASE', 'The isolated derived fixture did not change the N07 contract start.')

const sql = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'contractStart',ec.effective_from::text,
    'annualPolicy',(SELECT lt.accrual_rule FROM leave_type lt WHERE lt.kind='annual' AND lt.archived_at IS NULL ORDER BY lt.id LIMIT 1),
    'annualRequests',(SELECT count(*) FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
       WHERE lr.person_id=ec.person_id AND lt.kind='annual')
  )::text
    FROM employment_contract ec WHERE ec.id=${quote(contractId)}
`, { name: 'g84-derived-full-year-sql-readback', config })
const sqlReadback = JSON.parse(sql.result.trim()) as { database: string; contractStart: string; annualPolicy: string; annualRequests: number }
if (sqlReadback.database !== config.expectedDb || sqlReadback.contractStart !== '2026-01-01'
  || sqlReadback.annualPolicy !== 'annual_grant_prorated_first_year' || sqlReadback.annualRequests !== 0) {
  throw new HarnessError('DATABASE', `The derived full-year fixture readback differs from setup: ${JSON.stringify(sqlReadback)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
let output: Record<string, unknown>
try {
  const hr = await loginAs(context, 'QA-MAINT05-HR', config)
  const summary = await p5.readSummary(hr, { person: person.jobNumber, asOf: '2026-12-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-proration-full-year-14',
  }) as { balanceRows: number; requestRows: number }
  const table = hr.locator('main table').last()
  const rows = await table.evaluate((node) => [...node.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())))
  const annual = rows.find((row) => row[0]?.includes('إجازة سنوية'))
  const entitlement = Number(annual?.[4])
  const available = Number(annual?.[8])
  if (entitlement !== 14 || available !== 14) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', `The derived full calendar-year P-5 balance was ${JSON.stringify(annual ?? null)}; expected 14.00.`)
  }
  output = {
    database: config.expectedDb,
    alias: person.alias,
    actor: 'QA-MAINT05-HR',
    caseType: 'DERIVED one-variable fixture; all 42 source contracts start 2026-05-01',
    fixtureChange: { field: 'employment_contract.effective_from', from: before.currentStart, to: '2026-01-01', otherContractFieldsChanged: false },
    oracle: { source: 'owner decision 16 Oct; docs/requirements.md:793-795', formula: '14 × 12 / 12', expectedEntitlement: 14, expectedAvailable: 14 },
    ui: { summary, annualBalanceRow: annual },
    sqlReadback: { ...sqlReadback, evidence: sql.path },
    trace: 'traces/g84-proration-full-year-14.zip',
    pass: true,
  }
} finally {
  await closeContext(context)
  await browser.close()
}

mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g84-proration-full-year-control.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
