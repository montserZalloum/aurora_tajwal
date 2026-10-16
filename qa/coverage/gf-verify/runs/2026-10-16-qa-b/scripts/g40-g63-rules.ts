import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, a11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_rules' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-40/G-63 rules retest requires the guarded rules clone on ports 3742/4942.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g40-g63-${name}`, config }).result.trim()
const json = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const save = (name: string, data: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, `data/${name}.json`), `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
}

type RuleFixture = {
  siteId: string; site: string; departmentId: string; department: string; profileId: string; profile: string
  ruleSetId: string; ruleId: string; priority: number; parameters: Record<string, unknown>
  template: string; templateVersion: number
}

const fixtureRaw = read(`
  SELECT json_build_object('siteId',s.id,'site',s.name_ar,'departmentId',d.id,'department',d.name_ar,
    'profileId',sp.id,'profile',sp.name_ar,'ruleSetId',rs.id,'ruleId',r.id,'priority',r.priority,
    'parameters',r.parameters,'template',rt.code,'templateVersion',rt.template_version)::text
  FROM site s JOIN client c ON c.id=s.client_id
  JOIN department d ON d.site_id=s.id AND d.closed_on IS NULL
  JOIN site_profile sp ON sp.id=s.profile_id
  JOIN rule_set rs ON rs.id=sp.rule_set_id
  JOIN rule r ON r.rule_set_id=rs.id AND r.kind='classification_source' AND r.archived_at IS NULL
  JOIN rule_template rt ON rt.id=r.template_id
  WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الراجحي'
    AND sp.name_ar='Cementra payroll — May 2026'
  ORDER BY d.opened_on DESC,d.id LIMIT 1
