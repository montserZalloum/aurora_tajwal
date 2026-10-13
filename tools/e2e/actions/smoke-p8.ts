import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import type { E2EConfig } from '../config.js'
import { readonlyQuery } from '../sql.js'
import { p8 } from './index.js'

const expectedBound = {
  valid_from: '2026-01-01',
  valid_to: null,
  ceiling: '3733.0000',
  floor: null,
  employee_rate: '0.075000',
  employer_rate: '0.142500',
  source: 'P-8 manual',
  confirmed: false,
}

function assertFields(row: Record<string, unknown> | undefined, context: string): void {
  if (!row) throw new Error(`${context} did not include the effective 2026 wage-bound row.`)
  for (const [key, value] of Object.entries(expectedBound)) {
    if (row[key] !== value) throw new Error(`${context} differs at ${key}: ${JSON.stringify(row)}`)
  }
}

export async function runP8WageBoundsSmoke(config: E2EConfig): Promise<void> {
  if (!config.expectedDb?.startsWith('tajwal_qa_') || config.apiPort !== 3570 || config.appPort !== 4743) {
    throw new Error('P-8 wage-bound smoke requires a guarded Tadamon QA stack on ports 3570/4743.')
  }
  const query = `SELECT COALESCE(json_agg(json_build_object('valid_from',to_char(valid_from,'YYYY-MM-DD'),'valid_to',to_char(valid_to,'YYYY-MM-DD'),'ceiling',ceiling::text,'floor',floor::text,'employee_rate',employee_rate::text,'employer_rate',employer_rate::text,'source',source,'confirmed',confirmed) ORDER BY valid_from),'[]'::json)::text FROM ss_wage_bound WHERE valid_from=DATE '2026-01-01'`
  const before = readonlyQuery(query, { name: 'p8-smoke-existing-2026-bound', config }).result.trim()
  const existing = JSON.parse(before || '[]') as Array<Record<string, unknown>>
  if (existing.length > 1) throw new Error(`P-8 smoke found more than one 2026 bound row: ${before}`)
  if (existing.length === 1) assertFields(existing[0], 'P-8 smoke preflight')

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-152' })
  let writeResult: Record<string, unknown> | null = null
  let databaseReadback: Array<Record<string, unknown>> = []
  try {
    const page = await loginAs(context, 'U-152', config)
    if (existing.length === 0) {
      writeResult = await p8.setWageBound(page, {
        valid_from: expectedBound.valid_from,
        ceiling: expectedBound.ceiling,
        floor: expectedBound.floor,
        employee_rate: expectedBound.employee_rate,
        employer_rate: expectedBound.employer_rate,
      }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-p8-wage-bound-created' }) as unknown as Record<string, unknown>
      const response = writeResult.response as { rows?: Array<Record<string, unknown>> } | undefined
      assertFields(response?.rows?.find((row) => row.valid_from === expectedBound.valid_from), 'P-8 PUT response')
    }

    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage1-r2-p8-wage-bound-smoke.png'), fullPage: true })
    databaseReadback = JSON.parse(readonlyQuery(query, { name: 'p8-smoke-saved-2026-bound-readback', config }).result.trim() || '[]') as Array<Record<string, unknown>>
    if (databaseReadback.length !== 1) throw new Error(`P-8 DB read-back expected one row, saw ${databaseReadback.length}.`)
    assertFields(databaseReadback[0], 'P-8 database read-back')
  } finally {
    await closeContext(context)
    await browser.close()
  }

  const evidence = {
    actor: 'U-152',
    role: 'super_admin (only role allowed payroll.ss.manage_bounds in api/test/authz/matrix.ts)',
    database: config.expectedDb,
    result: existing.length ? 'verified-existing-exact-row' : 'created-through-p8-ui',
    expectedBound,
    writeResponse: writeResult,
    databaseReadback,
  }
  const output = path.join(config.runDir, 'data/stage1-r2-p8-wage-bound-smoke.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
}
