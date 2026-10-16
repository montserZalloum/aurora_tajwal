import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, classification, p2, t1, t4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-63 contract preview requires the guarded rules clone on ports 3742/4942.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g63-contract-${name}`, config }).result.trim()
const asJson = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type ActiveRuleSet = { id: string; name: string }
type DraftRuleSet = { id: string; name: string; status: string; forkedFromId: string }
type Fixture = { personId: string; personName: string; contractId: string; contractRate: string; siteId: string; site: string; departmentId: string; department: string }
const source = asJson<ActiveRuleSet>(read(`SELECT json_build_object('id',id,'name',name)::text FROM rule_set WHERE kind='system' AND status='active' ORDER BY version DESC,created_at DESC LIMIT 1`, 'active-set'))
const draft = asJson<DraftRuleSet>(read(`SELECT json_build_object('id',id,'name',name,'status',status,'forkedFromId',forked_from_id)::text FROM rule_set WHERE kind='system' AND status='draft' AND forked_from_id=${q(source.id)} ORDER BY created_at DESC,id DESC LIMIT 1`, 'draft-set'))
const fixture = asJson<Fixture>(read(`SELECT json_build_object('personId',p.id,'personName',p.name_ar,'contractId',ec.id,'contractRate',ec.pay_rate::text,'siteId',s.id,'site',s.name_ar,'departmentId',d.id,'department',d.name_ar)::text FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN site s ON s.id=ec.site_id JOIN department d ON d.id=ec.department_id WHERE p.master_job_number='90000' AND s.name_ar='سمنترا — الراجحي' AND ec.attendance_type='يوميات' AND ec.effective_from<=DATE '2026-05-08' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-08') ORDER BY ec.effective_from DESC LIMIT 1`, 'm01-contract'))
if (!source?.id || !draft?.id || draft.status !== 'draft' || draft.forkedFromId !== source.id || !fixture?.contractId) {
  throw new Error('The expected active source, forked draft and Cementra M01 contract must exist before this retest.')
}