`, 'profile-rule-before')
if (!fixtureRaw) throw new Error('Cementra May site profile/classification rule is absent from the guarded fixture.')
const fixture = json<RuleFixture>(fixtureRaw)
const beforeSourceDigest = read(`SELECT md5(coalesce(string_agg(id||'|'||parameters::text,E'\\n' ORDER BY id),'')) FROM rule WHERE rule_set_id=${q(fixture.ruleSetId)} AND kind='classification_source' AND archived_at IS NULL`, 'profile-classification-digest-before')
const before = json<Record<string, unknown>>(read(`SELECT json_build_object('parameters',parameters,'targeting',targeting)::text FROM rule WHERE id=${q(fixture.ruleId)}`, 'classification-source-before'))
if (!Array.isArray((before.parameters as Record<string, unknown>)?.weekday_as_holiday)
  || JSON.stringify((before.parameters as Record<string, unknown>).weekday_as_holiday) !== '[]') {
  throw new Error('G-40 fixture no longer starts with an empty weekday_as_holiday array; refusing to overwrite it.')
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'QA-GFVB-RULES-PAYROLL' })
const ownerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const payroll = await loginAs(payrollContext, 'QA-GFVB-RULES-PAYROLL', config)
  await a10.readRuleEditor(payroll, { ruleSetId: fixture.ruleSetId, ruleId: fixture.ruleId }, {
    config, evidence: 'shot', evidenceKey: 'g40-a10-before',
  })
  const saved = await a10.editRule(payroll, {
    ruleId: fixture.ruleId,
    kind: 'classification_source',
    template: `${fixture.template} · v${fixture.templateVersion}`,
    ruleSetId: fixture.ruleSetId,
    priority: fixture.priority,
    targeting: {},
    parameters: { weekday_as_holiday: [5] },
  }, { config, evidence: 'full', evidenceKey: 'g40-a10-save-friday-array' })
  if (saved.status < 200 || saved.status >= 300) throw new ProductError('API_NON_2XX', `A-10 save returned HTTP ${saved.status}.`, { status: saved.status })

  const sourceAfterRaw = read(`SELECT json_build_object('ruleSetId',rule_set_id,'ruleId',id,'parameters',parameters,'targeting',targeting)::text FROM rule WHERE id=${q(fixture.ruleId)} AND archived_at IS NULL`, 'classification-source-after')
  const sourceAfter = json<{ ruleSetId: string; ruleId: string; parameters: Record<string, unknown>; targeting: unknown }>(sourceAfterRaw)
  const holidayDays = sourceAfter.parameters.weekday_as_holiday
  if (!Array.isArray(holidayDays) || holidayDays.length !== 1 || holidayDays[0] !== 5 || typeof holidayDays[0] !== 'number') {
    throw new Error(`A-10 did not persist Friday as JSON number array [5]: ${sourceAfterRaw}`)
  }
  const afterSourceDigest = read(`SELECT md5(coalesce(string_agg(id||'|'||parameters::text,E'\\n' ORDER BY id),'')) FROM rule WHERE rule_set_id=${q(fixture.ruleSetId)} AND kind='classification_source' AND archived_at IS NULL`, 'profile-classification-digest-after')
  save('g40-a10-weekday-array', { database: config.expectedDb, actor: 'QA-GFVB-RULES-PAYROLL', screen: 'A-10', ruleSetId: fixture.ruleSetId, ruleId: fixture.ruleId, before: before.parameters, after: sourceAfter.parameters, arrayElementType: typeof holidayDays[0], beforeSourceDigest, afterSourceDigest, httpStatus: saved.status })

  const apply = await a11.applyProfileToSite(payroll, {
    profile: fixture.profile, profileId: fixture.profileId, site: fixture.site, siteId: fixture.siteId,
    reason: 'GF lane B G-40: apply the A-10 Friday holiday array for Cementra May classification and T-4 verification.',
  }, { config, evidence: 'shot', evidenceKey: 'g40-a11-apply-profile-to-site' })
  if (apply.status < 200 || apply.status >= 300) throw new ProductError('API_NON_2XX', `A-11 apply returned HTTP ${apply.status}.`, { status: apply.status })

  const siteSetRaw = read(`
    SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effectiveFrom',rs.effective_from::text,
      'version',rs.version,'createdAt',rs.created_at::text,
      'classification',(SELECT r.parameters FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='classification_source' AND r.archived_at IS NULL ORDER BY r.priority,r.id LIMIT 1),
      'dailyWageRules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'targeting',r.targeting,'parameters',r.parameters) ORDER BY r.priority,r.id),'[]'::json) FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.archived_at IS NULL AND r.parameters->>'rate_source'='fixed_site_rate'))::text
    FROM rule_set rs
    WHERE rs.kind='system' AND rs.status IN ('draft','active')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='classification_source'
        AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${q(fixture.siteId)})))
        AND r.parameters->'weekday_as_holiday'='[5]'::jsonb)
    ORDER BY CASE WHEN rs.status='draft' THEN 0 ELSE 1 END,rs.created_at DESC,rs.id DESC LIMIT 1
  `, 'site-rule-set-after-apply')
  if (!siteSetRaw) throw new Error('A-11 did not create a site-targeted rule set carrying weekday_as_holiday [5].')
  const siteSet = json<{ id: string; name: string; status: string; effectiveFrom: string | null; version: number; createdAt: string; classification: Record<string, unknown>; dailyWageRules: Array<{ id: string; targeting: unknown; parameters: Record<string, unknown> }> }>(siteSetRaw)
  const dailyWageRule = siteSet.dailyWageRules.find((rule) => rule.parameters.rate_source === 'fixed_site_rate')
  if (!dailyWageRule || dailyWageRule.parameters.fixed_site_rate !== '9.0000' || Number(dailyWageRule.parameters.day_divisor) !== 8) {
    throw new Error(`Applied Cementra May profile does not preserve the 9/8 daily-wage rate: ${siteSetRaw}`)
  }

  const owner = await loginAs(ownerContext, 'U-140', config)
  const completeness = await a9.runCompleteness(owner, { ruleSetId: siteSet.id }, { config, evidence: 'shot', evidenceKey: 'g63-a12-completeness' })
  if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completeness.status}.`, { status: completeness.status })
  const dryRun = await a9.dryRun(owner, { ruleSet: siteSet.id, ruleSetId: siteSet.id, period: '2026-05', effectiveFrom: '2026-05-01' }, {
    config, evidence: 'full', evidenceKey: 'g63-a9-cementra-may-dry-run',
  })
  if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 May dry run returned HTTP ${dryRun.status}.`, { status: dryRun.status, payload: dryRun.json })
  let dryReadbackRaw = ''
  for (let attempt = 0; attempt < 90; attempt += 1) {
    dryReadbackRaw = read(`
      SELECT json_build_object('status',j.status,'error',j.error,'reportId',j.report_id,
        'reportStatus',dr.status,'rowCount',dr.row_count,'summary',dr.summary,'rows',dr.rows,
        'skipped',dr.skipped,'kindOutcomes',dr.kind_outcomes,'truncated',dr.truncated)::text
      FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
      WHERE j.rule_set_id=${q(siteSet.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1
    `, `a9-dry-run-${attempt + 1}`)
    if (dryReadbackRaw) {
      const state = json<{ status: string; reportStatus: string | null }>(dryReadbackRaw)
      if (state.status === 'complete' || state.status === 'failed') break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!dryReadbackRaw) throw new Error('A-9 produced no May dry-run job readback.')
  const dryReadback = json<{ status: string; error: unknown; reportId: string | null; reportStatus: string | null; rowCount: number; summary: Record<string, unknown>; rows: unknown[]; skipped: unknown[]; kindOutcomes: unknown[]; truncated: boolean }>(dryReadbackRaw)
  if (dryReadback.status !== 'complete' || dryReadback.reportStatus !== 'complete') throw new Error(`A-9 May dry run did not complete: ${dryReadbackRaw}`)
  if (dryReadback.truncated) throw new Error('A-9 May dry run report was truncated; it cannot prove the full 25-kind result.')
  const skipText = JSON.stringify({ skipped: dryReadback.skipped, summary: dryReadback.summary, kindOutcomes: dryReadback.kindOutcomes }).toLowerCase()
  if (skipText.includes('could not price') || skipText.includes('period_before_effective') || skipText.includes('period before effective')) {
    throw new Error(`G-63 skip remains in the May cohort dry run: ${dryReadbackRaw}`)
  }
  const rateEvidence = { contractRateJodPerDay: 9, ruleRateJodPerDay: dailyWageRule.parameters.fixed_site_rate, dayDivisorHours: Number(dailyWageRule.parameters.day_divisor), expectedHourlyRate: 9 / 8 }
  save('g63-a9-may-dry-run', { database: config.expectedDb, actor: 'U-140 / project_manager', selectedPeriod: '2026-05', effectiveFrom: '2026-05-01', ruleSet: siteSet, completeness: completeness.json, dryRunHttpStatus: dryRun.status, dryRun: dryReadback, rateEvidence })

  const preview = await a9.previewActivation(owner, { ruleSet: siteSet.id, ruleSetId: siteSet.id, effectiveFrom: '2026-05-01', reason: 'GF lane B verify Cementra May profile after the G-40 array save and G-63 dry run.' }, {
    config, evidence: 'shot', evidenceKey: 'g40-a9-preview-activation',
  })
  if (!preview.allowed || preview.confirmDisabled) throw new Error(`A-9 activation preview refused the G-40 rule set: ${JSON.stringify(preview)}`)
  const activated = await a9.activateRuleSet(owner, { ruleSet: siteSet.id, ruleSetId: siteSet.id, effectiveFrom: '2026-05-01', reason: 'GF lane B activate the verified Cementra May profile for the T-4 billing-class check.' }, {
    config, evidence: 'full', evidenceKey: 'g40-a9-activate-may-rules',
  })
  if (activated.status < 200 || activated.status >= 300) throw new ProductError('API_NON_2XX', `A-9 activation returned HTTP ${activated.status}.`, { status: activated.status, payload: activated.json })
  const activeRaw = read(`
    SELECT json_build_object('id',rs.id,'status',rs.status,'effectiveFrom',rs.effective_from::text,'version',rs.version,
      'classification',(SELECT r.parameters FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='classification_source' AND r.archived_at IS NULL ORDER BY r.priority,r.id LIMIT 1),
      'dailyWageRule',(SELECT r.parameters FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.archived_at IS NULL AND r.parameters->>'rate_source'='fixed_site_rate' ORDER BY r.priority,r.id LIMIT 1))::text
    FROM rule_set rs WHERE rs.id=${q(siteSet.id)}
  `, 'active-rule-set-after-activation')
  const active = json<{ id: string; status: string; effectiveFrom: string; version: number; classification: Record<string, unknown>; dailyWageRule: Record<string, unknown> }>(activeRaw)
  if (active.status !== 'active' || active.effectiveFrom !== '2026-05-01' || JSON.stringify(active.classification.weekday_as_holiday) !== '[5]') {
    throw new Error(`A-9 activation did not make the May Friday rule active: ${activeRaw}`)
  }
  save('g40-g63-rule-activation', { database: config.expectedDb, actor: 'U-140 / project_manager', ruleSetId: active.id, activationStatus: activated.status, activation: activated.json, activeReadback: active, activationPreview: preview, downstream: 'Ready for a Friday attendance classification and T-4 check.' })
  process.stdout.write(`PASS G-40 A-10 weekday_as_holiday=[5]; PASS G-63 A-9 May daily wage cohort; PASS site rule activated ${JSON.stringify({ ruleSetId: active.id, dailyRate: dailyWageRule.parameters.fixed_site_rate, dayDivisor: dailyWageRule.parameters.day_divisor })}\n`)
} finally {
  await closeContext(ownerContext)
  await closeContext(payrollContext)
  await browser.close()
}
