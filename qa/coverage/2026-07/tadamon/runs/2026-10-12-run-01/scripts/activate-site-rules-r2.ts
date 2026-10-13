import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon rule activation requires the guarded r2 working database and dedicated ports.')
}
const siteName = 'تضامن'
const effectiveFrom = '2026-07-01'
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-r2-activate-${name}`, config }).result.trim()

const site = JSON.parse(query(`
  SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
  FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.name_ar='${exact(siteName)}'
`, 'assigned-profile')) as { id: string; name_ar: string; profile_id: string; profile_name: string; profile_rule_set_id: string }
const draft = JSON.parse(query(`
  SELECT json_build_object('id',rs.id,'status',rs.status,'version',rs.version,'forked_from_id',rs.forked_from_id)::text
  FROM rule_set rs WHERE rs.kind='system' AND rs.status='draft' AND EXISTS (
    SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model'
      AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}')))
  ) ORDER BY rs.created_at DESC LIMIT 1
`, 'successor-draft')) as { id: string; status: string; version: number; forked_from_id: string | null }
if (!site?.id || !draft?.id || draft.status !== 'draft') throw new HarnessError('DATABASE_GUARD', `The Tadamon site or applied successor draft is missing: ${JSON.stringify({ site, draft })}`)

const profileRules = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('kind',r.kind,'priority',r.priority,'parameters',r.parameters,'template_code',rt.code) ORDER BY r.kind),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id='${exact(site.profile_rule_set_id)}' AND r.archived_at IS NULL
`, 'profile-rule-check')) as Array<{ kind: string; priority: number; parameters: Record<string, unknown>; template_code: string }>
const siteRules = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
    'targeting',r.targeting,'parameters',r.parameters,'template_code',rt.code) ORDER BY r.kind,r.priority),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id='${exact(draft.id)}' AND r.archived_at IS NULL
    AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}')))
