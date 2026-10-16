import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p9, e3 } from '../../../../../../tools/e2e/actions/index.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g86_shutdown') throw new HarnessError('CONFIGURATION', 'G-86 preflight requires the guarded shutdown approved-sheet clone.')
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const sourceWorld = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>
}
const sourceTwins = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage1b-twin-readback.json'), 'utf8')) as {
  twins: Array<{ alias: string; effectiveChange: string; versions: Array<{ id: string; personId: string; payRate: string; effectiveFrom: string; effectiveTo: string | null }> }>
}
const twins = sourceTwins.twins.map(twin => {
  const predecessor = twin.versions[0]
  const person = sourceWorld.people.find(row => row.alias === twin.alias)
  if (!predecessor || !person) throw new HarnessError('CONFIGURATION', `G-86 source mapping is incomplete for ${twin.alias}.`)
  return { alias: twin.alias, personId: person.personId, personKey: person.masterJobNumber, effectiveChange: twin.effectiveChange,
    predecessorId: predecessor.id, predecessorRate: predecessor.payRate, predecessorStart: predecessor.effectiveFrom,
    successorRate: twin.versions[1]?.payRate ?? null }
})

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
const hrContext = await createContext(browser, { config, userId: 'QA-SHUT0405-HR' })
let cycles: Array<{ value: string; label: string }> = []
const contractRows: Array<Record<string, unknown>> = []
try {
  const payroll = await loginAs(payrollContext, 'QA-SHUT0405-PAYROLL', config)
  cycles = await p9.readFreeDateCycles(payroll, { config })
  const hr = await loginAs(hrContext, 'QA-SHUT0405-HR', config)
  for (const twin of twins) {
    const result = await e3.readContracts(hr, { person: twin.personKey, asOf: '2026-05-05' }, { config })
    contractRows.push({ alias: twin.alias, asOf: result.asOf, contracts: result.contracts.map((row: Record<string, unknown>) => ({
      attendanceType: row.att ?? null, rate: row.rate ?? null, range: row.range ?? null, status: row.status ?? null,
    })) })
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const targetCte = twins.map(twin => `SELECT ${quote(twin.alias)}::text AS alias,${quote(twin.personId)}::text AS person_id,${quote(twin.predecessorId)}::text AS predecessor_id`).join(' UNION ALL ')
const raw = readonlyQuery(`
WITH targets AS (${targetCte}),
cycles AS (
  SELECT pc.id,pc.kind,pc.status,pc.period_start,pc.period_end,pc.end_mode,pc.declared_standard_day_hours,
         count(pp.employment_contract_id)::int AS participants
    FROM pay_cycle pc LEFT JOIN pay_cycle_participation pp ON pp.pay_cycle_id=pc.id AND pp.left_at IS NULL
   GROUP BY pc.id
),
target_participation AS (
  SELECT t.alias,c.period_start,c.period_end,
         count(pp.employment_contract_id) FILTER (WHERE pp.employment_contract_id=t.predecessor_id)::int AS predecessor_selected,
         count(pp.employment_contract_id)::int AS selected_contract_rows
    FROM targets t CROSS JOIN pay_cycle c
    LEFT JOIN pay_cycle_participation pp ON pp.pay_cycle_id=c.id AND pp.person_id=t.person_id AND pp.left_at IS NULL
   GROUP BY t.alias,c.period_start,c.period_end
),
sheet_states AS (
  SELECT to_char(ds.sheet_date,'YYYY-MM-DD') AS date,ds.status,count(*)::int AS sheets,
         count(*) FILTER (WHERE ai.state='completed')::int AS completed_instances,
         count(*) FILTER (WHERE ai.state<>'completed')::int AS incomplete_instances
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
   WHERE ds.sheet_date>=DATE '2026-04-13' AND ds.sheet_date<=DATE '2026-05-17'
   GROUP BY ds.sheet_date,ds.status
),
stages AS (
  SELECT ais.ordinal,role.code AS role,count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
         count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
    FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id JOIN approval_instance_step ais ON ais.instance_id=ai.id
    JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
    LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id
   WHERE ds.sheet_date>=DATE '2026-04-13' AND ds.sheet_date<=DATE '2026-05-17'
   GROUP BY ais.ordinal,role.code
)
SELECT json_build_object(
  'database',current_database(),
  'cycles',(SELECT COALESCE(json_agg(json_build_object('kind',kind,'status',status,'periodStart',period_start,'periodEnd',period_end,
    'endMode',end_mode,'standardDayHours',declared_standard_day_hours,'participantCount',participants) ORDER BY period_start),'[]'::json) FROM cycles),
  'targetParticipation',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'periodStart',period_start,'periodEnd',period_end,
    'predecessorSelected',predecessor_selected,'selectedContractRows',selected_contract_rows) ORDER BY alias),'[]'::json) FROM target_participation),
  'sheetStates',(SELECT COALESCE(json_agg(json_build_object('date',date,'status',status,'sheets',sheets,
    'completedInstances',completed_instances,'incompleteInstances',incomplete_instances) ORDER BY date),'[]'::json) FROM sheet_states),
  'approvalStages',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'role',role,'routedSheets',routed_sheets,
    'completedSteps',completed_steps) ORDER BY ordinal),'[]'::json) FROM stages),
  'cycleRuns',(SELECT count(*)::int FROM payroll_run WHERE pay_cycle_id IN (SELECT id FROM pay_cycle)),
  'paymentRuns',(SELECT count(*)::int FROM payroll_run WHERE pay_cycle_id IN (SELECT id FROM pay_cycle) AND version_kind='payment')
)::text
`, { name: 'g86-shutdown-cycle-preflight', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, unknown>
let evidenceSql = readFileSync(raw.path, 'utf8')
for (const value of [...twins.flatMap(row => [row.personId,row.predecessorId]), ...cycles.map(row => row.value)]) {
  evidenceSql = evidenceSql.replaceAll(value, '[REDACTED_ID]')
}
writeFileSync(raw.path, evidenceSql, { mode: 0o600 })
const report = {
  gap: 'G-86', database: config.expectedDb,
  cycleOptions: cycles.map(row => ({ label: row.label })),
  sourceTwins: twins.map(row => ({ alias: row.alias, effectiveChange: row.effectiveChange,
    predecessorRate: row.predecessorRate, predecessorStart: row.predecessorStart, successorRate: row.successorRate })),
  contractsByAlias: contractRows,
  readback, sqlEvidence: path.relative(runDir, raw.path).split(path.sep).join('/'),
}
const output = path.join(runDir, 'data/g86-shutdown-preflight.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: report.gap, cycles: readback.cycles, targetParticipation: readback.targetParticipation,
  targetContractSummary: contractRows.map(row => ({ alias: row.alias, contracts: row.contracts })),
  openSheets: (readback.sheetStates as Array<Record<string, unknown>>).filter(row => row.status === 'open'),
  approvalStages: readback.approvalStages, cycleRuns: readback.cycleRuns, paymentRuns: readback.paymentRuns })}\n`)
