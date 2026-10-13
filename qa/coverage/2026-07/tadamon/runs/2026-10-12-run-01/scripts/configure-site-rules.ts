import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon profile setup requires the guarded working database and dedicated ports.')
}
const sourceProfile = 'الفوسفات — شفتات'
const profileName = 'تضامن — رواتب تموز 2026'
const siteName = 'تضامن'
const startDate = '2026-07-01'
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-site-rules-${name}`, config }).result.trim()
const exact = (value: string) => value.replaceAll("'", "''")
type ProfileRow = { id: string; name_ar: string; rule_set_id: string }
type RuleRow = { id: string; kind: string; priority: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; notes: string | null; template_code: string; template_version: number }
const profileReadback = (): ProfileRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',sp.id,'name_ar',sp.name_ar,'rule_set_id',sp.rule_set_id)), '[]'::json)::text
  FROM site_profile sp WHERE sp.name_ar='${exact(profileName)}'
`, 'profile-readback')) as ProfileRow[]

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let profile: ProfileRow | undefined
let appliedRuleSetId = ''
let appliedRuleSetStatus: string | null = null
let appliedEffectiveFrom: string | null = null
let runEvidence: Record<string, unknown> = { profileName, sourceProfile }
try {
  const page = await loginAs(context, 'U-104', config)
  let profiles = profileReadback()
  if (profiles.length === 0) {
    const clone = await a11.cloneProfile(page, {
      profile: sourceProfile,
      name: profileName,
      note: 'Tadamon July 2026 payroll-only CONVENTION profile derived from the closest Phosphate shift profile; pay model and classification are set here before import.',
    }, { config, evidence: 'shot', evidenceKey: 'tadamon-a11-clone-phosphate-profile' })
    if (clone.status < 200 || clone.status >= 300) throw new HarnessError('API_NON_2XX', `A-11 did not clone the Phosphate profile (${clone.status}).`)
    profiles = profileReadback()
  }
  if (profiles.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected one Tadamon site profile; found ${profiles.length}.`)
  profile = profiles[0]!
  runEvidence = { ...runEvidence, profile }
  const siteBefore = JSON.parse(query(`
    SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',s.profile_id)::text
    FROM site s WHERE s.name_ar='${exact(siteName)}'
  `, 'site-before')) as { id: string; name_ar: string; profile_id: string | null }
  if (!siteBefore.id) throw new HarnessError('DATABASE_GUARD', `Tadamon site ${siteName} is missing.`)
  if (siteBefore.profile_id && siteBefore.profile_id !== profile.id) {
    throw new HarnessError('DATABASE_GUARD', `Tadamon site already points to a different profile ${siteBefore.profile_id}.`)
  }

  const rules = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,
      'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id
    WHERE r.rule_set_id='${exact(profile.rule_set_id)}' AND r.archived_at IS NULL
      AND r.kind IN ('pay_model','classification_source','ot_rule')
  `, 'source-rules')) as RuleRow[]
  const required = (kind: string): RuleRow => {
    const matches = rules.filter(rule => rule.kind === kind)
    if (matches.length !== 1) throw new HarnessError('DATABASE_GUARD', `Profile needs exactly one ${kind} rule; found ${matches.length}.`)
    return matches[0]!
  }
  const payModel = required('pay_model')
  const classification = required('classification_source')
  const overtime = required('ot_rule')

  const payModelSave = await a10.editRule(page, {
    ruleId: payModel.id,
    kind: 'pay_model',
    template: 'all_or_prorate · v1',
    ruleSetId: profile.rule_set_id,
    priority: payModel.priority,
    targeting: {},
    parameters: { enabled: true, threshold_hours: '0.0000', threshold_source: 'pattern' },
    notes: 'Tadamon July 2026 CONVENTION PD-432: all-or-prorate threshold comes from each assigned pattern (T 260 h, TT 310 h, T18 BB personal 5-on/2-off).',
  }, { config, evidence: 'shot', evidenceKey: 'tadamon-a10-pay-model-all-or-prorate' })
  if (payModelSave.status < 200 || payModelSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save all_or_prorate (${payModelSave.status}).`)

  const classificationParameters = {
    enabled: true,
    source: 'roster_comparison',
    time_parsing: 'hh:mm',
    calendar_base: 'roster_comparison',
    weekday_as_holiday: [],
    date_overrides: [],
    standard_day_hours: '10.0000',
    checkout_bands: [],
    night_bands: [],
    partial_hour_unit: '0.1',
  }
  const classificationSave = await a10.editRule(page, {
    ruleId: classification.id,
    kind: 'classification_source',
    template: 'default · v3',
    ruleSetId: profile.rule_set_id,
    priority: classification.priority,
    targeting: {},
    parameters: classificationParameters,
    notes: 'Tadamon July 2026 CONVENTION: classify by the assigned roster and paired attendance; no public holidays in July, no holiday weekdays, no checkout or night bands.',
  }, { config, evidence: 'shot', evidenceKey: 'tadamon-a10-classification-source' })
  if (classificationSave.status < 200 || classificationSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save roster comparison classification (${classificationSave.status}).`)

  const overtimeParameters = {
    enabled: true,
    variant: 'multiplier',
    multiplier: '1.2500',
    basic_hourly: '1.0000',
    basic_denominator: '1.0000',
    premium_denominator: '1.0000',
    premium_flat_hourly: '1.7500',
    ot_base_includes_allowances: false,
  }
  const overtimeSave = await a10.editRule(page, {
    ruleId: overtime.id,
    kind: 'ot_rule',
    template: 'default · v2',
    ruleSetId: profile.rule_set_id,
    priority: overtime.priority,
    targeting: {},
    parameters: overtimeParameters,
    notes: 'Tadamon July 2026 CONVENTION: retain the seeded multiplier OT rule at 1.25; no roster excess is expected and no manual JOD OT amounts are imported.',
  }, { config, evidence: 'shot', evidenceKey: 'tadamon-a10-overtime-rule' })
  if (overtimeSave.status < 200 || overtimeSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save the Tadamon overtime rule (${overtimeSave.status}).`)

  const profileRuleReadback = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,
      'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id
    WHERE r.rule_set_id='${exact(profile.rule_set_id)}' AND r.archived_at IS NULL
      AND r.kind IN ('pay_model','classification_source','ot_rule')
  `, 'profile-rule-readback')) as RuleRow[]
  const readPayModel = profileRuleReadback.find(rule => rule.kind === 'pay_model')
  const readClassification = profileRuleReadback.find(rule => rule.kind === 'classification_source')
  const readOvertime = profileRuleReadback.find(rule => rule.kind === 'ot_rule')
  if (readPayModel?.template_code !== 'all_or_prorate' || readPayModel.parameters.threshold_source !== 'pattern'
    || readClassification?.parameters.source !== 'roster_comparison'
    || JSON.stringify(readClassification.parameters.weekday_as_holiday) !== '[]'
    || readClassification.parameters.standard_day_hours !== '10.0000'
    || readOvertime?.parameters.multiplier !== '1.2500') {
    throw new HarnessError('DATABASE_GUARD', `Profile rule readback did not match Tadamon conventions: ${JSON.stringify(profileRuleReadback)}`)
  }
  runEvidence = { ...runEvidence, profileRuleReadback, ruleEditResponses: { payModelSave, classificationSave, overtimeSave } }

  const existingRuleSets = new Set(JSON.parse(query(`
    SELECT coalesce(json_agg(id),'[]'::json)::text FROM rule_set WHERE kind='system'
  `, 'system-rule-ids-before-apply')) as string[])
  let apply: { status: number; json: unknown; url: string; method: string } | null = null
  if (!siteBefore.profile_id) {
    apply = await a11.applyProfileToSite(page, {
      profile: profileName,
      site: siteName,
      reason: 'Apply the Tadamon July 2026 site-only payroll profile, including its classification and overtime rules, before punch import.',
    }, { config, evidence: 'shot', evidenceKey: 'tadamon-a11-apply-site-profile' })
    if (apply.status < 200 || apply.status >= 300) throw new HarnessError('API_NON_2XX', `A-11 did not apply the site profile (${apply.status}).`)
    const body = apply.json as { rule_set_id?: string }
    appliedRuleSetId = body.rule_set_id ?? ''
    runEvidence = { ...runEvidence, apply }
  } else {
    const current = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rs.id,'kind',rs.kind,'status',rs.status,
        'effective_from',rs.effective_from::text,'version',rs.version,'forked_from_id',rs.forked_from_id,
        'rules',(SELECT coalesce(json_agg(json_build_object('kind',r.kind,'targeting',r.targeting,'parameters',r.parameters) ORDER BY r.kind),'[]'::json)
          FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) ORDER BY rs.created_at DESC),'[]'::json)::text
      FROM rule_set rs
      WHERE rs.kind='system' AND rs.status IN ('draft','dry_run_ready','active')
        AND EXISTS (
          SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model'
            AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',
              (SELECT id FROM site WHERE name_ar='${exact(siteName)}'))))
        )
    `, 'system-rule-set-recovery')) as Array<{ id: string; status: string; effective_from: string | null; forked_from_id: string | null }>
    if (current.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected one applied site-specific system rule set; found ${current.length}.`)
    appliedRuleSetId = current[0]!.id
    appliedRuleSetStatus = current[0]!.status
    appliedEffectiveFrom = current[0]!.effective_from
  }
  if (!appliedRuleSetId) {
    const recent = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rs.id,'kind',rs.kind,'status',rs.status,
        'effective_from',rs.effective_from::text,'version',rs.version,'forked_from_id',rs.forked_from_id,
        'rules',(SELECT coalesce(json_agg(json_build_object('kind',r.kind,'targeting',r.targeting,'parameters',r.parameters) ORDER BY r.kind),'[]'::json)
          FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)) ORDER BY rs.created_at DESC),'[]'::json)::text
      FROM rule_set rs WHERE rs.kind='system' AND rs.status IN ('draft','dry_run_ready','active')
    `, 'system-rule-set-after-apply')) as Array<{ id: string; status: string; rules: Array<Record<string, unknown>> }>
    const justCreated = recent.filter(row => !existingRuleSets.has(row.id))
    if (justCreated.length !== 1) throw new HarnessError('DATABASE_GUARD', `A-11 apply produced ${justCreated.length} new system rule sets; refusing to guess.`)
    appliedRuleSetId = justCreated[0]!.id
  }
  if (!appliedRuleSetStatus || !appliedEffectiveFrom) {
    const state = JSON.parse(query(`SELECT json_build_object('status',status,'effective_from',effective_from::text)::text FROM rule_set WHERE id='${exact(appliedRuleSetId)}'`, 'applied-rule-set-state')) as { status: string; effective_from: string | null }
    appliedRuleSetStatus = state.status
    appliedEffectiveFrom = state.effective_from
  }

  if (appliedRuleSetStatus === 'active') {
    if (appliedEffectiveFrom !== startDate) throw new HarnessError('DATABASE_GUARD', `Tadamon rule set is active from ${appliedEffectiveFrom}, expected ${startDate}.`)
    runEvidence = { ...runEvidence, ruleOwner: 'U-140/project_manager', completeness: 'PASS; see screenshots/tadamon-a12-rule-completeness.png and journey-log.md', dryRun: 'PASS for 2026-07; see screenshots/tadamon-a9-dry-run.png and journey-log.md', activationPreview: 'PASS; see screenshots/tadamon-a9-activation-preview.png and journey-log.md', activation: 'PASS; active_from 2026-07-01 read back below' }
  } else {
    const rulesOwner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const rulesPage = await loginAs(rulesOwner, 'U-140', config)
      const completeness = await a9.runCompleteness(rulesPage, { ruleSetId: appliedRuleSetId }, { config, evidence: 'shot', evidenceKey: 'tadamon-a12-rule-completeness' })
      if (completeness.status < 200 || completeness.status >= 300) throw new HarnessError('API_NON_2XX', `A-12 completeness check returned ${completeness.status}.`)
      const dryRun = await a9.dryRun(rulesPage, { ruleSet: appliedRuleSetId, ruleSetId: appliedRuleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'tadamon-a9-dry-run' })
      if (dryRun.status < 200 || dryRun.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 July dry run returned ${dryRun.status}.`)
      const preview = await a9.previewActivation(rulesPage, {
        ruleSet: appliedRuleSetId,
        ruleSetId: appliedRuleSetId,
        effectiveFrom: startDate,
        reason: 'Activate Tadamon July 2026 payroll classification rules before the first punch import.',
      }, { config, evidence: 'shot', evidenceKey: 'tadamon-a9-activation-preview' })
      if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `A-9 activation preview is blocked: ${JSON.stringify(preview)}`)
      const activation = await a9.activateRuleSet(rulesPage, {
        ruleSet: appliedRuleSetId,
        ruleSetId: appliedRuleSetId,
        effectiveFrom: startDate,
        reason: 'Tadamon July 2026 CONVENTION: site-only rule set activated before import; no public holiday and roster comparison classification.',
      }, { config, evidence: 'shot', evidenceKey: 'tadamon-a9-activate-rules' })
      if (activation.status < 200 || activation.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 rule activation returned ${activation.status}.`)
      runEvidence = { ...runEvidence, completeness, dryRun, activationPreview: preview, activation, ruleOwner: 'U-140/project_manager' }
    } finally {
      await closeContext(rulesOwner)
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const finalRules = JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'scope_level',r.scope_level,
    'targeting',r.targeting,'parameters',r.parameters,
    'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id='${exact(appliedRuleSetId)}' AND r.archived_at IS NULL
`, 'final-applied-rules')) as Array<Record<string, unknown>>
if (!profile || !appliedRuleSetId || finalRules.length === 0) {
  throw new HarnessError('DATABASE_GUARD', `Applied Tadamon ruleset readback is incomplete: ${JSON.stringify({ profile, appliedRuleSetId, count: finalRules.length })}`)
}
const finalReadback = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),'ruleSet',json_build_object('id',rs.id,'kind',rs.kind,
    'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,'forked_from_id',rs.forked_from_id),
    'site',json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',s.profile_id,'profile_name',sp.name_ar))::text
  FROM rule_set rs CROSS JOIN site s LEFT JOIN site_profile sp ON sp.id=s.profile_id
  WHERE rs.id='${exact(appliedRuleSetId)}' AND s.name_ar='${exact(siteName)}'
`, 'final-rule-set-site-readback')) as Record<string, unknown>
if (!finalReadback.ruleSet || !finalReadback.site) throw new HarnessError('DATABASE_GUARD', `A-11 applied rule set/site readback is missing: ${JSON.stringify(finalReadback)}`)
const finalRuleSet = finalReadback.ruleSet as { status?: string; effective_from?: string | null }
if (finalRuleSet.status !== 'active' || finalRuleSet.effective_from !== startDate) throw new HarnessError('DATABASE_GUARD', `Tadamon site rule set is not active from July 1: ${JSON.stringify(finalReadback.ruleSet)}`)
runEvidence = { ...runEvidence, actor: 'U-104/payroll_accountant', convention: 'Rules cloned from PHOSPHATE profile, then applied and activated for Tadamon site only before import.', appliedRuleSetId, finalReadback, appliedRules: finalRules }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/site-rules.json'), `${JSON.stringify(runEvidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS Tadamon site rules ${JSON.stringify({ profile: profileName, appliedRuleSetId, ruleCount: finalRules.length })}\n`)
