import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p5, s1 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_proration_april' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'The derived April control requires its dedicated gfvc proration clone on ports 3743/4943.')
}
const sourceDir = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01')
const people = JSON.parse(readFileSync(path.join(sourceDir, 'data/registered-people.json'), 'utf8')) as Person[]
const person = people.find((row) => row.alias === 'N07')
if (!person) throw new HarnessError('CONFIGURATION', 'Maint May N07 is missing from the source alias map.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const beforeRaw = readonlyQuery(`
  SELECT json_build_object(
    'currentStart',ec.effective_from::text,
    'activePrimaryCount',(SELECT count(*) FROM employment_contract c
      WHERE c.person_id=ec.person_id AND c.is_primary=true AND c.status='active')
  )::text
    FROM employment_contract ec
   WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary=true AND ec.status='active'
   ORDER BY ec.effective_from,ec.id LIMIT 1
`, { name: 'g84-derived-april-before-setup', config }).result.trim()
if (!beforeRaw) throw new HarnessError('CONFIGURATION', 'The derived April control could not find N07’s active primary contract.')
const before = JSON.parse(beforeRaw) as { currentStart: string; activePrimaryCount: number }
if (before.currentStart !== '2026-05-01' || before.activePrimaryCount !== 1) {
  throw new HarnessError('CONFIGURATION', `The derived control expected one May 1 contract but found ${JSON.stringify(before)}.`)
}
const contractId = readonlyQuery(`
  SELECT ec.id FROM employment_contract ec
   WHERE ec.person_id=${quote(person.personId)} AND ec.is_primary=true AND ec.status='active'
     AND ec.effective_from=DATE '2026-05-01' AND ec.effective_to IS NULL
`, { name: 'g84-derived-april-contract-key', config }).result.trim()
if (!contractId) throw new HarnessError('DATABASE', 'The derived April contract key did not resolve exactly.')
const update = executePsql(config, `
  UPDATE employment_contract
     SET effective_from=DATE '2026-04-01'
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
    'annualEntitlement',(SELECT lt.annual_entitlement_days::text FROM leave_type lt WHERE lt.kind='annual' AND lt.archived_at IS NULL ORDER BY lt.id LIMIT 1),
    'activePrimaryContracts',(SELECT count(*) FROM employment_contract c WHERE c.person_id=ec.person_id AND c.is_primary=true AND c.status='active'),
    'essAccountStatus',(SELECT ua.status FROM user_account ua WHERE ua.login='QA-GFVC-S1-N07' AND ua.person_id=ec.person_id)
  )::text
    FROM employment_contract ec WHERE ec.id=${quote(contractId)}
`, { name: 'g84-derived-april-sql-readback', config })
const sqlReadback = JSON.parse(sql.result.trim()) as {
  database: string; contractStart: string; annualPolicy: string; annualEntitlement: string
  activePrimaryContracts: number; essAccountStatus: string | null
}
if (sqlReadback.database !== config.expectedDb || sqlReadback.contractStart !== '2026-04-01'
  || sqlReadback.annualPolicy !== 'annual_grant_prorated_first_year' || sqlReadback.annualEntitlement !== '14.00'
  || sqlReadback.activePrimaryContracts !== 1 || sqlReadback.essAccountStatus !== 'active') {
  throw new HarnessError('DATABASE', `The derived April fixture readback differs from setup: ${JSON.stringify(sqlReadback)}.`)
}

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
const login = 'QA-GFVC-S1-N07'
const passwordPath = path.join(config.runDir, 'auth', 'gfvc-s1-n07-password.txt')
const password = readFileSync(passwordPath, 'utf8').trim()
const essContext = await createContext(browser, { config, userId: login })
let output: Record<string, unknown>
try {
  const hr = await loginAs(hrContext, 'QA-MAINT05-HR', config)
  const p5Summary = await p5.readSummary(hr, { person: person.jobNumber, asOf: '2026-12-31' }, {
    config, evidence: 'full', evidenceKey: 'g84-proration-april-p5-10-50',
  }) as { balanceRows: number; requestRows: number }
  const table = hr.locator('main table').last()
  const p5Rows = await table.evaluate((node) => [...node.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())))
  const annualP5 = p5Rows.find((row) => row[0]?.includes('إجازة سنوية'))
  if (Number(annualP5?.[4]) !== 10.5 || Number(annualP5?.[8]) !== 10.5) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', `The derived April P-5 balance was ${JSON.stringify(annualP5 ?? null)}; expected 10.50.`)
  }
  await table.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-proration-april-p5-10-50.png'), animations: 'disabled' })

  process.env.SEED_DEFAULT_PASSWORD = password
  const ess = await loginAs(essContext, login, config)
  const balances = await s1.readLeaveBalances(ess, { config, evidence: 'full', evidenceKey: 'g84-proration-april-s1-10-50' }) as {
    rows: Array<{ leaveType: string; available: string | null; availableText: string; unpaidDays: string | null }>
    empty: boolean
  }
  const annualS1 = balances.rows.find((row) => row.available === '10.50')
  if (!annualS1) throw new HarnessError('UI_FEEDBACK_MISMATCH', `The derived April S-1 balance rows did not contain 10.50: ${JSON.stringify(balances.rows)}.`)
  await ess.screenshot({ path: path.join(config.runDir, 'screenshots', 'g84-proration-april-s1-10-50.png'), fullPage: true, animations: 'disabled' })

  output = {
    database: config.expectedDb,
    alias: person.alias,
    actors: ['QA-MAINT05-HR', login],
    caseType: 'DERIVED one-variable fixture; all 42 source contracts start 2026-05-01',
    fixtureChange: { field: 'employment_contract.effective_from', from: before.currentStart, to: '2026-04-01', otherContractFieldsChanged: false },
    oracle: { source: 'owner decision 16 Oct; docs/requirements.md:793-795', formula: '14 × 9 / 12', expectedEntitlement: 10.5, expectedAvailable: 10.5 },
    policy: { rule: sqlReadback.annualPolicy, annualEntitlement: sqlReadback.annualEntitlement },
    p5: { summary: p5Summary, annualBalanceRow: annualP5 },
    s1: { balances, annualBalance: annualS1 },
    sqlReadback: { ...sqlReadback, evidence: sql.path },
    evidence: {
      p5Screenshot: 'screenshots/g84-proration-april-p5-10-50.png',
      s1Screenshot: 'screenshots/g84-proration-april-s1-10-50.png',
      p5Trace: 'traces/g84-proration-april-p5-10-50.zip',
      s1Trace: 'traces/g84-proration-april-s1-10-50.zip',
    },
    pass: true,
  }
} finally {
  await closeContext(hrContext)
  await closeContext(essContext)
  await browser.close()
}

for (const traceName of ['g84-proration-april-p5-10-50.zip', 'g84-proration-april-s1-10-50.zip']) {
  sanitizeTraceArchive(path.join(config.runDir, 'traces', traceName), { identifiers: [person.personId, person.jobNumber, login] })
}
const outputPath = path.join(config.runDir, 'data', 'g84-proration-april-control.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
