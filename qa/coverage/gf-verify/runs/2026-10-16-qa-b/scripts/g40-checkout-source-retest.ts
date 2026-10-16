import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, classification, t4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-40 checkout-source retest requires the guarded rules clone on ports 3742/4942.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g40-checkout-${name}`, config }).result.trim()
const asJson = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type SetRow = { id: string; name: string; status: string }
type RuleRow = { id: string; kind: string; priority: number; parameters: Record<string, unknown>; targeting: unknown; template: string; templateVersion: number }
type ScopeRow = { id: string; name: string; departmentId: string; department: string }
const source = asJson<SetRow>(read(`SELECT json_build_object('id',id,'name',name,'status',status)::text FROM rule_set WHERE kind='system' AND status='active' ORDER BY version DESC,created_at DESC LIMIT 1`, 'active-source'))
const scope = asJson<ScopeRow>(read(`SELECT json_build_object('id',s.id,'name',s.name_ar,'departmentId',d.id,'department',d.name_ar)::text FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id AND d.closed_on IS NULL WHERE c.name_ar ILIKE '%cementra%' AND s.name_ar='سمنترا — الراجحي' ORDER BY d.opened_on DESC,d.id LIMIT 1`, 'scope'))
const rule = asJson<RuleRow>(read(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.rule_set_id=${q(source.id)} AND r.kind='classification_source' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${q(scope.id)}))) ORDER BY r.priority,r.id LIMIT 1`, 'active-classification-rule'))
if (!source?.id || !scope?.id || !rule?.id) throw new Error('The active classification rule and Cementra May scope are required.')

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-PAYROLL' })
const managerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const payroll = await loginAs(payrollContext, 'QA-GFVB-RULES-PAYROLL', config)
  const manager = await loginAs(managerContext, 'U-140', config)
  const forked = await a9.forkRuleSet(payroll, { ruleSet: source.name, ruleSetId: source.id }, { config, evidence: 'shot', evidenceKey: 'g40-a9-checkout-source-fork' })
  if (forked.status < 200 || forked.status >= 300) throw new ProductError('API_NON_2XX', `A-9 fork returned HTTP ${forked.status}.`)
  const draft = asJson<{ id: string; name: string; status: string }>(read(`SELECT json_build_object('id',id,'name',name,'status',status)::text FROM rule_set WHERE kind='system' AND status='draft' AND forked_from_id=${q(source.id)} ORDER BY created_at DESC,id DESC LIMIT 1`, 'fork-readback'))
  const draftRule = asJson<RuleRow>(read(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.rule_set_id=${q(draft.id)} AND r.kind='classification_source' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${q(scope.id)}))) ORDER BY r.priority,r.id LIMIT 1`, 'draft-classification-before'))
  const parameters = { source: 'checkout_threshold', regular_hours: '8.0000', weekday_as_holiday: [5] }
  const saveRule = await a10.editRule(payroll, {
    ruleId: draftRule.id, kind: draftRule.kind, template: `${draftRule.template} · v${draftRule.templateVersion}`,
    ruleSetId: draft.id, priority: draftRule.priority, targeting: {}, parameters,
  }, { config, evidence: 'full', evidenceKey: 'g40-a10-save-checkout-source-friday-array' })
  if (saveRule.status < 200 || saveRule.status >= 300) throw new ProductError('API_NON_2XX', `A-10 save returned HTTP ${saveRule.status}.`)
  const ruleAfter = asJson<RuleRow>(read(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.id=${q(draftRule.id)} AND r.archived_at IS NULL`, 'classification-rule-after'))
  const values = ruleAfter.parameters.weekday_as_holiday
  if (!Array.isArray(values) || values.length !== 1 || values[0] !== 5 || ruleAfter.parameters.source !== 'checkout_threshold' || ruleAfter.parameters.regular_hours !== '8.0000') {
    throw new Error(`A-10 readback was not the expected checkout_threshold + [5] configuration: ${JSON.stringify(ruleAfter.parameters)}`)
  }
  save('g40-a10-checkout-source-array', { database: config.expectedDb, actor: 'QA-GFVB-RULES-PAYROLL', sourceRuleSet: source, draftRuleSet: draft, ruleBefore: draftRule, ruleAfter, arrayElementType: typeof values[0], httpStatus: saveRule.status })

  const completeness = await a9.runCompleteness(manager, { ruleSetId: draft.id }, { config, evidence: 'shot', evidenceKey: 'g40-a12-checkout-source-completeness' })
  const dryRun = await a9.dryRun(manager, { ruleSet: draft.name, ruleSetId: draft.id, period: '2026-05', effectiveFrom: '2026-05-01' }, { config, evidence: 'full', evidenceKey: 'g40-a9-checkout-source-may-dry-run' })
  if (completeness.status < 200 || completeness.status >= 300 || dryRun.status < 200 || dryRun.status >= 300) {
    throw new ProductError('API_NON_2XX', `A-12/A-9 returned ${completeness.status}/${dryRun.status}.`)
  }
  let reportRaw = ''
  for (let attempt = 0; attempt < 90; attempt += 1) {
    reportRaw = read(`SELECT json_build_object('status',j.status,'error',j.error,'reportId',j.report_id,'reportStatus',dr.status,'summary',dr.summary,'kindOutcomes',dr.kind_outcomes,'truncated',dr.truncated)::text FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${q(draft.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `dry-run-${attempt + 1}`)
    if (reportRaw && ['complete','failed'].includes((asJson<{ status: string }>(reportRaw)).status)) break
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  const report = asJson<{ status: string; reportId: string; reportStatus: string; summary: Record<string, unknown>; kindOutcomes: unknown[]; truncated: boolean }>(reportRaw)
  const dailySkips = (report.summary?.skipped_subjects as Array<{ reason?: string }> | undefined ?? []).filter((item) => item.reason?.includes('pay_model.daily_wage'))
  const day = asJson<Record<string, unknown>>(read(`SELECT json_build_object('date',ar.entry_date::text,'recordId',ar.id,'contractId',ar.employment_contract_id,'actual',ar.payable_seconds,'basic',dc.basic_seconds,'overtime',dc.overtime_seconds,'rest',dc.rest_day_seconds,'holiday',dc.holiday_seconds,'rosterKind',dc.roster_day_kind,'classificationSource',dc.classification_source)::text FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id=ar.id WHERE ar.employment_contract_id=(SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='90000' AND ec.site_id=${q(scope.id)} AND ec.effective_from<=DATE '2026-05-08' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-08') ORDER BY ec.effective_from DESC LIMIT 1) AND ar.entry_date=DATE '2026-05-08'`, 'friday-before-activation'))
  save('g40-checkout-source-dry-run', { database: config.expectedDb, draft, rule: ruleAfter, completeness: completeness.json, dryRunHttpStatus: dryRun.status, report, dailyWageSkipCount: dailySkips.length, fridayBeforeActivation: day })

  const preview = await a9.previewActivation(manager, { ruleSet: draft.name, ruleSetId: draft.id, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40: test the saved Friday array using checkout_threshold.' }, { config, evidence: 'shot', evidenceKey: 'g40-a9-checkout-source-preview-activation' })
  save('g40-checkout-source-activation-preview', { draft, preview })
  if (preview.allowed && !preview.confirmDisabled && report.status === 'complete' && report.reportStatus === 'complete' && dailySkips.length === 0 && report.summary?.period_before_effective === false) {
    const activation = await a9.activateRuleSet(manager, { ruleSet: draft.name, ruleSetId: draft.id, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40: verify Friday holiday classification after A-10 array save.' }, { config, evidence: 'full', evidenceKey: 'g40-a9-checkout-source-activate' })
    const classificationRun = await classification.runClassificationScope(payroll, { departmentName: scope.department, departmentId: scope.departmentId, period: '2026-05' }, { config, evidence: 'none' })
    const t4May = await t4.readEmployeeMonth(payroll, { alias: '90000', month: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'g40-t4-m01-checkout-source-friday' })
    const downstream = asJson<Record<string, unknown>>(read(`SELECT json_build_object('ruleSet',json_build_object('id',rs.id,'status',rs.status,'effectiveFrom',rs.effective_from::text),'rule',r.parameters,'friday',json_build_object('date',ar.entry_date::text,'actual',ar.payable_seconds,'basic',dc.basic_seconds,'overtime',dc.overtime_seconds,'rest',dc.rest_day_seconds,'holiday',dc.holiday_seconds),'billingClassification',(SELECT coalesce(json_agg(json_build_object('source',bc.source_code,'regular',bc.regular_seconds,'overtime',bc.overtime_seconds,'overtimeHoliday',bc.overtime_holiday_seconds) ORDER BY bc.source_code),'[]'::json) FROM billing_classification bc WHERE bc.attendance_record_id=ar.id AND bc.superseded_at IS NULL))::text FROM rule_set rs JOIN rule r ON r.rule_set_id=rs.id AND r.kind='classification_source' AND r.archived_at IS NULL JOIN attendance_record ar ON ar.entry_date=DATE '2026-05-08' AND ar.employment_contract_id=(SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='90000' AND ec.site_id=${q(scope.id)} AND ec.effective_from<=DATE '2026-05-08' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-08') ORDER BY ec.effective_from DESC LIMIT 1) JOIN day_classification dc ON dc.attendance_record_id=ar.id WHERE rs.id=${q(draft.id)} AND r.targeting::text ILIKE ${q(`%${scope.id}%`)} ORDER BY r.priority,r.id LIMIT 1`, 'friday-after-activation'))
    save('g40-checkout-source-downstream', { activationHttpStatus: activation.status, activation: activation.json, classificationRun, t4May, downstream })
    process.stdout.write(`G-40 downstream ${JSON.stringify({ activationStatus: activation.status, classificationRun, t4MayTotals: t4May.visibleTotals, downstream })}\n`)
  } else {
    process.stdout.write(`G-40 activation was not run because the preview or G-63 contract price gate did not pass: ${JSON.stringify({ preview, reportStatus: report.reportStatus, dailyWageSkipCount: dailySkips.length, periodBeforeEffective: report.summary?.period_before_effective })}\n`)
  }
} finally {
  await closeContext(managerContext)
  await closeContext(payrollContext)
  await browser.close()
}
