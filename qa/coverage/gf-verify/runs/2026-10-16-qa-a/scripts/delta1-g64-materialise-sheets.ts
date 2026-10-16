import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('CONFIGURATION', 'G-64 T-2 sheet preparation requires the fresh GAS imported clone.')
const source = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(source, 'system/world.json'), 'utf8')) as { scope: { site: { id: string; name: string }; department: { id: string; name: string } } }
const browser = await launchBrowser(config)
const outcomes: Array<Record<string, unknown>> = []
try {
  const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
  try {
    const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
    for (let day = 1; day <= 31; day += 1) {
      const date = `2026-05-${String(day).padStart(2, '0')}`
      try {
        const result = await t2.materialiseDailySheetFromT2(page, { site: world.scope.site.name, department: world.scope.department.name, date },
          day === 1 || day === 31 ? { config, evidence: 'shot', evidenceKey: day === 1 ? 'delta1-g64-t2-sheet-may-01' : 'delta1-g64-t2-sheet-may-31' } : { config })
        outcomes.push({ date, result: 'READY', status: result.status, signEnabled: result.signEnabled })
      } catch (error) {
        outcomes.push({ date, result: 'BLOCKED', kind: error instanceof HarnessError ? error.kind : typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
          reason: error instanceof Error ? error.message : 'Unknown T-2 readiness error.' })
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'sheets',count(*)::int,
    'open',count(*) FILTER (WHERE ds.status='open')::int,
    'completedInstances',count(*) FILTER (WHERE ai.state='completed')::int,
    'dates',COALESCE(json_agg(json_build_object('date',ds.sheet_date::text,'status',ds.status,'approvalState',ai.state) ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id=${q(world.scope.site.id)} AND ds.department_id=${q(world.scope.department.id)}
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
`, { name: 'delta1-g64-daily-sheet-preparation-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
const output = { gap: 'G-64', database: config.expectedDb, actor: 'QA-GAS05-SUPERVISOR', outcomes,
  readyDays: outcomes.filter(row => row.result === 'READY').length, readback,
  verdict: outcomes.every(row => row.result === 'READY') && readback.sheets === 31 ? 'PASS' : 'BLOCKED',
  classification: outcomes.every(row => row.result === 'READY') && readback.sheets === 31 ? null : 'environment',
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-materialised-sheets.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, readyDays: output.readyDays,
  sheets: readback.sheets, open: readback.open, completedInstances: readback.completedInstances })}\n`)
