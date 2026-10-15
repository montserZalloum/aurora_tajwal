import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-3 recompute requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage3-p2-seq3-marker.json')
const outputPath = path.join(runDir, 'data/stage3-p2-seq3-run.json')
const resumeReadback = existsSync(markerPath)
if (existsSync(outputPath) && !resumeReadback) throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-3 one-shot guard refused: the sequence readback already exists.')
if (resumeReadback) {
  const priorMarker = JSON.parse(readFileSync(markerPath, 'utf8')) as { database: string; cycleId: string; intendedSequence: number; state: string }
  if (priorMarker.database !== config.expectedDb || priorMarker.intendedSequence !== 3
    || !['attempting','attempted_readback_complete'].includes(priorMarker.state)) {
    throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-3 resume refused: marker is not an unresolved single attempt.')
  }
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>
  cycle: { id: string; period_start: string; period_end: string }
  contractVersions: Array<{ alias: string; personId: string; contract: { id: string; effective_from: string; effective_to: string; pay_rate: number; supersedes_contract_id: string | null } }>
}
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; hours_by_month: Record<string, string>; days_worked_by_month: Record<string, number> }>
}
const authReport = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-a17-disjoint-period-authorizations.json'), 'utf8')) as {
  database: string; valid: boolean; totalItems: number; totalHours: string; readback: { authorizations: Array<{ id: string; status: string; consumedSeconds: number }> }
}
const sheets = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-sheet-approvals.json'), 'utf8')) as {
  database: string; totalSheets: number; actionsIssued: number; failure: unknown; mismatches: unknown[]
}
const p7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq2-run.json'), 'utf8')) as {
  database: string; sequence2Run: { id: string; sequence: number; status: string; payCycleId: string } | null
  sequence2SlipCount: number; p7Sequence2Lines: Array<{ id: string; alias: string; amount: string; payable: boolean; adjustmentStatus: string }>
  p7Sequence2Mismatches: unknown[]
}
if (world.cycle.period_start !== '2026-04-13' || world.cycle.period_end !== '2026-05-17'
  || world.people.length !== 41 || world.contractVersions.length !== 47 || world.people.some(person => !expected.employees.some(row => row.alias === person.alias))
  || authReport.database !== config.expectedDb || authReport.valid !== true || authReport.totalItems !== 31 || authReport.totalHours !== '136.5'
  || authReport.readback.authorizations.length !== 4 || sheets.database !== config.expectedDb || sheets.totalSheets !== 35
  || sheets.actionsIssued !== 48 || sheets.failure || sheets.mismatches.length
  || p7.database !== config.expectedDb || p7.sequence2Run?.sequence !== 2 || p7.sequence2Run.status !== 'completed'
  || p7.sequence2Run.payCycleId !== world.cycle.id || p7.sequence2SlipCount < 73 || p7.p7Sequence2Lines.length !== 6 || p7.p7Sequence2Mismatches.length) {
  throw new HarnessError('CONFIGURATION', `Sequence-3 recompute requires full sheets, four exact OT grants, six approved P-7 lines and sequence 2 on the same cycle: ${JSON.stringify({
    cycle: world.cycle, people: world.people.length, contracts: world.contractVersions.length, expectedPeople: expected.employees.length,
    auth: { database: authReport.database, valid: authReport.valid, totalItems: authReport.totalItems, totalHours: authReport.totalHours, count: authReport.readback.authorizations.length },
    sheets: { database: sheets.database, total: sheets.totalSheets, actions: sheets.actionsIssued, failure: sheets.failure, mismatches: sheets.mismatches.length },
    p7: { database: p7.database, run: p7.sequence2Run, slips: p7.sequence2SlipCount, lines: p7.p7Sequence2Lines.length, mismatches: p7.p7Sequence2Mismatches.length },
  })}.`)
}
const successors = world.contractVersions.filter(row => ['S014','S027','S085','S164','S260','S263'].includes(row.alias) && row.contract.supersedes_contract_id !== null)
if (successors.length !== 6) throw new HarnessError('CONFIGURATION', 'Sequence 3 requires all six successor contracts in the world readback.')
const cycleSql = world.cycle.id.replaceAll("'", "''")
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',coalesce((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status) ORDER BY sequence)
      FROM payroll_run WHERE pay_cycle_id='${cycleSql}'),'[]'::json),
    'participants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id='${cycleSql}'),
    'sheets',(SELECT count(*)::int FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE ds.department_id=(SELECT department_id FROM employment_contract ec JOIN pay_cycle_participation pp ON pp.employment_contract_id=ec.id
        WHERE pp.pay_cycle_id='${cycleSql}' LIMIT 1) AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17' AND ai.state='completed'),
    'payslips',(SELECT count(*)::int FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE r.pay_cycle_id='${cycleSql}'),
    'advances',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${world.people.map(person => q(person.personId)).join(',')}) AND ai.due_period='2026-05'),
    'p7Sequence2Count',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run r ON r.id=ps.payroll_run_id
      WHERE r.pay_cycle_id='${cycleSql}' AND r.sequence=2 AND pl.line_type='settlement_component' AND pl.adjustment_status='approved'))::text
