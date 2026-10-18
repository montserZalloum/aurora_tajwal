import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveShot, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 single P-2 run requires the guarded qaa DB and ports 3761/4961.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const preflight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p2-preflight.json'), 'utf8')) as {
  database: string; ui: { startEnabled: boolean }; sqlState: { payrollRuns: number; payslips: number; dailySheets: number; completedApprovalInstances: number }
}
const { client, site, department } = world.scope
const esc = (value: string) => value.replaceAll("'", "''")
if (preflight.database !== config.expectedDb || preflight.ui.startEnabled !== true || preflight.sqlState.payrollRuns !== 0
  || preflight.sqlState.payslips !== 0 || preflight.sqlState.dailySheets !== 31 || preflight.sqlState.completedApprovalInstances !== 31) {
  throw new HarnessError('CONFIGURATION', `One-run guard refused: P-2 readiness or approved-sheet readback differs from the checkpoint: ${JSON.stringify(preflight)}.`)
}
const dept = esc(department.id)
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${dept}' AND year_month='2026-05'),
    'attendance',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id='${dept}' AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id='${dept}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      WHERE ds.department_id='${dept}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'))::text
`, { name: 'stage2-gold05-p2-one-run-before-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.payrollRuns !== 0 || before.payslips !== 0 || before.dailySheets !== 31
  || before.completedApprovalInstances !== 31 || before.attendance === 0) {
  throw new HarnessError('DATABASE_GUARD', `P-2 one-run SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
