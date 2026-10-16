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
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('CONFIGURATION', 'G-64 acceptance requires the fresh GAS imported clone.')
const source = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(source, 'system/world.json'), 'utf8')) as { scope: { site: { name: string }; department: { name: string } } }
const plan = JSON.parse(readFileSync(path.join(source, 'data/stage2-gas05-rest-ph-acceptances.json'), 'utf8')) as {
  database: string; targets: Array<{ alias: string; personId: string; contractId: string; date: string; deviceSeconds: number; acceptanceKind: string; expectedHours: string }>
}
if (plan.database !== 'tajwal_qa_gas05_202605' || plan.targets.length !== 39) throw new HarnessError('CONFIGURATION', 'GAS source acceptance plan changed from its verified 39 rows.')
const browser = await launchBrowser(config)
const accepted: Array<Record<string, unknown>> = []
let actionError: string | null = null
try {
  const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
  try {
    const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
    for (const [index, row] of plan.targets.entries()) {
      try {
        const result = await t2.acceptOutOfRosterViaDailySheet(page, { personId: row.personId, contractId: row.contractId, date: row.date,
          siteName: world.scope.site.name, departmentName: world.scope.department.name }, index === 0 || index === plan.targets.length - 1
          ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'delta1-g64-first-t2-acceptance' : 'delta1-g64-last-t2-acceptance' } : { config })
        accepted.push({ alias: row.alias, date: row.date, acceptanceKind: row.acceptanceKind, status: result.status, acceptedVisible: result.acceptedVisible })
      } catch (error) {
        actionError = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown T-2 acceptance error.'
        break
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const after = readonlyQuery(`
  WITH targets(person_id,entry_date) AS (VALUES ${plan.targets.map(row => `('${row.personId.replaceAll("'", "''")}',DATE '${row.date}')`).join(',')})
  SELECT json_build_object('database',current_database(),'acceptedTargets',count(*) FILTER (WHERE ar.out_of_roster_accepted_by IS NOT NULL)::int,
    'payableMatches',count(*) FILTER (WHERE ar.out_of_roster_accepted_by IS NOT NULL AND ar.payable_seconds=ar.device_seconds)::int,
    'recordCount',count(*)::int,'targetDates',count(DISTINCT ar.entry_date)::int)::text
  FROM targets t JOIN attendance_record ar ON ar.person_id=t.person_id AND ar.entry_date=t.entry_date
  WHERE NOT ar.voided_by_reattribution AND ar.device_seconds>0
`, { name: 'delta1-g64-t2-acceptance-readback', config })
const readback = JSON.parse(after.result.trim()) as Record<string, any>
const pass = !actionError && accepted.length === 39 && readback.recordCount === 39 && readback.acceptedTargets === 39 && readback.payableMatches === 39
const output = { gap: 'G-64', database: config.expectedDb, actor: 'QA-GAS05-SUPERVISOR', source: 'GAS05 verified T-2 acceptance sidecar',
  expectedRows: 39, acceptedThisRun: accepted.length, actionError, accepted, readback, verdict: pass ? 'PASS' : 'BLOCKED/FAIL',
  classification: pass ? null : actionError ? 'uncertain' : 'environment', sqlEvidence: path.relative(config.runDir, after.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-acceptances.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, expectedRows: output.expectedRows,
  acceptedThisRun: output.acceptedThisRun, actionError, readback, sqlEvidence: output.sqlEvidence })}\n`)
if (!pass) process.exitCode = 1
