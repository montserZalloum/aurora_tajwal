import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { p8 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_gold05_202605'
if (config.expectedDb !== expectedDb || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new Error('GOLD05 P-8 SS bounds require the guarded working database on ports 3630/4803.')
}
const bound = {
  valid_from: '2026-01-01', valid_to: null, ceiling: '3733.0000', floor: null,
  employee_rate: '0.075000', employer_rate: '0.142500', source: 'P-8 manual', confirmed: false,
}
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `gold05-p8-${name}`, config }).result.trim()
const sql = `SELECT COALESCE(json_agg(json_build_object(
  'valid_from',to_char(valid_from,'YYYY-MM-DD'),'valid_to',to_char(valid_to,'YYYY-MM-DD'),
  'ceiling',ceiling::text,'floor',floor::text,'employee_rate',employee_rate::text,
  'employer_rate',employer_rate::text,'source',source,'confirmed',confirmed
) ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE valid_from=DATE '2026-01-01'`
const before = JSON.parse(query(sql, 'before')) as Array<Record<string, unknown>>
if (before.length !== 0) throw new Error(`Refusing to overwrite an existing 2026 wage bound: ${JSON.stringify(before)}`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
let write: Record<string, unknown>
let after: Array<Record<string, unknown>>
try {
  const page = await loginAs(context, 'U-152', config)
  write = await p8.setWageBound(page, {
    valid_from: bound.valid_from, ceiling: bound.ceiling, floor: bound.floor,
    employee_rate: bound.employee_rate, employer_rate: bound.employer_rate,
  }, { config, evidence: 'shot', evidenceKey: 'stage1-p8-2026-ss-wage-bound' }) as unknown as Record<string, unknown>
  if (typeof write.status !== 'number' || write.status < 200 || write.status >= 300) {
    throw new Error(`P-8 setWageBound returned HTTP ${String(write.status)}.`)
  }
  after = JSON.parse(query(sql, 'after')) as Array<Record<string, unknown>>
} finally {
  await closeContext(context)
  await browser.close()
}
if (after.length !== 1 || Object.entries(bound).some(([key, value]) => after[0]?.[key] !== value)) {
  throw new Error(`P-8 DB readback differs from the 2026 bounds convention: ${JSON.stringify(after)}`)
}
const output = {
  database: expectedDb, actor: 'U-152 / super-admin (P-8 is admin-only in the existing UI)', convention: 'CONVENTION SS-BK: Golden values use the adapted May P-8 recipe and api/db/seed/p5/ss-bounds.ts; floor is unset pending separate confirmation.',
  write, readback: after[0],
}
const outputPath = path.join(config.runDir, 'data/stage1-p8-ss-wage-bound.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GOLD05 P-8 ${JSON.stringify({ database: expectedDb, readback: after[0], output: 'data/stage1-p8-ss-wage-bound.json' })}\n`)