const actionResults: Array<{ stage: string; runId: string | null; sequence: number | null; status: string | null }> = []
const actionErrors: Array<{ stage: string; name: string; kind: string | null; status: number | null }> = []
let p2Conflict: Record<string, unknown> | null = null
let freezeBeforeCorrection: Record<string, unknown> | null = null
let closeReadiness: Record<string, any> | null = null
let closeProposal: Record<string, unknown> | null = null
let tracePath: string | null = null
try {
  await startTrace(context, 'GDP QA A case 2 annual leave hold, freeze, and close gate')
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  for (const stage of ['audit', 'payment'] as const) {
    try {
      const result = await p2.runPayroll(page, { month: '2026-05', scope: department.id, stage }, {
        config, evidence: 'shot', evidenceKey: `case2-p2-${stage}-open-conflict`,
      }) as unknown as Record<string, any>
      actionResults.push({ stage, runId: String(result.id ?? '') || null,
        sequence: Number(result.sequence) || null, status: String(result.status ?? '') || null })
      await saveShot(page, 'D13', `case2-p2-${stage}-open-conflict`)
    } catch (error) {
      actionErrors.push({ stage, name: error instanceof Error ? error.name : 'UnknownError',
        kind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        status: typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null })
      break
    }
  }
  const latest = actionResults.at(-1)
  if (latest?.sequence) {
    try {
      const observed = await p2.readSickLeaveAttendanceConflict(page, {}, { config }) as any
      p2Conflict = { conflictDates: observed.conflictDates, zeroPay: observed.zeroPay,
        actionable: observed.actionable, r8Guidance: observed.r8HoursReductionGuidance,
        correctionGuidance: observed.leaveCorrectionGuidance, queueLinkCount: observed.queueHrefs?.length ?? 0 }
    } catch (error) {
      p2Conflict = { readErrorKind: typeof error === 'object' && error !== null && 'kind' in error
        ? String((error as { kind: unknown }).kind) : 'unknown' }
    }
    await saveShot(page, 'D13', 'case2-p2-conflict-guidance')
    try {
      await p2.freezeRun(page, { runId: latest.runId ?? undefined, sequence: latest.sequence, month: '2026-05', scope: department.id,
        reason: 'G-93 retest: freeze gate while two paid-leave conflicts remain open.' }, { config })
      freezeBeforeCorrection = { result: 'accepted-unexpectedly', sequence: latest.sequence }
    } catch (error) {
      freezeBeforeCorrection = { result: 'refused', sequence: latest.sequence,
        kind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
        status: typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null,
        code: typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : null }
    }
    await saveShot(page, 'D13', 'case2-p2-freeze-open-conflict')
    try {
      const readiness = await p11.readReadiness(page, { month: '2026-05', scope: department.nameAr }, { config })
      closeReadiness = { status: readiness.status, blockerCount: readiness.blockers.length,
        conflictVisible: readiness.blockers.some(row => /إجازة|الحضور/.test(row.text)),
        approvalBlockerCount: readiness.approvalBlockers.length, paymentRun: readiness.paymentRun,
        workflow: readiness.workflow, proposeEnabled: readiness.proposeEnabled, approveEnabled: readiness.approveEnabled }
      await saveShot(page, 'D13', 'case2-p11-open-conflict-readiness')
      if (readiness.proposeEnabled) {
        try {
          const proposal = await p11.propose(page, { month: '2026-05', scope: department.nameAr }, { config }) as any
          closeProposal = { result: 'accepted-unexpectedly', status: proposal.status }
        } catch (error) {
          closeProposal = { result: 'refused', kind: typeof error === 'object' && error !== null && 'kind' in error
            ? String((error as { kind: unknown }).kind) : null,
            status: typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null }
        }
      } else closeProposal = { result: 'disabled-by-readiness' }
    } catch (error) {
      closeReadiness = { result: 'read-failed', kind: typeof error === 'object' && error !== null && 'kind' in error
        ? String((error as { kind: unknown }).kind) : null }
      closeProposal = { result: 'unavailable' }
    }
  }
} finally {
  tracePath = await stopSanitizedTrace(context, 'case2-p2-open-conflict-freeze-close.zip')
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),'client','${esc(client.nameAr)}','site','${esc(site.nameAr)}','department','${esc(department.nameAr)}',
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${dept}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'payslips',COALESCE((SELECT json_agg(json_build_object('jobNumber',p.master_job_number,'personId',p.id,
      'contractId',ps.employment_contract_id,'payslipId',ps.id,'status',ps.status,'haltReason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payrollRunId',ps.payroll_run_id,
      'sequence',r.sequence,'versionKind',r.version_kind,
      'lineCount',(SELECT count(*)::int FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY r.sequence,p.master_job_number,ps.employment_contract_id)
      FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id),'[]'::json),
    'runCount',(SELECT count(*) FROM runs))::text
`, { name: 'stage2-gold05-p2-one-run-readback', config })
const readback = JSON.parse(readbackRaw.result.trim()) as {
  database: string; client: string; site: string; department: string; periodStatus: string | null
  runs: Array<Record<string, any>>; payslips: Array<Record<string, any>>; runCount: number
}
if (readback.database !== config.expectedDb || readback.client !== client.nameAr || readback.site !== site.nameAr
  || readback.department !== department.nameAr || readback.runCount > 2) {
  throw new HarnessError('DATABASE', 'Persisted P-2 readback escaped the expected qaa scope.')
}
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const slips = readback.payslips.map(row => ({ ...row, alias: aliasByJob.get(String(row.jobNumber)) ?? null }))
const haltedPayslips = slips.filter(row => row.status === 'halted' || Boolean(row.haltReason))
const haltedPeople = [...new Set(haltedPayslips.map(row => row.alias))]
const runSummaries = readback.runs.map(run => {
  const rows = slips.filter(row => row.payrollRunId === run.id)
  const held = rows.filter(row => row.status === 'halted' || Boolean(row.haltReason))
  return { sequence: Number(run.sequence), versionKind: run.versionKind, status: run.status, slipCount: rows.length,
    heldAliases: [...new Set(held.map(row => row.alias))], heldCount: held.length, computedCount: rows.length - held.length }
})
const sanitizedSlips = slips.map(row => ({ alias: row.alias, sequence: Number(row.sequence), versionKind: row.versionKind,
  status: row.status, haltReason: row.haltReason, gross: row.gross, deductions: row.deductions, net: row.net, lineCount: row.lineCount }))
const actionSummary = actionResults.map(({ stage, sequence, status }) => ({ stage, sequence, status }))
const report = { database: config.expectedDb, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant', period: '2026-05',
  before: { periodStatus: before.periodStatus, attendance: before.attendance, dailySheets: before.dailySheets,
    completedApprovalInstances: before.completedApprovalInstances, payrollRuns: before.payrollRuns, payslips: before.payslips },
  actions: actionSummary, actionErrors, persistedRunCount: readback.runCount,
  runs: runSummaries, payslipCount: slips.length, payslips: sanitizedSlips, heldAliases: haltedPeople,
  conflictGuidance: p2Conflict, freezeBeforeCorrection, closeReadiness, closeProposal, trace: tracePath,
  sqlEvidence: [readbackRaw.path], expected: 'audit and payment versions each compute 13 slips; only D13 is held with two May 3/4 annual conflict dates.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/case2-p2-initial-hold.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, actions: actionSummary, persistedRunCount: report.persistedRunCount,
  runs: runSummaries, heldAliases: haltedPeople, conflictGuidance: p2Conflict, freeze: freezeBeforeCorrection,
  closeReadiness: closeReadiness && { status: closeReadiness.status, blockerCount: closeReadiness.blockerCount,
    conflictVisible: closeReadiness.conflictVisible, proposeEnabled: closeReadiness.proposeEnabled }, closeProposal, trace: tracePath })}\n`)
if (actionResults.length !== 2 || readback.runCount !== 2 || slips.length !== 28 || runSummaries.length !== 2
  || runSummaries.some(run => run.slipCount !== 14 || run.heldCount !== 1 || run.heldAliases.length !== 1
    || run.heldAliases[0] !== 'D13' || run.computedCount !== 13)
  || JSON.stringify([...(p2Conflict?.conflictDates as string[] ?? [])].sort()) !== JSON.stringify(['2026-05-03', '2026-05-04'])
          || p2Conflict?.zeroPay !== true || freezeBeforeCorrection?.result !== 'refused'
  || !closeReadiness || closeReadiness.proposeEnabled !== false
  || !['refused', 'disabled-by-readiness'].includes(String(closeProposal?.result))) {
  throw new HarnessError('DATABASE', 'Expected D13-only hold, freeze refusal, and close gate while the two annual conflicts remain open.')
}
