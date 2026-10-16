import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { classification, p2, t4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('CONFIGURATION', 'G-64 T-4 probe requires the fresh GAS imported clone.')
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { name: string } }; persons: Array<{ alias: string; jobNumber: string; id?: string; name?: string; primaryContractId?: string }>
}
const aliases = ['G02','G06','G13','G04']
const persons = new Map(world.persons.map(person => [person.alias, person]))
const targets = aliases.map(alias => {
  const person = persons.get(alias)
  if (!person) throw new HarnessError('CONFIGURATION', `GAS source has no ${alias} alias.`)
  return { alias, jobNumber: person.jobNumber }
})
const department = world.scope.department.name
const browser = await launchBrowser(config)
const t4Results: Array<Record<string, unknown>> = []
let classificationResult: Record<string, unknown> | null = null
let p2Refusal: Record<string, unknown> | null = null
try {
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    await page.addStyleTag({ content: 'main h1,main h2,main h3{filter:blur(10px)!important}main table thead th:first-child,main table tbody td:first-child{filter:blur(10px)!important}[data-testid="t4-person-search"],[data-testid="t4-person-search-input"]{filter:blur(10px)!important}' })
    await gotoScreen(page, 'T-4', {}, { config })
    classificationResult = await classification.runClassificationScope(page, { departmentName: department, period: '2026-05' }, { config }) as unknown as Record<string, unknown>
    for (const target of targets) {
      const result = await t4.readEmployeeMonth(page, { alias: target.jobNumber, month: '2026-05' }, { config })
      const totals = result.totals as Record<string, unknown>
      t4Results.push({ alias: target.alias, totals: safe(totals), rows: (result.rows as Array<Record<string, unknown>>).map(row => safe(row)) })
      if (target.alias === 'G02') await page.screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g64-t4-daily-wage.png'), animations: 'disabled', fullPage: true })
    }
    if (process.env.TAJWAL_G64_TRY_P2 === '1') {
      await gotoScreen(page, 'P-2', {}, { config })
      try {
        await p2.runPayroll(page, { month: '2026-05', scope: department, stage: 'audit' }, { config })
        p2Refusal = { unexpectedlyStarted: true }
      } catch (error) {
        const payload = error instanceof ProductError && error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
        p2Refusal = { status: error instanceof ProductError ? error.status ?? null : null,
          code: payload.code ?? null, messageAr: payload.message_ar ?? null,
          kind: error instanceof ProductError ? error.kind : error instanceof HarnessError ? error.kind : 'uncertain' }
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const jobLiterals = targets.map(target => `'${target.jobNumber.replaceAll("'", "''")}'`).join(',')
const departmentLiteral = department.replaceAll("'", "''")
const raw = readonlyQuery(`
  WITH targets AS (SELECT p.id AS person_id,p.master_job_number::text AS job_number,
    CASE p.master_job_number::text WHEN '90001' THEN 'G02' WHEN '90005' THEN 'G06' WHEN '90012' THEN 'G13' WHEN '90003' THEN 'G04' END AS alias
    FROM person p WHERE p.master_job_number::text IN (${jobLiterals})),
  classes AS (SELECT t.alias,dc.entry_date,dc.roster_day_kind,dc.actual_seconds,dc.basic_seconds,dc.overtime_seconds,
    dc.rest_day_seconds,dc.holiday_seconds FROM targets t JOIN day_classification dc ON dc.person_id=t.person_id
    WHERE dc.entry_date>=DATE '2026-05-25' AND dc.entry_date<=DATE '2026-05-30')
  SELECT json_build_object('database',current_database(),'classes',COALESCE((SELECT json_agg(json_build_object('alias',alias,
    'date',entry_date::text,'rosterDayKind',roster_day_kind,'actualSeconds',actual_seconds,'basicSeconds',basic_seconds,
    'overtimeSeconds',overtime_seconds,'restDaySeconds',rest_day_seconds,'holidaySeconds',holiday_seconds) ORDER BY alias,entry_date) FROM classes),'[]'::json),
    'sheets',(SELECT count(*)::int FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
      WHERE d.name_ar='${departmentLiteral}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      JOIN department d ON d.id=ds.department_id WHERE d.name_ar='${departmentLiteral}' AND ds.sheet_date>=DATE '2026-05-01'
      AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'))::text
`, { name: 'delta1-g64-imported-t4-classification-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
const daily = new Set(['G02','G06','G13'])
const dailyClasses = (readback.classes as Array<Record<string, any>>).filter(row => daily.has(row.alias))
const shiftClasses = (readback.classes as Array<Record<string, any>>).filter(row => row.alias === 'G04')
const noDailyPh = dailyClasses.length > 0 && dailyClasses.every(row => Number(row.holidaySeconds) === 0)
const shiftHasPh = shiftClasses.some(row => Number(row.holidaySeconds) > 0)
const preApproval = readback.sheets === 0 && readback.completedApprovalInstances === 0
const output = { gap: 'G-64', database: config.expectedDb, source: 'GAS May imported snapshot, migrated 1292', classifier: classificationResult,
  t4: t4Results, p2: p2Refusal, readback, expectedDeltaRemovedJod: '29.61', expectedByAlias: { G02: '15.00', G06: '11.61', G13: '3.00' },
  checks: { noDailyWageHolidaySeconds: noDailyPh, shiftCrewKeepsHolidaySeconds: shiftHasPh, beforeApprovalChain: preApproval },
  verdict: noDailyPh && shiftHasPh ? 'CLASSIFICATION VERIFIED; payroll/approval pending' : 'FAIL',
  classificationVerdict: noDailyPh && shiftHasPh ? null : 'product', payrollVerdict: p2Refusal && !p2Refusal.unexpectedlyStarted ? 'BLOCKED — source has no daily sheets or approval route' : null,
  sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-imported-t4.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
const identifiers = [...persons.values()].flatMap(person => [person.id, person.primaryContractId, person.jobNumber, person.name])
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, dailyDates: dailyClasses.length,
  noDailyPh, shiftHasPh, p2: p2Refusal, sheets: readback.sheets, sqlEvidence: output.sqlEvidence })}\n`)

function safe(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safe)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(?:^|_)(?:id|name|number|job|person|contract|department|site|client)(?:$|_)/i.test(key)
      && !/(?:Id|Name|Number|Job|Person|Contract|Department|Site|Client)$/.test(key))
    .map(([key, item]) => [key, safe(item)]))
}
