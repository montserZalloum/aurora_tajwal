import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p9 } from '../../../../../../tools/e2e/actions/index.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g86_shutdown') throw new HarnessError('CONFIGURATION', 'G-86 requires the guarded shutdown approved-sheet clone.')

const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const sourceWorld = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string; nameAr?: string }>
}
const sourceTwins = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage1b-twin-readback.json'), 'utf8')) as {
  twins: Array<{ alias: string; effectiveChange: string; versions: Array<{ id: string; personId: string; payRate: string; effectiveFrom: string; effectiveTo: string | null }> }>
}
const twins = sourceTwins.twins.map(twin => {
  const person = sourceWorld.people.find(row => row.alias === twin.alias)
  const predecessor = twin.versions[0]
  const successor = twin.versions[1]
  if (!person || !predecessor || !successor) throw new HarnessError('CONFIGURATION', `G-86 source mapping is incomplete for ${twin.alias}.`)
  return { alias: twin.alias, personId: person.personId, personKey: person.masterJobNumber,
    personName: person.nameAr ?? '', predecessorId: predecessor.id, successorId: successor.id,
    effectiveChange: twin.effectiveChange, predecessorRate: predecessor.payRate, successorRate: successor.payRate }
})
const aliases = twins.map(row => row.alias)
const targetSql = twins.map(row => `SELECT ${sqlQuote(row.alias)}::text AS alias,${sqlQuote(row.personId)}::text AS person_id,
  ${sqlQuote(row.predecessorId)}::text AS predecessor_id,${sqlQuote(row.successorId)}::text AS successor_id,
  ${sqlQuote(row.predecessorRate)}::numeric AS predecessor_rate,${sqlQuote(row.successorRate)}::numeric AS successor_rate`).join(' UNION ALL ')