`, { name: 'stage3-shut0405-p2-seq3-before-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; runs: Array<{ id: string; sequence: number; versionKind: string; status: string }>; participants: number; sheets: number; payslips: number; advances: number; p7Sequence2Count: number }
if (before.database !== config.expectedDb || before.runs.length !== (resumeReadback ? 3 : 2)
  || before.runs.some((row, i) => row.sequence !== i + 1 || row.status !== 'completed')
  || before.participants !== 47 || before.sheets !== 35 || before.payslips !== (resumeReadback ? 231 : 146) || before.advances !== 30 || before.p7Sequence2Count !== 6) {
  throw new HarnessError('DATABASE', `SHUT0405 sequence-3 preflight refused: ${JSON.stringify(before)}.`)
}
if (!resumeReadback) {
  mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
  writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id, priorRunId: p7.sequence2Run.id,
    intendedSequence: 3, callsAllowed: 1, state: 'attempting', writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
}

let actionResult: Record<string, unknown> | null = resumeReadback ? { skipped: true, reason: 'sequence 3 already exists; resuming only its read-only readback' } : null
let actionError: Record<string, unknown> | null = null
if (!resumeReadback) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
  try {
    const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
    await gotoScreen(page, 'P-2', {}, { config })
    try {
      actionResult = await p2.runPayCycle(page, { cycleId: world.cycle.id, stage: 'audit' }, {
        config, evidence: 'shot', evidenceKey: 'stage3-p2-shut0405-cycle-sequence3',
      }) as unknown as Record<string, unknown>
    } catch (error) {
      const value = error as { name?: unknown; kind?: unknown; payload?: unknown }
      actionError = { name: typeof value.name === 'string' ? value.name : 'UnknownError', kind: typeof value.kind === 'string' ? value.kind : null,
        message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
      await page.screenshot({ path: path.join(runDir, 'screenshots/stage3-p2-shut0405-cycle-sequence3-error.png'), fullPage: true }).catch(() => undefined)
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

const personIds = world.people.map(person => q(person.personId)).join(',')
const successorIds = successors.map(row => q(row.contract.id)).join(',')
const expectedOtValues = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorizations: Array<{ alias: string; entry_date?: string; date?: string; hours: string }>
}
const otValues = expectedOtValues.overtime_authorizations.map(row => `(${q(row.alias)},DATE ${q(row.entry_date ?? row.date ?? '')})`).join(',')
const afterSql = `
  WITH runs AS (SELECT id,pay_cycle_id,sequence,version_kind,status,started_at,computed_at FROM payroll_run WHERE pay_cycle_id='${cycleSql}'),
  seq3run AS (SELECT * FROM runs WHERE sequence=3 AND version_kind='audit' ORDER BY started_at DESC LIMIT 1),
  slips AS (SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,trim(ps.period_ref) AS period,
    ps.is_person_primary,ps.status,ps.halt_reason,ps.gross::text AS gross,ps.deductions::text AS deductions,ps.net::text AS net,p.master_job_number AS job_number,
    coalesce((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,'quantitySeconds',pl.quantity_seconds,
      'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,'amount',pl.amount::text,'payable',pl.payable,
      'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,'ruleSetVersion',pl.rule_set_version,'adjustmentStatus',pl.adjustment_status,
      'settlementCategory',sc.name_ar,'sequence',pl.sequence) ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=(SELECT id FROM seq3run)),
  seq3 AS (SELECT * FROM slips),
  ot_expected(alias,entry_date) AS (VALUES ${otValues})
  SELECT json_build_object('database',current_database(),
    'runs',coalesce((SELECT json_agg(json_build_object('id',id,'payCycleId',pay_cycle_id,'sequence',sequence,'versionKind',version_kind,'status',status,
      'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,started_at) FROM runs),'[]'::json),
    'sequence3Run',coalesce((SELECT json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status) FROM seq3run),null),
    'sequence3Slips',coalesce((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,'alias',substring(person.name_ar FROM 'S[0-9]{3}$'),
      'jobNumber',job_number,'contractId',employment_contract_id,'period',period,'isPersonPrimary',is_person_primary,'status',seq3.status,'haltReason',seq3.halt_reason,
      'gross',gross,'deductions',deductions,'net',net,'lines',lines) ORDER BY job_number,period,employment_contract_id)
      FROM seq3 JOIN person ON person.id=seq3.person_id),'[]'::json),
    'sequence3SlipCount',(SELECT count(*)::int FROM seq3),
    'sequence3Halves',coalesce((SELECT json_agg(json_build_object('period',h.period,'slips',h.slips,'people',h.people,'halted',h.halted,
      'gross',h.gross,'deductions',h.deductions,'net',h.net) ORDER BY h.period) FROM
      (SELECT period,count(*)::int AS slips,count(DISTINCT person_id)::int AS people,count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
       coalesce(sum(gross::numeric),0)::text AS gross,coalesce(sum(deductions::numeric),0)::text AS deductions,coalesce(sum(net::numeric),0)::text AS net FROM seq3 GROUP BY period) h),'[]'::json),
    'sequence3HaltedPayslips',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'contractId',s.employment_contract_id,'period',s.period,
      'status',s.status,'haltReason',s.halt_reason) ORDER BY s.job_number,s.period) FROM seq3 s JOIN person p ON p.id=s.person_id WHERE s.status='halted' OR s.halt_reason IS NOT NULL),'[]'::json),
    'successorSlips',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'contractId',ps.employment_contract_id,'period',trim(ps.period_ref),
      'payslipId',ps.id,'status',ps.status,'gross',ps.gross::text,'lines',(SELECT json_agg(json_build_object('hourClass',pl.hour_class,'quantitySeconds',pl.quantity_seconds,
       'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'amount',pl.amount::text,'payable',pl.payable,'ruleId',pl.rule_id) ORDER BY pl.sequence)
       FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY p.master_job_number,ps.period_ref) FROM payslip ps JOIN person p ON p.id=ps.person_id
       WHERE ps.payroll_run_id=(SELECT id FROM seq3run) AND ps.employment_contract_id IN (${successorIds})),'[]'::json),
    'p7Lines',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'period',trim(ps.period_ref),'amount',pl.amount::text,
      'payable',pl.payable,'status',pl.adjustment_status,'category',sc.name_ar,'runSequence',r.sequence) ORDER BY p.master_job_number)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE r.pay_cycle_id='${cycleSql}' AND r.sequence=3 AND pl.line_type='settlement_component'),'[]'::json),
    'advanceInstallments',coalesce((SELECT json_agg(json_build_object('alias',substring(p.name_ar FROM 'S[0-9]{3}$'),'amount',ai.amount::text,'duePeriod',btrim(ai.due_period::text),
      'postedLineId',ai.posted_payslip_line_id,'lineAmount',pl.amount::text,'period',trim(ps.period_ref),'runSequence',r.sequence) ORDER BY p.master_job_number)
      FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
      LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE p.id IN (${personIds}) AND ai.due_period='2026-05'),'[]'::json),
    'overtimeAuthorizations',coalesce((SELECT json_agg(json_build_object('id',oa.id,'fromDate',oa.from_date::text,'toDate',oa.to_date::text,'hoursCeiling',oa.hours_ceiling::text,
      'consumedSeconds',oa.consumed_seconds,'status',oa.status) ORDER BY oa.from_date) FROM overtime_authorization oa
      WHERE oa.department_id=(SELECT department_id FROM employment_contract ec JOIN pay_cycle_participation pp ON pp.employment_contract_id=ec.id WHERE pp.pay_cycle_id='${cycleSql}' LIMIT 1)
        AND oa.scope_kind='department_period' AND oa.from_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),'[]'::json),
    'overtimeClassification',coalesce((SELECT json_agg(json_build_object('alias',oe.alias,'date',oe.entry_date::text,'overtimeSeconds',dc.overtime_seconds,
      'authorizedSeconds',dc.authorised_overtime_seconds,'unauthorizedSeconds',dc.unauthorised_overtime_seconds)
      ORDER BY oe.entry_date,oe.alias) FROM ot_expected oe JOIN person p ON substring(p.name_ar FROM 'S[0-9]{3}$')=oe.alias
      JOIN day_classification dc ON dc.person_id=p.id AND dc.entry_date=oe.entry_date),'[]'::json),
    'advanceTotals',json_build_object('count',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05'),
      'total',(SELECT coalesce(sum(ai.amount),0)::text FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05'),
      'postedCount',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05' AND ai.posted_payslip_line_id IS NOT NULL),
      'postedTotal',(SELECT coalesce(sum(ai.amount),0)::text FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05' AND ai.posted_payslip_line_id IS NOT NULL)))::text
`
mkdirSync(path.join(runDir, 'sql'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'sql/stage3-p2-seq3-readback.sql'), `${afterSql.trim()}\n`, { mode: 0o600 })
const afterRaw = readonlyQuery(afterSql, { name: 'stage3-shut0405-p2-seq3-readback', config })
type Readback = { database: string; runs: Array<{ id: string; sequence: number; versionKind: string; status: string }>; sequence3Run: { id: string; sequence: number; versionKind: string; status: string } | null
  sequence3Slips: Array<Record<string, any>>; sequence3SlipCount: number; sequence3Halves: Array<Record<string, unknown>>; sequence3HaltedPayslips: Array<Record<string, unknown>>
  successorSlips: Array<Record<string, unknown>>; p7Lines: Array<Record<string, any>>; advanceInstallments: Array<Record<string, any>>
  overtimeAuthorizations: Array<Record<string, any>>; overtimeClassification: Array<Record<string, any>>; advanceTotals: Record<string, unknown> }
const after = JSON.parse(afterRaw.result.trim()) as Readback
const expectedByAlias = new Map(expected.employees.map(row => [row.alias,row]))
const expectedHoursByPersonHalf = [...new Set(after.sequence3Slips.map(row => `${row.alias}/${row.period}`))].map(key => {
  const [alias, period] = key.split('/') as [string, string]
  const row = expectedByAlias.get(alias)
  const slipHours = after.sequence3Slips.filter(slip => slip.alias === alias && slip.period === period)
    .flatMap(slip => slip.lines as Array<Record<string, unknown>>).filter(line => line.lineType === 'basic' || line.hourClass === 'basic')
    .reduce((sum, line) => sum + (line.quantitySeconds === null || line.quantitySeconds === undefined
      ? Number(line.quantity ?? 0) : Number(line.quantitySeconds) / 3600), 0)
  return { alias, period, expectedHours: row?.hours_by_month[period] ?? null, expectedDays: row?.days_worked_by_month[period] ?? null,
    seq3BasicLineHours: slipHours }
})
const expectedPairs = expectedOtValues.overtime_authorizations.map(row => `${row.alias}/${row.entry_date ?? row.date}`)
const classificationsValid = after.overtimeClassification.length === 31 && after.overtimeClassification.every(row => Number(row.unauthorizedSeconds) === 0)
  && expectedPairs.every(key => after.overtimeClassification.some(row => `${row.alias}/${row.date}` === key))
const authCeilingHours = after.overtimeAuthorizations.reduce((sum, row) => sum + Number(row.hoursCeiling), 0)
const authConsumedHours = after.overtimeAuthorizations.reduce((sum, row) => sum + Number(row.consumedSeconds) / 3600, 0)
const advanceTotals = after.advanceTotals
const p7Total = after.p7Lines.reduce((sum, row) => sum + Number(row.amount), 0)
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant', cycleId: world.cycle.id,
  stage: 'audit', intendedSequence: 3, callsToP2CycleAction: 1, priorSequenceCount: 2, actionResult, actionError,
  runCount: after.runs.length, runs: after.runs, sequence3Run: after.sequence3Run, sequence3SlipCount: after.sequence3SlipCount,
  sequence3Slips: after.sequence3Slips, sequence3Halves: after.sequence3Halves, sequence3HaltedPayslips: after.sequence3HaltedPayslips,
  successorContracts: successors.map(row => ({ alias: row.alias, contractId: row.contract.id, effectiveFrom: row.contract.effective_from, rate: row.contract.pay_rate,
    slips: after.successorSlips.filter(slip => slip.contractId === row.contract.id) })),
  expectedHoursByPersonHalf, overtimeAuthorizations: after.overtimeAuthorizations, overtimeAuthorizationTotals: { grants: after.overtimeAuthorizations.length,
    ceilingHours: authCeilingHours, consumedHours: authConsumedHours }, overtimeClassification: after.overtimeClassification, classificationsValid,
  p7Lines: after.p7Lines, p7LineCount: after.p7Lines.length, p7AmountTotal: p7Total,
  advanceInstallments: after.advanceInstallments, advanceTotals, sqlEvidence: afterRaw.path,
  stopReason: actionError ? 'P-2 screen/API refused; do not retry this sequence.' : after.sequence3Run?.status !== 'completed' ? 'Sequence 3 did not complete.'
    : after.sequence3HaltedPayslips.length ? 'One or more sequence-3 contract/half slips halted.' : after.sequence3SlipCount === 0 ? 'No sequence-3 payslips were produced.' : null }
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips-seq3.json'), `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id,
  sequence: after.sequence3Run?.sequence ?? null, run: after.sequence3Run, slipCount: after.sequence3SlipCount,
  slips: after.sequence3Slips, halves: after.sequence3Halves, haltedPayslips: after.sequence3HaltedPayslips,
  successors: report.successorContracts, p7Lines: after.p7Lines, advances: { totals: advanceTotals, installments: after.advanceInstallments },
  overtimeAuthorizationTotals: report.overtimeAuthorizationTotals, classificationsValid, sqlEvidence: afterRaw.path }, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id, intendedSequence: 3,
  state: 'attempted_readback_complete', actionError, observedRun: after.sequence3Run, readbackAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, runs: report.runs, sequence3Run: report.sequence3Run,
  sequence3SlipCount: report.sequence3SlipCount, halves: report.sequence3Halves, halted: after.sequence3HaltedPayslips.length,
  successorSlips: after.successorSlips.length, otGrants: after.overtimeAuthorizations.length, otCeilingHours: authCeilingHours,
  otConsumedHours: authConsumedHours, classificationsValid, p7LineCount: after.p7Lines.length, p7AmountTotal: p7Total,
  advanceTotals, stopReason: report.stopReason }) + '\n')
if (after.database !== config.expectedDb || after.runs.length !== 3 || after.sequence3Run?.sequence !== 3 || after.sequence3Run.status !== 'completed'
  || after.sequence3SlipCount === 0 || after.sequence3HaltedPayslips.length || after.successorSlips.length < 6 || !classificationsValid) {
  throw new HarnessError('DATABASE', 'SHUT0405 sequence-3 readback did not show the completed cycle, all six successors, and the 31 authorized OT rows.')
}
