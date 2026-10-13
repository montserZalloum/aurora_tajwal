import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO P-2 run requires the guarded working DB and 3560/4733 stack.')
}
const outputPath = path.join(config.runDir, 'data', 'payroll-run-ui-results.json')
const existing = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('run_id', pr.id, 'department_code', d.code, 'status', pr.status, 'version_kind', pr.version_kind) ORDER BY d.code, pr.sequence), '[]'::json)::text
    FROM payroll_run pr
    JOIN accounting_period ap ON ap.id=pr.accounting_period_id
    JOIN department d ON d.id=ap.department_id
   WHERE trim(ap.year_month::text)='2026-07' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-p2-existing-july-runs', config }).result.trim()) as Array<Record<string, unknown>>
if (existing.length > 0) throw new Error(`Refusing a duplicate July P-2 run for an AMCO department; readback=${JSON.stringify(existing)}`)
const departments = JSON.parse(readonlyQuery(`
  SELECT json_agg(json_build_object('id', id, 'code', code, 'name', name_ar) ORDER BY code)::text
    FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-p2-july-departments', config }).result.trim()) as Array<{ id: string; code: string; name: string }>
if (departments.length !== 3) throw new Error(`Expected 3 staffed departments, found ${departments.length}.`)

const result: { database: string; actor: string; month: string; stage: string; run_count_before: number; runs: Array<Record<string, unknown>>; error?: Record<string, unknown> } = {
  database: config.expectedDb,
  actor: 'U-104',
  month: '2026-07',
  stage: 'audit',
  run_count_before: existing.length,
  runs: [],
}
const save = () => {
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}
const classify = (error: unknown) => error instanceof ProductError ? 'product'
  : error instanceof HarnessError ? 'harness' : 'uncertain'

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  for (const department of departments) {
    try {
      const run = await p2.runPayroll(page, { month: '2026-07', scope: department.id, stage: 'audit' }, {
        config,
        evidence: 'shot',
        evidenceKey: `amco-p2-july-${department.code.toLowerCase()}`,
      })
      result.runs.push({ department_code: department.code, department: department.name, ...run })
      save()
    } catch (error) {
      result.error = {
        department_code: department.code,
        failure_class: classify(error),
        name: error instanceof Error ? error.name : 'UnknownError',
        kind: error instanceof HarnessError || error instanceof ProductError ? error.kind : undefined,
        message: error instanceof Error ? error.message : String(error),
        prior_runs_completed: result.runs.length,
      }
      save()
      throw error
    }
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
