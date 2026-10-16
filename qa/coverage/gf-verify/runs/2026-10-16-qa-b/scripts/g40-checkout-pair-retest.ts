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
  throw new Error('G-40 checkout pairing requires the guarded rules clone on ports 3742/4942.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g40-pair-${name}`, config }).result.trim()
const asJson = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type Rule = { id: string; kind: string; priority: number; parameters: Record<string, unknown>; targeting: unknown; template: string; templateVersion: number }
const pair = asJson<{ sourceId: string; sourceName: string; sourceStatus: string; draftId: string; draftName: string; draftStatus: string; siteId: string; departmentId: string; department: string; classificationRule: Rule; billingRule: Rule }>(read(`SELECT json_build_object('sourceId',src.id,'sourceName',src.name,'sourceStatus',src.status,'draftId',draft.id,'draftName',draft.name,'draftStatus',draft.status,'siteId',s.id,'departmentId',d.id,'department',d.name_ar,'classificationRule',json_build_object('id',cr.id,'kind',cr.kind,'priority',cr.priority,'parameters',cr.parameters,'targeting',cr.targeting,'template',ct.code,'templateVersion',ct.template_version),'billingRule',json_build_object('id',br.id,'kind',br.kind,'priority',br.priority,'parameters',br.parameters,'targeting',br.targeting,'template',bt.code,'templateVersion',bt.template_version))::text FROM rule_set src JOIN rule_set draft ON draft.kind='system' AND draft.status='draft' AND draft.forked_from_id=src.id JOIN site s ON s.name_ar='سمنترا — الراجحي' JOIN client c ON c.id=s.client_id AND c.name_ar ILIKE '%cementra%' JOIN department d ON d.site_id=s.id AND d.closed_on IS NULL JOIN rule cr ON cr.rule_set_id=draft.id AND cr.kind='classification_source' AND cr.archived_at IS NULL AND cr.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id))) JOIN rule_template ct ON ct.id=cr.template_id JOIN rule br ON br.rule_set_id=draft.id AND br.kind='billing_ot' AND br.archived_at IS NULL AND br.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id))) JOIN rule_template bt ON bt.id=br.template_id WHERE src.kind='system' AND src.status='active' AND cr.parameters->>'source'='checkout_threshold' ORDER BY draft.created_at DESC LIMIT 1`, 'draft-and-site-rule-pair'))
if (!pair?.draftId || pair.draftStatus !== 'draft' || pair.classificationRule.parameters.source !== 'checkout_threshold' || pair.billingRule.parameters.source === 'by_checkout_time') {
  throw new Error('Expected checkout-threshold draft and a non-paired billing_ot rule were not found.')
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-PAYROLL' })
const managerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const payroll = await loginAs(payrollContext, 'QA-GFVB-RULES-PAYROLL', config)
  const manager = await loginAs(managerContext, 'U-140', config)
  const saved = await a10.editRule(payroll, {
    ruleId: pair.billingRule.id, kind: pair.billingRule.kind,
    template: `${pair.billingRule.template} · v${pair.billingRule.templateVersion}`,
    ruleSetId: pair.draftId, priority: pair.billingRule.priority, targeting: {}, parameters: { source: 'by_checkout_time' },
  }, { config, evidence: 'full', evidenceKey: 'g40-a10-billing-ot-checkout-pair' })
  if (saved.status < 200 || saved.status >= 300) throw new ProductError('API_NON_2XX', `A-10 billing_ot save returned HTTP ${saved.status}.`)
  const billingAfter = asJson<Rule>(read(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',t.code,'templateVersion',t.template_version)::text FROM rule r JOIN rule_template t ON t.id=r.template_id WHERE r.id=${q(pair.billingRule.id)} AND r.archived_at IS NULL`, 'billing-ot-after'))
  if (billingAfter.parameters.source !== 'by_checkout_time') throw new Error(`billing_ot did not read back by_checkout_time: ${JSON.stringify(billingAfter.parameters)}`)
  const completeness = await a9.runCompleteness(manager, { ruleSetId: pair.draftId }, { config, evidence: 'shot', evidenceKey: 'g40-a12-checkout-pair-completeness' })
  const completenessJson = completeness.json as { errorCount?: number; warningCount?: number; rows?: unknown[] }
  save('g40-checkout-pair-completeness', { draftId: pair.draftId, classificationRule: pair.classificationRule, billingRuleBefore: pair.billingRule, billingRuleAfter: billingAfter, httpStatus: completeness.status, completeness: completeness.json })
  if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completeness.status}.`)
  if (completenessJson.errorCount !== 0) {
    process.stdout.write(`G-40 checkout pair remains incomplete: ${JSON.stringify({ errorCount: completenessJson.errorCount, sample: completenessJson.rows?.slice(0, 3) })}\n`)
  } else {
    const dryRun = await a9.dryRun(manager, { ruleSet: pair.draftName, ruleSetId: pair.draftId, period: '2026-05', effectiveFrom: '2026-05-01' }, { config, evidence: 'full', evidenceKey: 'g40-a9-checkout-pair-may-dry-run' })
    let reportRaw = ''
    for (let attempt = 0; attempt < 90; attempt += 1) {
      reportRaw = read(`SELECT json_build_object('status',j.status,'reportId',j.report_id,'reportStatus',dr.status,'summary',dr.summary,'kindOutcomes',dr.kind_outcomes,'truncated',dr.truncated)::text FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${q(pair.draftId)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `dry-run-${attempt + 1}`)
      if (reportRaw && ['complete','failed'].includes((asJson<{ status: string }>(reportRaw)).status)) break
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const report = asJson<{ status: string; reportId: string; reportStatus: string; summary: Record<string, unknown>; truncated: boolean }>(reportRaw)
    const dailySkips = (report.summary?.skipped_subjects as Array<{ reason?: string }> | undefined ?? []).filter((item) => item.reason?.includes('pay_model.daily_wage'))
    const preview = await a9.previewActivation(manager, { ruleSet: pair.draftName, ruleSetId: pair.draftId, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40: checkout rule and billing companion are paired.' }, { config, evidence: 'shot', evidenceKey: 'g40-a9-checkout-pair-activation-preview' })
    save('g40-checkout-pair-dry-run', { draftId: pair.draftId, completeness: completeness.json, dryRunHttpStatus: dryRun.status, report, dailyWageSkipCount: dailySkips.length, activationPreview: preview })
    if (preview.allowed && !preview.confirmDisabled && report.status === 'complete' && report.reportStatus === 'complete' && !report.truncated && dailySkips.length === 0 && report.summary?.period_before_effective === false) {
      const activation = await a9.activateRuleSet(manager, { ruleSet: pair.draftName, ruleSetId: pair.draftId, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40: verify the [5] checkout classification effect.' }, { config, evidence: 'full', evidenceKey: 'g40-a9-checkout-pair-activation' })
      const classificationRun = await classification.runClassificationScope(payroll, { departmentName: pair.department, departmentId: pair.departmentId, period: '2026-05' }, { config, evidence: 'none' })
      const t4May = await t4.readEmployeeMonth(payroll, { alias: '90000', month: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'g40-t4-m01-checkout-pair-friday' })
      const downstream = asJson<Record<string, unknown>>(read(`SELECT json_build_object('ruleSet',json_build_object('id',rs.id,'status',rs.status,'effectiveFrom',rs.effective_from::text),'classificationRule',cr.parameters,'billingOtRule',br.parameters,'friday',json_build_object('date',ar.entry_date::text,'actual',ar.payable_seconds,'basic',dc.basic_seconds,'overtime',dc.overtime_seconds,'rest',dc.rest_day_seconds,'holiday',dc.holiday_seconds,'classificationSource',dc.classification_source),'billingClassification',(SELECT coalesce(json_agg(json_build_object('source',bc.source_code,'regular',bc.regular_seconds,'overtime',bc.overtime_seconds,'overtimeHoliday',bc.overtime_holiday_seconds) ORDER BY bc.source_code),'[]'::json) FROM billing_classification bc WHERE bc.attendance_record_id=ar.id AND bc.superseded_at IS NULL))::text FROM rule_set rs JOIN rule cr ON cr.rule_set_id=rs.id AND cr.kind='classification_source' AND cr.archived_at IS NULL JOIN rule br ON br.rule_set_id=rs.id AND br.kind='billing_ot' AND br.archived_at IS NULL JOIN attendance_record ar ON ar.entry_date=DATE '2026-05-08' AND ar.employment_contract_id=(SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='90000' AND ec.site_id=${q(pair.siteId)} AND ec.effective_from<=DATE '2026-05-08' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-08') ORDER BY ec.effective_from DESC LIMIT 1) JOIN day_classification dc ON dc.attendance_record_id=ar.id WHERE rs.id=${q(pair.draftId)} AND cr.targeting::text ILIKE ${q(`%${pair.siteId}%`)} AND br.targeting::text ILIKE ${q(`%${pair.siteId}%`)} ORDER BY cr.priority,br.priority LIMIT 1`, 'friday-downstream'))
      save('g40-checkout-pair-downstream', { activationStatus: activation.status, activation: activation.json, classificationRun, t4May, downstream })
      process.stdout.write(`G-40 checkout pair result ${JSON.stringify({ activationStatus: activation.status, classificationRun, t4MayTotals: t4May.visibleTotals, downstream })}\n`)
    } else {
      process.stdout.write(`G-40 checkout pair not activated: ${JSON.stringify({ reportStatus: report.reportStatus, dailyWageSkipCount: dailySkips.length, periodBeforeEffective: report.summary?.period_before_effective, activationPreview: preview })}\n`)
    }
  }
} finally {
  await closeContext(managerContext)
  await closeContext(payrollContext)
  await browser.close()
}
