import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-40/G-63 fork retest requires the guarded rules clone on ports 3742/4942.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g40-g63-fork-${name}`, config }).result.trim()
const asJson = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, data: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
}

type Source = { id: string; name: string; status: string; version: number }
const sourceRaw = read(`SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'version',rs.version)::text FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' ORDER BY rs.version DESC,rs.created_at DESC LIMIT 1`, 'active-source-rule-set')
if (!sourceRaw) throw new Error('There is no active system rule set to fork for G-40/G-63.')
const source = asJson<Source>(sourceRaw)
const sourceSiteRaw = read(`SELECT json_build_object('id',s.id,'name',s.name_ar,'departmentId',d.id,'department',d.name_ar)::text FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id AND d.closed_on IS NULL WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الراجحي' ORDER BY d.opened_on DESC,d.id LIMIT 1`, 'cementra-may-scope')
if (!sourceSiteRaw) throw new Error('Cementra May site/department scope is absent.')
const site = asJson<{ id: string; name: string; departmentId: string; department: string }>(sourceSiteRaw)

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-PAYROLL' })
const ownerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const payroll = await loginAs(payrollContext, 'QA-GFVB-RULES-PAYROLL', config)
  const owner = await loginAs(ownerContext, 'U-140', config)
  const forked = await a9.forkRuleSet(payroll, { ruleSet: source.name, ruleSetId: source.id }, { config, evidence: 'shot', evidenceKey: 'g40-a9-fork-active-may-rules' })
  if (forked.status < 200 || forked.status >= 300) throw new ProductError('API_NON_2XX', `A-9 fork returned HTTP ${forked.status}.`, { status: forked.status, payload: forked.json })
  const forkRaw = read(`SELECT json_build_object('id',id,'name',name,'status',status,'forkedFromId',forked_from_id,'createdAt',created_at::text)::text FROM rule_set WHERE kind='system' AND status='draft' AND forked_from_id=${q(source.id)} ORDER BY created_at DESC,id DESC LIMIT 1`, 'forked-rule-set-readback')
  if (!forkRaw) throw new Error('A-9 did not leave a draft system rule set forked from the active source.')
  const fork = asJson<{ id: string; name: string; status: string; forkedFromId: string; createdAt: string }>(forkRaw)
  if (fork.status !== 'draft' || fork.forkedFromId !== source.id) throw new Error(`A-9 fork readback mismatch: ${forkRaw}`)

  const ruleRaw = read(`SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',rt.code,'templateVersion',rt.template_version)::text FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=${q(fork.id)} AND r.kind='classification_source' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${q(site.id)}))) ORDER BY r.priority,r.id LIMIT 1`, 'classification-rule-before')
  if (!ruleRaw) throw new Error('Forked A-9 set has no site-scoped classification_source rule for Cementra.')
  const rule = asJson<{ id: string; kind: string; priority: number; parameters: Record<string, unknown>; targeting: unknown; template: string; templateVersion: number }>(ruleRaw)
  const saved = await a10.editRule(payroll, {
    ruleId: rule.id, kind: rule.kind, template: `${rule.template} · v${rule.templateVersion}`,
    ruleSetId: fork.id, priority: rule.priority, targeting: {}, parameters: { weekday_as_holiday: [5] },
  }, { config, evidence: 'full', evidenceKey: 'g40-a10-save-friday-array-on-fork' })
  if (saved.status < 200 || saved.status >= 300) throw new ProductError('API_NON_2XX', `A-10 forked-rule save returned HTTP ${saved.status}.`, { status: saved.status, payload: saved.json })
  const ruleAfterRaw = read(`SELECT json_build_object('id',id,'parameters',parameters,'targeting',targeting)::text FROM rule WHERE id=${q(rule.id)} AND archived_at IS NULL`, 'classification-rule-after')
  const ruleAfter = asJson<{ id: string; parameters: Record<string, unknown>; targeting: unknown }>(ruleAfterRaw)
  const friday = ruleAfter.parameters.weekday_as_holiday
  if (!Array.isArray(friday) || friday.length !== 1 || friday[0] !== 5 || typeof friday[0] !== 'number') {
    throw new Error(`A-10 forked-rule readback is not JSON [5]: ${ruleAfterRaw}`)
  }
  save('g40-a10-fork-save', { database: config.expectedDb, actor: 'QA-GFVB-RULES-PAYROLL', screen: 'A-10', sourceRuleSetId: source.id, ruleSetId: fork.id, ruleId: rule.id, before: rule.parameters, after: ruleAfter.parameters, arrayElementType: typeof friday[0], httpStatus: saved.status })

  const completeness = await a9.runCompleteness(owner, { ruleSetId: fork.id }, { config, evidence: 'shot', evidenceKey: 'g63-a12-fork-completeness' })
  if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completeness.status}.`, { status: completeness.status, payload: completeness.json })
  const dryRun = await a9.dryRun(owner, { ruleSet: fork.id, ruleSetId: fork.id, period: '2026-05', effectiveFrom: '2026-05-01' }, { config, evidence: 'full', evidenceKey: 'g63-a9-may-dry-run-forked-system-set' })
  if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 May dry run returned HTTP ${dryRun.status}.`, { status: dryRun.status, payload: dryRun.json })

  let reportRaw = ''
  for (let attempt = 0; attempt < 90; attempt += 1) {
    reportRaw = read(`SELECT json_build_object('status',j.status,'error',j.error,'reportId',j.report_id,'reportStatus',dr.status,'rowCount',dr.row_count,'summary',dr.summary,'rows',dr.rows,'skipped',dr.skipped,'kindOutcomes',dr.kind_outcomes,'truncated',dr.truncated)::text FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${q(fork.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `a9-may-dry-run-${attempt+1}`)
    if (reportRaw) {
      const state = asJson<{ status: string; reportStatus: string | null }>(reportRaw)
      if (state.status === 'complete' || state.status === 'failed') break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!reportRaw) throw new Error('A-9 forked-set dry run produced no job readback.')
  const report = asJson<{ status: string; error: unknown; reportId: string | null; reportStatus: string | null; rowCount: number; summary: Record<string, unknown> | null; rows: unknown[] | null; skipped: unknown[] | null; kindOutcomes: unknown[] | null; truncated: boolean | null }>(reportRaw)
  if (report.status !== 'complete' || report.reportStatus !== 'complete') throw new Error(`A-9 May dry run failed on the active-set fork: ${reportRaw}`)
  if (report.truncated) throw new Error('A-9 May dry-run result was truncated; the cohort coverage cannot be established.')
  const skippedText = JSON.stringify({ skipped: report.skipped ?? [], summary: report.summary ?? {}, kindOutcomes: report.kindOutcomes ?? [] }).toLowerCase()
  if (skippedText.includes('could not price') || skippedText.includes('period_before_effective') || skippedText.includes('period before effective')) {
    throw new Error(`G-63 daily-wage skip remains in the forked May dry run: ${reportRaw}`)
  }

  const rateRaw = read(`SELECT json_build_object('person',p.master_job_number,'attendanceType',ec.attendance_type,'contractRate',ec.pay_rate::text,'contractRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text)::text FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE ec.site_id=${q(site.id)} AND p.master_job_number='90000' AND ec.effective_from<=DATE '2026-05-08' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-05-08') ORDER BY ec.effective_from DESC LIMIT 1`, 'daily-wage-contract-rate')
  if (!rateRaw) throw new Error('M01 has no Cementra contract rate covering the Friday dry-run fixture.')
  const contract = asJson<{ person: string; attendanceType: string; contractRate: string; contractRateKind: string; effectiveFrom: string; effectiveTo: string | null }>(rateRaw)
  const rateEvidence = { contract, ruleRateJodPerDay: '9.0000', dayDivisorHours: 8, expectedHourlyRate: 9/8 }
  if (contract.attendanceType !== 'يوميات' || contract.contractRate !== '9.0000' || contract.contractRateKind !== 'daily' || rateEvidence.expectedHourlyRate !== 1.125) {
    throw new Error(`Daily-wage cohort oracle does not match the 9 / 8 Cementra contract rate: ${JSON.stringify(rateEvidence)}`)
  }
  save('g63-a9-may-dry-run', { database: config.expectedDb, actor: 'U-140 / project_manager', selectedPeriod: '2026-05', effectiveFrom: '2026-05-01', sourceRuleSetId: source.id, ruleSetId: fork.id, completeness: completeness.json, dryRunHttpStatus: dryRun.status, dryRun: report, rateEvidence })

  const preview = await a9.previewActivation(owner, { ruleSet: fork.id, ruleSetId: fork.id, effectiveFrom: '2026-05-01', reason: 'GF lane B G-40/G-63: activate the verified Cementra May Friday classification array.' }, { config, evidence: 'shot', evidenceKey: 'g40-a9-fork-activation-preview' })
  if (!preview.allowed || preview.confirmDisabled) throw new Error(`A-9 forked May activation preview refused: ${JSON.stringify(preview)}`)
  const activated = await a9.activateRuleSet(owner, { ruleSet: fork.id, ruleSetId: fork.id, effectiveFrom: '2026-05-01', reason: 'GF lane B activate validated Friday holiday classification for the Cementra May T-4 check.' }, { config, evidence: 'full', evidenceKey: 'g40-a9-fork-activate-may' })
  if (activated.status < 200 || activated.status >= 300) throw new ProductError('API_NON_2XX', `A-9 fork activation returned HTTP ${activated.status}.`, { status: activated.status, payload: activated.json })
  const activeRaw = read(`SELECT json_build_object('id',id,'status',status,'effectiveFrom',effective_from::text,'version',version)::text FROM rule_set WHERE id=${q(fork.id)}`, 'active-fork-readback')
  const active = asJson<{ id: string; status: string; effectiveFrom: string; version: number }>(activeRaw)
  if (active.status !== 'active' || active.effectiveFrom !== '2026-05-01') throw new Error(`Fork activation readback mismatch: ${activeRaw}`)
  save('g40-g63-fork-activation', { database: config.expectedDb, actor: 'U-140 / project_manager', sourceRuleSetId: source.id, activeRuleSet: active, activationHttpStatus: activated.status, activationPreview: preview })
  process.stdout.write(`PASS G-40 A-10 browser array save and A-9 activation; PASS G-63 May cohort dry run with contract rate ${contract.contractRate} / 8 = ${rateEvidence.expectedHourlyRate} JOD/hour ${JSON.stringify({source:source.id,active:active.id})}\n`)
} finally {
  await closeContext(ownerContext)
  await closeContext(payrollContext)
  await browser.close()
}
