import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { c1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('G-64 approvals require the fresh GAS imported clone.')
const source = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(source, 'system/world.json'), 'utf8')) as {
  scope: { client: { name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
}
const prep = JSON.parse(readFileSync(path.join(config.runDir, 'data/delta1-g64-materialised-sheets.json'), 'utf8')) as {
  outcomes: Array<{ date: string; result: string }>
}
if (prep.outcomes.length !== 31 || prep.outcomes.some(row => row.result !== 'READY')) throw new HarnessError('CONFIGURATION', 'The approval route needs all 31 May dates ready in T-2.')
const roles = ['QA-GAS05-SUPERVISOR','QA-GAS05-DEPARTMENT-HEAD','QA-GAS05-HR','QA-GAS05-CLIENT']
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(role: string, external = false) {
  let page = pages.get(role)
  if (!page) {
    const context = await createContext(browser, { config, userId: role })
    contexts.push(context)
    page = await loginAs(context, role, config, external ? 'external' : 'staff')
    pages.set(role, page)
  }
  return page
}
const routed: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
try {
  const supervisor = await pageFor(roles[0]!)
  const head = await pageFor(roles[1]!)
  const hr = await pageFor(roles[2]!)
  const client = await pageFor(roles[3]!, true)
  for (const [index, row] of prep.outcomes.entries()) {
    const date = row.date
    try {
      const options = index === 0 || index === prep.outcomes.length - 1 ? { config, evidence: 'shot' as const, evidenceKey: index === 0 ? 'delta1-g64-first-sheet-submit' : 'delta1-g64-last-sheet-submit' } : { config }
      const sent = await t2.signAndSend(supervisor, { date, site: world.scope.site.name, department: world.scope.department.name, route: 'final' }, options)
      const departmentHead = await t16.approve(head, { date, client: world.scope.client.name, site: world.scope.site.name, department: world.scope.department.name, route: 'final' }, { config })
      const hrResult = await t16.approve(hr, { date, client: world.scope.client.name, site: world.scope.site.name, department: world.scope.department.name, route: 'final' }, { config })
      const clientResult = await c1.approveSheet(client, { date, client: world.scope.client.name, site: world.scope.site.name,
        department: world.scope.department.name, departmentId: world.scope.department.id, route: 'final' }, { config })
      routed.push({ date, supervisorStatus: sent.status, departmentHeadStatus: departmentHead.status,
        hrStatus: hrResult.status, clientStatus: clientResult.status })
    } catch (error) {
      failure = { date, kind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        message: error instanceof Error ? error.message : 'Unknown approval route error.' }
      break
    }
  }
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const raw = readonlyQuery(`
  WITH sheets AS (SELECT ds.id,ds.sheet_date,ai.id AS instance_id,ai.state FROM daily_sheet ds
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id WHERE ds.site_id=${q(world.scope.site.id)}
      AND ds.department_id=${q(world.scope.department.id)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
  steps AS (SELECT ais.ordinal,role.code AS role,count(DISTINCT ai.daily_sheet_id)::int AS routed,
    count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed
    FROM sheets ds JOIN approval_instance ai ON ai.id=ds.instance_id JOIN approval_instance_step ais ON ais.instance_id=ai.id
    JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
    LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id GROUP BY ais.ordinal,role.code)
  SELECT json_build_object('database',current_database(),'sheetCount',(SELECT count(*)::int FROM sheets),
    'completedInstances',(SELECT count(*)::int FROM sheets WHERE state='completed'),
    'incompleteInstances',(SELECT count(*)::int FROM sheets WHERE state IS NOT NULL AND state<>'completed'),
    'routed',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'role',role,'sheets',routed,'completed',completed) ORDER BY ordinal),'[]'::json) FROM steps))::text
`, { name: 'delta1-g64-approval-chain-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
const pass = !failure && routed.length === 31 && readback.sheetCount === 31 && readback.completedInstances === 31
  && readback.incompleteInstances === 0 && readback.routed.length === 4 && readback.routed.every((step: Record<string, number>) => step.sheets === 31 && step.completed === 31)
const output = { gap: 'G-64', database: config.expectedDb, roles, actionsIssued: routed.length * 4, routed, failure, readback,
  verdict: pass ? 'PASS' : 'BLOCKED/FAIL', classification: pass ? null : failure ? 'product' : 'environment',
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-approval-route.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, actionsIssued: output.actionsIssued,
  failure, readback, sqlEvidence: output.sqlEvidence })}\n`)
if (!pass) process.exitCode = 1
