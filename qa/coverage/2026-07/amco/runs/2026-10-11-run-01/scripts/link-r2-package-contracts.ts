import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('Package linkage requires guarded r2 DB.')
const runDir = config.runDir
const contractFile = JSON.parse(readFileSync(path.join(runDir, 'data/contracts.json'), 'utf8')) as { rows: Array<Record<string, unknown>> }
const packageFile = JSON.parse(readFileSync(path.join(runDir, 'data/work-package-r2.json'), 'utf8')) as { readback: { id: string; name: string } }
const packageId = packageFile.readback.id
const packageName = packageFile.readback.name
const rows = contractFile.rows as Array<{ alias: string; person_id: string; contract_id: string; pay_rate: string }>
const outcomes: Array<{ alias: string; status: string; http_status?: number; record_count?: number; message?: string }> = []
const pending = rows.filter(row => Number(readonlyQuery(
  `SELECT count(*) FROM employment_contract WHERE person_id='${row.person_id}' AND work_package_id='${packageId}' AND effective_from=DATE '2026-07-02'`,
  { name: `amco-r2-package-link-check-${row.alias}`, config },
).result.trim()) === 0)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  for (const [index, row] of pending.entries()) {
    const response = await e3.amendContract(page, {
      person: row.alias,
      personId: row.person_id,
      contract: row.contract_id,
      newRate: row.pay_rate,
      effectiveFrom: '2026-07-02',
      memoDate: '2026-10-11',
      asOf: '2026-10-11',
      workPackage: packageName,
      reason: 'CONVENTION package linkage for July billing scope; monthly rate unchanged',
    }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'r2-e3-package-link-a02' } : { config })
    if (response.status < 200 || response.status >= 300) throw new Error(`E-3 package linkage returned HTTP ${response.status} for ${row.alias}.`)
    const moved = Number(readonlyQuery(
      `SELECT count(*) FROM attendance_record WHERE person_id='${row.person_id}' AND entry_date >= DATE '2026-07-02' AND entry_date < DATE '2026-08-01' AND employment_contract_id IN (SELECT id FROM employment_contract WHERE person_id='${row.person_id}' AND work_package_id='${packageId}')`,
      { name: `amco-r2-package-link-moved-${row.alias}`, config },
    ).result.trim())
    outcomes.push({ alias: row.alias, status: 'PASS', http_status: response.status, record_count: moved })
    process.stdout.write(`E-3 package link ${row.alias} ${index + 1}/${pending.length}; July 2+ rows on package successor=${moved}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const sqlRaw = readonlyQuery(`
  SELECT json_build_object(
    'package_contracts', (SELECT count(*) FROM employment_contract WHERE work_package_id='${packageId}'),
    'attendance_linked', (SELECT count(*) FROM attendance_record WHERE work_package_id='${packageId}'),
    'attendance_via_contract', (SELECT count(*) FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id WHERE ec.work_package_id='${packageId}'),
    'attendance_unlinked_july1', (SELECT count(*) FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id WHERE ar.entry_date=DATE '2026-07-01' AND ec.person_id IN (${rows.map(r => `'${r.person_id}'`).join(',')}) AND COALESCE(ar.work_package_id,ec.work_package_id) IS NULL),
    'attendance_unlinked_july2_plus', (SELECT count(*) FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id WHERE ar.entry_date >= DATE '2026-07-02' AND ar.entry_date < DATE '2026-08-01' AND ec.person_id IN (${rows.map(r => `'${r.person_id}'`).join(',')}) AND COALESCE(ar.work_package_id,ec.work_package_id) IS NULL)
  )::text
`, { name: 'amco-r2-package-link-readback', config }).result.trim()
const readback = JSON.parse(sqlRaw) as Record<string, number>
const out = { database: config.expectedDb, actor: 'U-133/HR', decision: 'CONVENTION package linkage from 2026-07-02 because E-3 rejected original first day', package: { id: packageId, name: packageName }, operations: outcomes, readback }
const outPath = path.join(runDir, 'data/package-link-contracts-r2.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
if (existsSync(path.join(runDir, 'journey-log.md'))) {
  const logPath = path.join(runDir, 'journey-log.md')
  let log = readFileSync(logPath, 'utf8')
  const lines = outcomes.map((row, index) => `| R2-${String(index + 1).padStart(2, '0')} | E-3 package link ${row.alias} from 2026-07-02 | U-133 HR | ${row.status} | HTTP ${row.http_status}; rows attached via successor=${row.record_count} |`).join('\n')
  log += `\n\n### R2 package linkage\n\n| Step | Action | Role | Result | Evidence |\n|---|---|---|---|---|\n${lines}\n`
  writeFileSync(logPath, log, { mode: 0o600 })
}
process.stdout.write(`PASS E-3 package links ${JSON.stringify({ operations: outcomes.length, ...readback })}\n`)