const browser = await launchBrowser(config)
const supervisorContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-SUPERVISOR' })
const payrollContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-PAYROLL' })
const managerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const supervisor = await loginAs(supervisorContext, 'QA-GFVB-RULES-SUPERVISOR', config)
  const payroll = await loginAs(payrollContext, 'QA-GFVB-RULES-PAYROLL', config)
  const manager = await loginAs(managerContext, 'U-140', config)

  const thursday = await t1.createManualEntry(supervisor, {
    alias: '90000', date: '2026-05-07', siteName: fixture.site, departmentName: fixture.department,
    contractId: fixture.contractId, clockIn: '06:00', clockOut: '14:00',
    reasonCode: 'لم تُسجَّل بصمة', note: 'GF lane B G-63 setup: synthetic 8-hour day to exercise the contract-rate preview.',
  }, { config, evidence: 'full', evidenceKey: 'g63-m01-thursday-manual-entry' })
  const friday = await t1.createManualEntry(supervisor, {
    alias: '90000', date: '2026-05-08', siteName: fixture.site, departmentName: fixture.department,
    contractId: fixture.contractId, clockIn: '06:00', clockOut: '14:00',
    reasonCode: 'لم تُسجَّل بصمة', note: 'GF lane B G-40/G-63 setup: synthetic Friday shift for the holiday array and daily-wage preview.',
  }, { config, evidence: 'full', evidenceKey: 'g40-m01-friday-manual-entry' })
  for (const [label, entry] of [['Thursday', thursday], ['Friday', friday]] as const) {
    if (entry.status < 200 || entry.status >= 300) throw new ProductError('API_NON_2XX', `T-1 ${label} entry returned HTTP ${entry.status}.`)
  }

  const payrollRun = await p2.runPayroll(payroll, { month: '2026-05', scope: fixture.department, stage: 'audit' }, { config, evidence: 'full', evidenceKey: 'g63-p2-may-audit-run' })
  const periodRows = read(`SELECT coalesce(json_agg(json_build_object('id',id,'yearMonth',year_month::text,'departmentId',department_id,'status',status) ORDER BY id),'[]'::json)::text FROM accounting_period WHERE department_id=${q(fixture.departmentId)} AND year_month='2026-05'`, 'may-period-after-p2')
  const attendanceRows = read(`SELECT coalesce(json_agg(json_build_object('id',ar.id,'date',ar.entry_date::text,'recordSeconds',ar.payable_seconds,'classification',json_build_object('basic',dc.basic_seconds,'rest',dc.rest_day_seconds,'holiday',dc.holiday_seconds),'contractRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind) ORDER BY ar.entry_date),'[]'::json)::text FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id WHERE ar.employment_contract_id=${q(fixture.contractId)} AND ar.entry_date BETWEEN DATE '2026-05-07' AND DATE '2026-05-08'`, 'm01-attendance-after-p2')

  const completeness = await a9.runCompleteness(manager, { ruleSetId: draft.id }, { config, evidence: 'shot', evidenceKey: 'g63-a12-contract-preview-completeness' })
  const dryRun = await a9.dryRun(manager, { ruleSet: draft.name, ruleSetId: draft.id, period: '2026-05', effectiveFrom: '2026-05-01' }, { config, evidence: 'full', evidenceKey: 'g63-a9-contract-preview-may-dry-run' })
  if (completeness.status < 200 || completeness.status >= 300 || dryRun.status < 200 || dryRun.status >= 300) {
    throw new ProductError('API_NON_2XX', `A-12/A-9 returned ${completeness.status}/${dryRun.status}.`)
  }

  let dryRead = ''
  for (let attempt = 0; attempt < 90; attempt += 1) {
    dryRead = read(`SELECT json_build_object('jobStatus',j.status,'error',j.error,'reportId',j.report_id,'reportStatus',dr.status,'rowCount',dr.row_count,'summary',dr.summary,'rows',dr.rows,'skipped',dr.skipped,'kindOutcomes',dr.kind_outcomes,'truncated',dr.truncated)::text FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${q(draft.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `may-dry-run-${attempt + 1}`)
    if (dryRead) {
      const state = asJson<{ jobStatus: string }>(dryRead)
      if (state.jobStatus === 'complete' || state.jobStatus === 'failed') break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  const report = asJson<{ jobStatus: string; error: unknown; reportId: string; reportStatus: string; rowCount: number; summary: Record<string, unknown>; rows: unknown[]; skipped: unknown[]; kindOutcomes: unknown[]; truncated: boolean }>(dryRead)
  const dailySkips = (report.summary?.skipped_subjects as Array<{ reason?: string }> | undefined ?? []).filter((item) => item.reason?.includes('pay_model.daily_wage'))
  const periodBeforeEffective = report.summary?.period_before_effective
  const dailyDeltas = (report.summary?.employee_deltas as Array<{ employmentContractId: string; personNameAr: string | null; before: string; after: string; delta: string }> | undefined ?? [])
  save('g63-contract-rate-dry-run', {
    database: config.expectedDb, actor: 'U-140 / project_manager', draftRuleSet: draft, effectiveFrom: '2026-05-01',
    setup: { manualEntries: [{ date: '2026-05-07', ...thursday }, { date: '2026-05-08', ...friday }], p2AuditRun: payrollRun, periods: asJson(periodRows), m01Attendance: asJson(attendanceRows) },
    contractOracle: { personId: fixture.personId, personName: fixture.personName, contractId: fixture.contractId, contractRate: fixture.contractRate, rateKind: 'daily', expectedForEightHours: fixture.contractRate },
    completenessStatus: completeness.status, dryRunHttpStatus: dryRun.status, report, dailyWageSkipCount: dailySkips.length,
    periodBeforeEffective, dailyWageEmployeeDeltas: dailyDeltas,
  })

  if (report.jobStatus !== 'complete' || report.reportStatus !== 'complete' || report.truncated) {
    throw new Error(`G-63 dry-run report was not complete: ${JSON.stringify({ jobStatus: report.jobStatus, reportStatus: report.reportStatus, truncated: report.truncated, error: report.error })}`)
  }
  if (dailySkips.length > 0 || periodBeforeEffective !== false) {
    process.stdout.write(`G-63 NOT PASS: dailyWageSkipCount=${dailySkips.length}, periodBeforeEffective=${String(periodBeforeEffective)}.\n`)
  }
  process.stdout.write(`PASS G-63 A-9 contract preview setup ${JSON.stringify({ database: config.expectedDb, periods: asJson(periodRows), payrollRunStatus: payrollRun.status, reportId: report.reportId, dailyWageSkipCount: dailySkips.length, periodBeforeEffective, dailyWageDeltaRows: dailyDeltas.length, contractRate: fixture.contractRate })}\n`)

  const activationPreview = await a9.previewActivation(manager, { ruleSet: draft.name, ruleSetId: draft.id, effectiveFrom: '2026-05-01', reason: 'GF lane B: activate A-10 Friday array for isolated G-40 readback.' }, { config, evidence: 'shot', evidenceKey: 'g40-a9-contract-preview-activation' })
  save('g40-contract-preview-activation-preview', { draft, activationPreview })
  if (activationPreview.allowed && !activationPreview.confirmDisabled && dailySkips.length === 0 && periodBeforeEffective === false) {
    const activated = await a9.activateRuleSet(manager, { ruleSet: draft.name, ruleSetId: draft.id, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40: validate the saved [5] array through Cementra May classification.' }, { config, evidence: 'full', evidenceKey: 'g40-a9-contract-preview-activate' })
    const classificationRun = await classification.runClassificationScope(payroll, { departmentName: fixture.department, departmentId: fixture.departmentId, period: '2026-05' }, { config, evidence: 'none' })
    const may = await t4.readEmployeeMonth(payroll, { alias: '90000', month: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'g40-t4-m01-friday-after-array' })
    const classificationReadback = read(`SELECT json_build_object('ruleSet',json_build_object('id',rs.id,'status',rs.status,'effectiveFrom',rs.effective_from::text),'rule',r.parameters,'friday',json_build_object('date',ar.entry_date::text,'basic',dc.basic_seconds,'rest',dc.rest_day_seconds,'holiday',dc.holiday_seconds,'actual',dc.actual_seconds),'person',p.master_job_number)::text FROM rule_set rs JOIN rule r ON r.rule_set_id=rs.id AND r.kind='classification_source' AND r.archived_at IS NULL JOIN attendance_record ar ON ar.entry_date=DATE '2026-05-08' AND ar.employment_contract_id=${q(fixture.contractId)} JOIN day_classification dc ON dc.attendance_record_id=ar.id JOIN person p ON p.id=ar.person_id WHERE rs.id=${q(draft.id)} AND r.targeting::text ILIKE ${q(`%${fixture.siteId}%`)} ORDER BY r.priority,r.id LIMIT 1`, 'friday-classification-after-activation')
    save('g40-contract-preview-downstream', { activated: activated.json, classificationRun, t4May: may, classificationReadback: asJson(classificationReadback) })
    process.stdout.write(`G-40 downstream ${JSON.stringify({ activationStatus: activated.status, classificationRun, t4VisibleTotals: may.visibleTotals, friday: asJson(classificationReadback) })}\n`)
  } else {
    process.stdout.write(`G-40 downstream held: preview result not safe for activation ${JSON.stringify(activationPreview)}\n`)
  }
} finally {
  await closeContext(managerContext)
  await closeContext(payrollContext)
  await closeContext(supervisorContext)
  await browser.close()
}