const precheckRaw = readonlyQuery(`
WITH targets AS (${targetSql}), cycles AS (
  SELECT pc.id,COUNT(pp.employment_contract_id)::int AS participant_count
    FROM pay_cycle pc LEFT JOIN pay_cycle_participation pp ON pp.pay_cycle_id=pc.id AND pp.left_at IS NULL
   WHERE pc.kind='free_date' AND pc.period_start=DATE '2026-04-13' AND pc.period_end=DATE '2026-05-17'
   GROUP BY pc.id
)
SELECT json_build_object('database',current_database(),'cycleCount',(SELECT count(*)::int FROM cycles),
  'participantCount',(SELECT participant_count FROM cycles LIMIT 1),
  'cycleRunCount',(SELECT count(*)::int FROM payroll_run WHERE pay_cycle_id IN (SELECT id FROM cycles)),
  'targetParticipants',(SELECT COALESCE(json_agg(json_build_object('alias',t.alias,'predecessorSelected',
    EXISTS(SELECT 1 FROM pay_cycle_participation pp JOIN cycles c ON c.id=pp.pay_cycle_id
      WHERE pp.person_id=t.person_id AND pp.employment_contract_id=t.predecessor_id AND pp.left_at IS NULL),
  'successorExplicitlySelected',EXISTS(SELECT 1 FROM pay_cycle_participation pp JOIN cycles c ON c.id=pp.pay_cycle_id
      WHERE pp.person_id=t.person_id AND pp.employment_contract_id=t.successor_id AND pp.left_at IS NULL)) ORDER BY t.alias),'[]'::json) FROM targets t)
)::text
`, { name: 'g86-shutdown-cycle-p2-precheck', config })
const precheck = JSON.parse(precheckRaw.result.trim()) as Record<string, any>
const precheckPath = precheckRaw.path
redactFile(precheckPath, twins.flatMap(row => [row.personId,row.predecessorId,row.successorId]))
if (precheck.database !== config.expectedDb || precheck.cycleCount !== 1 || precheck.participantCount !== 41 || precheck.cycleRunCount !== 0
  || precheck.targetParticipants?.length !== 6
  || precheck.targetParticipants.some((row: Record<string, any>) => !row.predecessorSelected || row.successorExplicitlySelected)) {
  throw new HarnessError('DATABASE', `G-86 retest requires the P-9-selected predecessor cohort, no manually selected successors and no prior cycle runs: ${JSON.stringify(precheck)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
let cycleId = ''
let auditResult: Record<string, unknown> | null = null
let auditError: string | null = null
let paymentResult: Record<string, unknown> | null = null
let paymentError: Record<string, unknown> | null = null
let traceAudit = path.join(runDir, 'traces/g86-shutdown-p2-audit.zip')
let tracePayment = path.join(runDir, 'traces/g86-shutdown-p2-payment-blocker.zip')
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  const cycleChoices = await p9.readFreeDateCycles(page, { config })
  const cycleChoice = cycleChoices.find(row => row.label.includes('13/04/2026') && row.label.includes('17/05/2026'))
  if (!cycleChoice?.value) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-9 does not list the source free-date cycle through the visible cycle picker.')
  cycleId = cycleChoice.value
  await gotoScreen(page, 'P-2', {}, { config })
  await page.addStyleTag({ content: 'main h1,main h2,main h3{filter:blur(10px)!important}main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })

  await context.tracing.startChunk({ title: 'G-86 cycle successor audit pricing' })
  try {
    const result = await p2.runPayCycle(page, { cycleId, stage: 'audit' }, { config, evidence: 'none' }) as unknown as Record<string, any>
    auditResult = { sequence: result.sequence ?? null, status: result.status ?? null,
      haltCount: Array.isArray(result.halts) ? result.halts.length : null,
      haltCodes: Array.isArray(result.halts) ? result.halts.map((row: unknown) => safeSummary(row)) : [] }
  } catch (error) {
    auditError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  } finally {
    await page.screenshot({ path: path.join(runDir, 'screenshots/g86-shutdown-p2-audit.png'), animations: 'disabled', fullPage: true })
    await context.tracing.stopChunk({ path: traceAudit })
  }

  await context.tracing.startChunk({ title: 'G-86 unsigned successor day payment blocker' })
  try {
    const result = await p2.runPayCycle(page, { cycleId, stage: 'payment' }, { config, evidence: 'none' }) as unknown as Record<string, any>
    paymentResult = { sequence: result.sequence ?? null, status: result.status ?? null,
      haltCount: Array.isArray(result.halts) ? result.halts.length : null,
      haltCodes: Array.isArray(result.halts) ? result.halts.map((row: unknown) => safeSummary(row)) : [] }
  } catch (error) {
    const row = error as { name?: string; kind?: string; status?: number; message?: string; payload?: Record<string, unknown> }
    paymentError = { name: row.name ?? 'Error', kind: row.kind ?? null, status: row.status ?? null,
      message: row.message ?? String(error), payload: safeSummary(row.payload ?? null) }
  } finally {
    await page.screenshot({ path: path.join(runDir, 'screenshots/g86-shutdown-p2-payment-blocker.png'), animations: 'disabled', fullPage: true })
    await context.tracing.stopChunk({ path: tracePayment })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const identifiers = [...sourceWorld.people.flatMap(person => [person.personId,person.masterJobNumber,person.nameAr]),
  ...twins.flatMap(row => [row.personId,row.personKey,row.personName,row.predecessorId,row.successorId]),cycleId]
for (const file of [traceAudit,tracePayment]) sanitizeTraceArchive(file,{identifiers:identifiers.filter(Boolean)})

const raw = readonlyQuery(`
WITH target_data AS (${targetSql}),
cycle AS (
  SELECT pc.id FROM pay_cycle pc WHERE pc.kind='free_date' AND pc.period_start=DATE '2026-04-13' AND pc.period_end=DATE '2026-05-17'
), audit_run AS (
  SELECT pr.id,pr.sequence,pr.status FROM payroll_run pr JOIN cycle c ON c.id=pr.pay_cycle_id WHERE pr.version_kind='audit'
  ORDER BY pr.sequence DESC LIMIT 1
), classes AS (
  SELECT t.alias,CASE WHEN ec.id=t.predecessor_id THEN 'predecessor' WHEN ec.id=t.successor_id THEN 'successor' ELSE 'other' END AS segment,
         ec.pay_rate::text AS daily_rate,ec.effective_from,ec.effective_to,ec.attendance_type,
         pl.line_type,pl.quantity_seconds,pl.unit_rate::text AS hourly_rate,pl.amount::text AS amount,pl.exact_amount::text AS exact_amount
    FROM target_data t JOIN employment_contract ec ON ec.person_id=t.person_id
    JOIN payslip ps ON ps.employment_contract_id=ec.id
    JOIN audit_run ar ON ar.id=ps.payroll_run_id
    LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id AND pl.line_type='basic'
   WHERE ec.id IN (t.predecessor_id,t.successor_id)
), explicit_rows AS (
  SELECT t.alias,count(pp.employment_contract_id) FILTER (WHERE pp.employment_contract_id=t.predecessor_id)::int AS predecessor_rows,
         count(pp.employment_contract_id) FILTER (WHERE pp.employment_contract_id=t.successor_id)::int AS successor_rows
    FROM target_data t CROSS JOIN cycle c LEFT JOIN pay_cycle_participation pp ON pp.pay_cycle_id=c.id AND pp.person_id=t.person_id AND pp.left_at IS NULL
   GROUP BY t.alias,t.predecessor_id,t.successor_id
), approval_summary AS (
  SELECT count(DISTINCT ds.id)::int AS sheets,count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed_instances,
         count(DISTINCT ai.id) FILTER (WHERE ai.state<>'completed')::int AS incomplete_instances
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
   WHERE ds.sheet_date>=DATE '2026-04-13' AND ds.sheet_date<=DATE '2026-05-17'
), approval_steps AS (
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
  'runs',(SELECT COALESCE(json_agg(json_build_object('versionKind',version_kind,'sequence',sequence,'status',status) ORDER BY sequence),'[]'::json)
    FROM payroll_run pr JOIN cycle c ON c.id=pr.pay_cycle_id),
  'auditRun',(SELECT json_build_object('sequence',sequence,'status',status) FROM audit_run),
  'explicitParticipants',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'predecessorRows',predecessor_rows,'successorRows',successor_rows)
    ORDER BY alias),'[]'::json) FROM explicit_rows),
  'segments',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'segment',segment,'attendanceType',attendance_type,
    'dailyRate',daily_rate,'effectiveFrom',effective_from,'effectiveTo',effective_to,'lineType',line_type,
    'quantitySeconds',quantity_seconds,'hourlyRate',hourly_rate,'amount',amount,'exactAmount',exact_amount) ORDER BY alias,segment),'[]'::json) FROM classes),
  'approvalSummary',(SELECT json_build_object('sheets',sheets,'completedInstances',completed_instances,'incompleteInstances',incomplete_instances) FROM approval_summary),
  'approvalSteps',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'role',role,'routedSheets',routed_sheets,'completedSteps',completed_steps)
    ORDER BY ordinal),'[]'::json) FROM approval_steps),
  'runCount',(SELECT count(*)::int FROM payroll_run pr JOIN cycle c ON c.id=pr.pay_cycle_id),
  'explicitParticipantCount',(SELECT count(*)::int FROM pay_cycle_participation pp JOIN cycle c ON c.id=pp.pay_cycle_id WHERE pp.left_at IS NULL)
)::text
`, { name: 'g86-shutdown-cycle-successor-recompute-readback', config })
const readback = JSON.parse(raw.result.trim()) as Record<string, any>
redactFile(raw.path, twins.flatMap(row => [row.personId,row.predecessorId,row.successorId]))

const grossExpectation = twins.map(row => ({ alias: row.alias, predecessorRate: row.predecessorRate, successorRate: row.successorRate,
  predecessorHourlyJod: (Number(row.predecessorRate)/12).toFixed(4), successorHourlyJod: (Number(row.successorRate)/12).toFixed(4),
  effectiveChange: row.effectiveChange }))
const segmentRows = readback.segments as Array<Record<string, any>>
const segmentMap = new Map<string, Record<string, any>>()
for (const row of segmentRows) segmentMap.set(`${row.alias}:${row.segment}`,row)
const pricesPass = twins.every(row => {
  const predecessor = segmentMap.get(`${row.alias}:predecessor`)
  const successor = segmentMap.get(`${row.alias}:successor`)
  return Boolean(predecessor && successor && predecessor.dailyRate === row.predecessorRate
    && successor.dailyRate === row.successorRate && Number(predecessor.quantitySeconds) > 0 && Number(successor.quantitySeconds) > 0
    && Math.abs(Number(predecessor.hourlyRate) - Number(row.predecessorRate)/12) < 0.0001
    && Math.abs(Number(successor.hourlyRate) - Number(row.successorRate)/12) < 0.0001)
})
const gateText = JSON.stringify({ paymentResult, paymentError })
const blockingItems = (paymentError?.payload as Record<string, any> | undefined)?.details?.items as Array<Record<string, any>> | undefined
const unsignedSuccessorDay = blockingItems?.some(item => item.kind === 'unapproved_days'
  && Array.isArray(item.days) && item.days.some((day: Record<string, any>) => day.entry_date === '2026-04-29' && day.status === 'unsigned')) === true
const blockerPass = paymentError?.status === 409 && /unapproved_days|غير موقّع|unsigned/i.test(gateText) && unsignedSuccessorDay
  && (paymentResult?.status !== 'مكتمل')
const approvals = readback.approvalSummary
const routingPass = approvals?.sheets === 35 && approvals.completedInstances === 23 && approvals.incompleteInstances === 0
  && readback.approvalSteps?.length === 4 && readback.approvalSteps.every((row: Record<string, any>) => row.routedSheets === 23 && row.completedSteps === 23)
const pass = !auditError && auditResult?.status === 'مكتمل' && pricesPass && blockerPass && routingPass
  && readback.explicitParticipantCount === 41

const evidence = {
  gap: 'G-86', database: config.expectedDb, case: 'P-9 selected predecessor participants with in-window E-3 successors; no successor participation rows added in this retest.',
  sourceContracts: grossExpectation, precheck: { ...precheck, sqlEvidence: path.relative(runDir, precheckPath).split(path.sep).join('/') },
  p9Cycle: { periodStart: '2026-04-13', periodEnd: '2026-05-17', explicitParticipantCount: 41 },
  p2Audit: auditResult, p2AuditError: auditError, p2Payment: paymentResult, p2PaymentError: paymentError,
  readback, sqlEvidence: path.relative(runDir, raw.path).split(path.sep).join('/'),
  screenshots: ['screenshots/g86-shutdown-p2-audit.png','screenshots/g86-shutdown-p2-payment-blocker.png'],
  traces: ['traces/g86-shutdown-p2-audit.zip','traces/g86-shutdown-p2-payment-blocker.zip'],
  checks: { predecessorAndSuccessorSegmentsAtOwnRates: pricesPass, unsignedSuccessorDayBlocker: blockerPass,
    approvalRoutingUnchanged: routingPass, noManualSuccessorParticipation: readback.explicitParticipantCount === 41 },
  verdict: pass ? 'PASS' : 'FAIL — inspect the G-86 business evidence',
}
const output = path.join(runDir, 'data/g86-shutdown-cycle-retest.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: evidence.gap, verdict: evidence.verdict, p2Audit: auditResult, p2AuditError: auditError,
  p2Payment: paymentResult, p2PaymentError: paymentError, checks: evidence.checks, segments: readback.segments,
  approvalSummary: readback.approvalSummary, approvalSteps: readback.approvalSteps, runCount: readback.runCount, sqlEvidence: evidence.sqlEvidence })}\n`)
if (!pass) process.exitCode = 1

function sqlQuote(value: string) { return `'${value.replaceAll("'", "''")}'` }
function safeSummary(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeSummary)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(?:id|name|number|no|person|employee|contract|client|department|site|run|sheet|subject)(?:$|_)/i.test(key))
    .map(([key,item]) => [key,safeSummary(item)]))
}
function redactFile(file: string, values: string[]) {
  let data = readFileSync(file, 'utf8')
  for (const value of values) if (value) data = data.replaceAll(value,'[REDACTED_ID]')
  writeFileSync(file,data,{mode:0o600})
}
