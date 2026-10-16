import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('G-64 payroll needs the migrated GAS imported clone.')

const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { name: string } }
  persons: Array<{ alias: string; jobNumber: string; id?: string; name?: string; primaryContractId?: string }>
}
const sourceSlips = JSON.parse(readFileSync(path.join(sourceDir, 'system/payslips.json'), 'utf8')) as {
  slips: Array<{ alias: string; gross: string; lines: Array<{ lineType: string; amount: string }> }>
}
const oracle = JSON.parse(readFileSync(path.join(sourceDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; payslip_lines: Record<string, { system_by_written_rule?: { amount?: string } }> }>
}
const aliases = ['G02', 'G06', 'G13', 'G04'] as const
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const targets = aliases.map(alias => {
  const person = personByAlias.get(alias)
  if (!person) throw new HarnessError('CONFIGURATION', `The GAS source has no ${alias} alias.`)
  return { alias, jobNumber: person.jobNumber }
})
const department = world.scope.department.name
const departmentSql = department.replaceAll("'", "''")
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-PAYROLL' })
let payroll: Record<string, unknown> | null = null
const slips: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-GAS05-PAYROLL', config)
  await page.addStyleTag({ content: 'main h1,main h2,main h3{filter:blur(10px)!important}main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}input[data-testid="p4-person-search-input"],input[data-testid="person-picker-input"]{filter:blur(10px)!important}' })
  await gotoScreen(page, 'P-2', {}, { config })
  const run = await p2.runPayroll(page, { month: '2026-05', scope: department, stage: 'audit' }, {
    config, evidence: 'shot', evidenceKey: 'delta1-g64-final-p2-recompute',
  })
  payroll = { sequence: run.sequence ?? null, status: run.status ?? null, haltCount: Array.isArray(run.halts) ? run.halts.length : null }
  await gotoScreen(page, 'P-4', {}, { config })
  for (const target of targets) {
    const result = await p4.readPayslip(page, { person: target.jobNumber, month: '2026-05' }, {
      config,
      ...(target.alias === 'G02' || target.alias === 'G04'
        ? { evidence: 'shot' as const, evidenceKey: `delta1-g64-final-p4-${target.alias.toLowerCase()}` }
        : { evidence: 'none' as const }),
    })
    const rows = result.lines as Array<Record<string, unknown>>
    slips.push({ alias: target.alias, status: result.status, lines: rows.map(row => ({ type: row.type, quantity: row.quantity, rate: row.rate, amount: row.amount })) })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const jobLiterals = targets.map(target => `'${target.jobNumber.replaceAll("'", "''")}'`).join(',')
const raw = readonlyQuery(`
WITH latest AS (
  SELECT DISTINCT ON (ap.id) pr.id,pr.sequence,pr.status,ap.year_month
  FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE d.name_ar='${departmentSql}' AND ap.year_month='2026-05'
  ORDER BY ap.id,pr.sequence DESC
), targets AS (
  SELECT p.id AS person_id,p.master_job_number::text AS job_number,
    CASE p.master_job_number::text WHEN '90001' THEN 'G02' WHEN '90005' THEN 'G06' WHEN '90012' THEN 'G13' WHEN '90003' THEN 'G04' END AS alias
  FROM person p WHERE p.master_job_number::text IN (${jobLiterals})
), slips AS (
  SELECT t.alias,ps.status,ps.gross::text AS gross,ps.net::text AS net,
    COALESCE(json_agg(json_build_object('type',pl.line_type,'seconds',pl.quantity_seconds,
      'rate',pl.unit_rate::text,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text)
      ORDER BY pl.line_type) FILTER (WHERE pl.id IS NOT NULL),'[]'::json) AS lines
  FROM targets t JOIN payslip ps ON ps.person_id=t.person_id JOIN latest lr ON lr.id=ps.payroll_run_id
  LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id GROUP BY t.alias,ps.status,ps.gross,ps.net
), classes AS (
  SELECT t.alias,dc.entry_date,dc.roster_day_kind,dc.holiday_seconds
  FROM targets t JOIN day_classification dc ON dc.person_id=t.person_id
  WHERE dc.entry_date>=DATE '2026-05-25' AND dc.entry_date<=DATE '2026-05-30'
), approval_steps AS (
  SELECT ais.ordinal,count(DISTINCT ai.daily_sheet_id)::int AS routed,
    count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed
  FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  JOIN approval_instance_step ais ON ais.instance_id=ai.id
  LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=ais.station_id
  WHERE ds.department_id=(SELECT id FROM department WHERE name_ar='${departmentSql}')
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
  GROUP BY ais.ordinal
)
SELECT json_build_object('database',current_database(),
  'run',(SELECT json_build_object('sequence',sequence,'status',status,'month',year_month) FROM latest),
  'approvalBasis',(SELECT count(*)::int FROM payroll_run_approval_basis b JOIN latest lr ON lr.id=b.payroll_run_id),
  'slips',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'status',status,'gross',gross,'net',net,'lines',lines) ORDER BY alias),'[]'::json) FROM slips),
  'classes',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'date',entry_date::text,'rosterDayKind',roster_day_kind,'holidaySeconds',holiday_seconds) ORDER BY alias,entry_date),'[]'::json) FROM classes),
  'approvalSteps',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'routed',routed,'completed',completed) ORDER BY ordinal),'[]'::json) FROM approval_steps)
)::text
`, { name: 'delta1-g64-final-payroll-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
const originalByAlias = new Map(sourceSlips.slips.map(row => [row.alias, row]))
const expectedByAlias = new Map(oracle.employees.map(row => [row.alias, row.payslip_lines.gross?.system_by_written_rule?.amount ?? null]))
const dailyAliases = new Set(['G02', 'G06', 'G13'])
const actualByAlias = new Map<string, string>((readback.slips ?? []).map((row: Record<string, string>) => [row.alias, row.gross]))
const reductions = Object.fromEntries(['G02', 'G06', 'G13'].map(alias => {
  const before = Number(originalByAlias.get(alias)?.gross)
  const after = Number(actualByAlias.get(alias))
  return [alias, Number.isFinite(before) && Number.isFinite(after) ? (before - after).toFixed(2) : null]
}))
const dailyClasses = (readback.classes ?? []).filter((row: Record<string, unknown>) => dailyAliases.has(String(row.alias)))
const shiftClasses = (readback.classes ?? []).filter((row: Record<string, unknown>) => row.alias === 'G04')
const noDailyPh = dailyClasses.length > 0 && dailyClasses.every((row: Record<string, unknown>) => Number(row.holidaySeconds) === 0)
const shiftPh = shiftClasses.some((row: Record<string, unknown>) => Number(row.holidaySeconds) > 0)
const grossMatchesOracle = ['G02', 'G06', 'G13'].every(alias => {
  const actual = Number(actualByAlias.get(alias))
  const expected = Number(expectedByAlias.get(alias))
  return Number.isFinite(actual) && Number.isFinite(expected) && actual.toFixed(2) === expected.toFixed(2)
})
const reductionMatches = reductions.G02 === '15.00' && reductions.G06 === '11.61' && reductions.G13 === '3.00'
const approvalsPass = readback.approvalSteps?.length === 4 && readback.approvalSteps.every((row: Record<string, number>) => row.routed === 31 && row.completed === 31)
const pass = readback.run?.status === 'completed' && payroll?.status === 'مكتمل' && noDailyPh && shiftPh
  && grossMatchesOracle && reductionMatches && approvalsPass
const output = {
  gap: 'G-64', database: config.expectedDb, source: 'GAS May imported snapshot, migrated 1292', payroll,
  p4: slips, readback, originalGross: Object.fromEntries(['G02', 'G06', 'G13'].map(alias => [alias, originalByAlias.get(alias)?.gross ?? null])),
  expectedCorrectedGross: Object.fromEntries(['G02', 'G06', 'G13'].map(alias => [alias, expectedByAlias.get(alias) ?? null])),
  removedFromGross: reductions, auditRunApprovalBasisRows: readback.approvalBasis,
  checks: { noDailyWageHolidaySeconds: noDailyPh, shiftCrewKeepsHolidaySeconds: shiftPh,
    correctedGrossMatchesWrittenRuleOracle: grossMatchesOracle, delta29_61RemovedByAlias: reductionMatches, approvalRouteComplete: approvalsPass },
  verdict: pass ? 'PASS' : 'FAIL — inspect final payroll output and approval basis',
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/'),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-final-payroll.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, payroll, verdict: output.verdict, removedFromGross: reductions,
  checks: output.checks, run: readback.run, auditRunApprovalBasisRows: readback.approvalBasis, sqlEvidence: output.sqlEvidence })}\n`)
if (!pass) process.exitCode = 1
