import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p8 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const validFrom = '2026-01-01'
const bound = { valid_from: validFrom, valid_to: null, ceiling: '3733.0000', floor: null, employee_rate: '0.075000', employer_rate: '0.142500', source: 'P-8 manual', confirmed: false }
const actor = 'U-152'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-8 requires the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-p8-${name}`, config }).result.trim()
const readBounds = () => JSON.parse(query(`SELECT coalesce(json_agg(json_build_object('valid_from',to_char(valid_from,'YYYY-MM-DD'),'valid_to',to_char(valid_to,'YYYY-MM-DD'),
  'ceiling',ceiling::text,'floor',floor::text,'employee_rate',employee_rate::text,'employer_rate',employer_rate::text,'source',source,'confirmed',confirmed)
  ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE valid_from=DATE '${validFrom}'`, 'wage-bounds')) as Array<Record<string, unknown>>

const existing = readBounds()
if (existing.length > 1) throw new HarnessError('DATABASE', `Duplicate SHUT0405 P-8 wage bounds: ${JSON.stringify(existing)}.`)
let writeReadback: unknown = existing[0] ? { preexisting: existing[0] } : null
let created = false
if (!existing.length) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const admin = await loginAs(context, actor, config)
    const result = await p8.setWageBound(admin, { valid_from: validFrom, ceiling: bound.ceiling, floor: bound.floor,
      employee_rate: bound.employee_rate, employer_rate: bound.employer_rate },
    { config, evidence: 'shot', evidenceKey: 'stage1a-p8-shut0405-ss-wage-bound' }) as { status?: number; json?: unknown }
    if (typeof result.status !== 'number' || result.status < 200 || result.status >= 300) {
      throw new ProductError('API_NON_2XX', `P-8 SHUT0405 wage bound returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    created = true
    writeReadback = result
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
const after = readBounds()
if (after.length !== 1 || Object.entries(bound).some(([key, value]) => after[0]?.[key] !== value)) {
  throw new HarnessError('DATABASE', `P-8 SHUT0405 wage-bound readback differs: ${JSON.stringify(after)}.`)
}
const peopleCount = Number(query('SELECT count(*)::text FROM person WHERE archived_at IS NULL', 'people-count'))
const enrolledCount = Number(query('SELECT count(*)::text FROM person WHERE archived_at IS NULL AND ss_enrolled IS TRUE', 'enrolled-count'))
if (peopleCount !== 0 || enrolledCount !== 0) throw new HarnessError('DATABASE', `SS-NONE setup expected no people or enrolments before delta 1b: ${JSON.stringify({ peopleCount, enrolledCount })}`)
const output = {
  database,
  convention: 'CONVENTION SS-NONE',
  actor: `${actor} / P-8 admin-only wage-bound authority`,
  created,
  writeReadback,
  wageBounds: after[0],
  ssEnrollment: { enrolledCount, peopleCount, convention: 'No one will be enrolled; workbook AQ is blank. This stage has no people yet.' },
}
const outputPath = path.join(config.runDir, 'data/stage1a-p8-ss-bounds.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 P-8 SS-NONE ${JSON.stringify({ created, wageBound: after[0], peopleCount, enrolledCount, output: 'data/stage1a-p8-ss-bounds.json' })}\n`)