`, 'site-rule-check')) as Array<{ id: string; kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; template_code: string }>
for (const expected of profileRules) {
  const copies = siteRules.filter(rule => rule.kind === expected.kind && rule.priority === expected.priority
    && rule.template_code === expected.template_code && JSON.stringify(rule.parameters) === JSON.stringify(expected.parameters))
  const samePriority = siteRules.filter(rule => rule.kind === expected.kind && rule.priority === expected.priority)
  if (copies.length !== 1 || samePriority.length !== 1) {
    throw new HarnessError('DATABASE_GUARD', `Expected one correct site rule ${expected.kind}/${expected.priority}; got ${copies.length} correct among ${samePriority.length} same-priority rows.`)
  }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let evidence: Record<string, unknown> = { database: config.expectedDb, site, profileRuleSetId: site.profile_rule_set_id, successor: draft, profileRules, siteRules }
try {
  const page = await loginAs(context, 'U-140', config)
  const completeness = await a9.runCompleteness(page, { ruleSetId: draft.id }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a12-rule-completeness-final' })
  if (completeness.status < 200 || completeness.status >= 300) throw new HarnessError('API_NON_2XX', `A-12 completeness returned ${completeness.status}.`)
  const completenessReadback = JSON.parse(query(`
    SELECT json_build_object('rule_set_id',rule_set_id,'cohort_count',cohort_count,'error_count',error_count,'warning_count',warning_count,
      'ran_at',ran_at,'version_hash',version_hash)::text FROM completeness_report WHERE rule_set_id='${exact(draft.id)}' ORDER BY ran_at DESC LIMIT 1
  `, 'completeness-report-readback')) as { rule_set_id: string; cohort_count: number; error_count: number; warning_count: number; ran_at: string; version_hash: string }
  if (completenessReadback.rule_set_id !== draft.id || completenessReadback.cohort_count !== 36 || completenessReadback.error_count !== 0 || completenessReadback.warning_count !== 0) {
    throw new HarnessError('CONFIGURATION', `Tadamon completeness report is not clean: ${JSON.stringify(completenessReadback)}`)
  }

  const dryRun = await a9.dryRun(page, { ruleSet: draft.id, ruleSetId: draft.id, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-dry-run-final' })
  if (dryRun.status < 200 || dryRun.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 July dry run returned ${dryRun.status}.`)
  let dryRunReadback: { status?: string; error?: unknown; report_id?: string; report_status?: string; row_count?: number; summary?: Record<string, unknown> } | null = null
  for (let attempt = 0; attempt < 90; attempt++) {
    const raw = query(`
      SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
      FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
      WHERE j.rule_set_id='${exact(draft.id)}' AND j.period='2026-07' ORDER BY j.created_at DESC LIMIT 1
    `, `dry-run-job-poll-${attempt + 1}`)
    if (raw) {
      dryRunReadback = JSON.parse(raw) as typeof dryRunReadback
      if (dryRunReadback?.status === 'complete' || dryRunReadback?.status === 'failed') break
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') {
    throw new HarnessError('CONFIGURATION', `A-9 July dry run did not complete cleanly: ${JSON.stringify(dryRunReadback)}`)
  }

  const preview = await a9.previewActivation(page, {
    ruleSet: draft.id,
    ruleSetId: draft.id,
    effectiveFrom,
    reason: 'Activate the corrected Tadamon site-only July 2026 payroll rules before import.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-activation-preview-final' })
  if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `A-9 activation preview is blocked: ${JSON.stringify(preview)}`)
  const activation = await a9.activateRuleSet(page, {
    ruleSet: draft.id,
    ruleSetId: draft.id,
    effectiveFrom,
    reason: 'Tadamon July 2026 CONVENTION: activate the site-scoped all-or-prorate pattern threshold, no rest proration, no holiday allowance, and roster-based classification before import.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-activate-rules-final' })
  if (activation.status < 200 || activation.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 rule activation returned ${activation.status}.`)
  evidence = { ...evidence, completeness: { response: completeness, readback: completenessReadback }, dryRun: { response: dryRun, readback: dryRunReadback }, activationPreview: preview, activation, ruleOwner: 'U-140/project_manager' }
} finally {
  await closeContext(context)
  await browser.close()
}

const finalReadback = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),'ruleSet',json_build_object('id',rs.id,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version),
    'site',json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar),
    'siteRules',(SELECT coalesce(json_agg(json_build_object('kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,'targeting',r.targeting,
      'parameters',r.parameters,'template_code',rt.code) ORDER BY r.kind,r.priority),'[]'::json)
      FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id)))),
    'taxBracketCount',(SELECT count(*) FROM income_tax_bracket))::text
  FROM rule_set rs CROSS JOIN site s JOIN site_profile sp ON sp.id=s.profile_id
  WHERE rs.id='${exact(draft.id)}' AND s.name_ar='${exact(siteName)}'
`, 'final-activation-readback')) as { database: string; ruleSet: { id: string; status: string; effective_from: string }; site: { id: string; name_ar: string; profile_id: string; profile_name: string }; siteRules: Array<{ kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; template_code: string }>; taxBracketCount: number }
if (finalReadback.database !== config.expectedDb || finalReadback.ruleSet.status !== 'active' || finalReadback.ruleSet.effective_from !== effectiveFrom || finalReadback.taxBracketCount !== 6) {
  throw new HarnessError('DATABASE_GUARD', `Tadamon site rule/tax readback failed: ${JSON.stringify(finalReadback)}`)
}
const one = (kind: string) => {
  const rows = finalReadback.siteRules.filter(rule => rule.kind === kind)
  if (rows.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected one active site override for ${kind}; found ${rows.length}.`)
  return rows[0]!
}
const payModel = one('pay_model')
const rest = one('rest_proration')
const holiday = one('holiday_allowance')
const classification = one('classification_source')
const overtime = one('ot_rule')
if (payModel.template_code !== 'all_or_prorate' || payModel.parameters.threshold_source !== 'pattern'
  || rest.parameters.enabled !== false || rest.parameters.weighting !== 'none' || Number(rest.parameters.nominal_day_hours) !== 10
  || holiday.parameters.enabled !== false || holiday.parameters.source !== 'none'
  || classification.parameters.source !== 'roster_comparison' || JSON.stringify(classification.parameters.weekday_as_holiday) !== '[]'
  || overtime.parameters.multiplier !== '1.2500') {
  throw new HarnessError('DATABASE_GUARD', `Tadamon activated site overrides differ from convention: ${JSON.stringify(finalReadback.siteRules)}`)
}

evidence.finalReadback = finalReadback
evidence.rulesBeforeAfter = [
  { kind: 'pay_model', scope: 'Tadamon site', before: 'all_or_prorate with pattern threshold already present; A-10 re-saved with PD-432 notes', after: payModel.parameters },
  { kind: 'rest_proration', scope: 'Tadamon site', before: { enabled: true, weighting: 'none', nominal_day_hours: 8 }, after: rest.parameters },
  { kind: 'holiday_allowance', scope: 'Tadamon site', before: { enabled: true, source: 'roster_hours_of_day' }, after: holiday.parameters },
  { kind: 'classification_source', scope: 'Tadamon site', before: 'roster_comparison, no July holiday weekdays, standard_day_hours=10', after: classification.parameters },
  { kind: 'ot_rule', scope: 'Tadamon site', before: '1.25 multiplier', after: overtime.parameters },
]
evidence.convention = 'The assigned Tadamon site profile was edited with A-10, applied to the Tadamon site with A-11, and duplicate inherited site-targeted rows were archived in the successor through A-10. A-12 completeness, A-9 dry run, activation preview, and activation completed before import. Broad legal-entity/system rules were not changed.'
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-site-rules.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS Tadamon r2 rule activation ${JSON.stringify({ database: finalReadback.database, ruleSetId: draft.id, siteRuleCount: finalReadback.siteRules.length, taxBracketCount: finalReadback.taxBracketCount })}\n`)
