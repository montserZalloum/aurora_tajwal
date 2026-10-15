import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const startDate = '2026-04-13'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'العطارات — شت داون 2026'
const departmentName = 'Shutdown'
const sourceProfileName = 'الشت داون — دورة مقطوعة'
const profileName = 'Shutdown 13 Apr–17 May 2026 QA-SHUT0405'
const payrollLogin = 'QA-SHUT0405-PAYROLL'
const activationLogin = 'QA-SHUT0405-PM'
const attendanceType = 'يوميات'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 payroll rules require the guarded 3650/4823 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `shut0405-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  const target = path.join(config.runDir, 'data/stage1a-rules-readback.json')
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type RuleRow = {
  id: string; kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>
  parameters: Record<string, unknown>; notes: string | null; template_code: string; template_version: number
}
type ProfileRow = { id: string; name_ar: string; rule_set_id: string }
type SiteRow = { id: string; legal_entity_id: string; name_ar: string; profile_id: string | null; profile_name: string | null }
type RuleSetRow = { id: string; name: string; status: string; effective_from: string | null; version: number; created_at: string }
const rulesForSet = (ruleSetId: string, key: string): RuleRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
    'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
    ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=${quote(ruleSetId)} AND r.archived_at IS NULL
`, key)) as RuleRow[]
const siteInfo = (): SiteRow => {
  const raw = query(`
    SELECT json_build_object('id',s.id,'legal_entity_id',s.legal_entity_id,'name_ar',s.name_ar,
      'profile_id',sp.id,'profile_name',sp.name_ar)::text
    FROM site s JOIN client c ON c.id=s.client_id LEFT JOIN site_profile sp ON sp.id=s.profile_id
    JOIN department d ON d.site_id=s.id
    WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)} AND d.closed_on IS NULL
  `, 'site-info')
  if (!raw) throw new HarnessError('DATABASE', 'SHUT0405 client/site/department was not found.')
  return JSON.parse(raw) as SiteRow
}
const profileByName = (name: string, entityId: string): ProfileRow | null => {
  const rows = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',sp.id,'name_ar',sp.name_ar,'rule_set_id',sp.rule_set_id)),'[]'::json)::text
    FROM site_profile sp WHERE sp.name_ar=${quote(name)} AND sp.legal_entity_id=${quote(entityId)}
  `, `profile-${name}`)) as ProfileRow[]
  if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate site profile ${name} under the default entity.`)
  return rows[0] ?? null
}
const allConditions = (rule: RuleRow) => ((rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? [])
const hasPlaceholder = (rule: RuleRow): boolean => allConditions(rule)
  .some((item) => item.attr === 'site' && item.op === 'not_in' && Array.isArray(item.value) && item.value.includes('$PROFILE'))
const hasSite = (rule: RuleRow, siteId: string): boolean => allConditions(rule)
  .some((item) => item.attr === 'site' && item.op === 'eq' && item.value === siteId)
const targetsAttendance = (rule: RuleRow, attendance: string): boolean => allConditions(rule)
  .some((item) => item.op === 'eq' && item.attr === 'attendance_type' && item.value === attendance)
const digest = (ruleSetId: string, key: string) => query(`
  SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,E'\\n' ORDER BY r.kind,r.priority,r.id),''))
  FROM rule r WHERE r.rule_set_id=${quote(ruleSetId)} AND r.archived_at IS NULL
`, key)
const siteRules = (ruleSetId: string, siteId: string) => rulesForSet(ruleSetId, `site-rules-${siteId}`).filter((rule) => hasSite(rule, siteId))
const site = siteInfo()
const entity = JSON.parse(query(`SELECT json_build_object('id',id,'code',code,'name',name_ar,'isDefault',is_default,'status',status)::text
  FROM legal_entity WHERE id=${quote(site.legal_entity_id)}`, 'entity-guard')) as { id: string; code: string; name: string; isDefault: boolean; status: string }
if (!entity.isDefault || entity.status !== 'active' || entity.code !== 'TAJWAL') throw new HarnessError('DATABASE', `Rules are not under p0's active default entity: ${JSON.stringify(entity)}.`)
const sourceProfile = profileByName(sourceProfileName, site.legal_entity_id)
if (!sourceProfile) throw new HarnessError('DATABASE', `Source profile ${sourceProfileName} is unavailable.`)
const sourceDigestBefore = digest(sourceProfile.rule_set_id, 'source-profile-digest-before')
const baselineSystemId = query(`SELECT id FROM rule_set WHERE legal_entity_id=${quote(site.legal_entity_id)} AND kind='system' AND status='active' ORDER BY created_at,id LIMIT 1`, 'baseline-system-rule-set')
if (!baselineSystemId) throw new HarnessError('DATABASE', 'The p0 active system rule set was not found.')
const baselineSystemDigestBefore = digest(baselineSystemId, 'baseline-system-digest-before')

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
let activationContext: Awaited<ReturnType<typeof createContext>> | undefined
let profile: ProfileRow | null = null
let activationEvidence: Record<string, unknown> = {}
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  profile = profileByName(profileName, site.legal_entity_id)
  if (!profile) {
    const cloned = await a11.cloneProfile(payroll, {
      profile: sourceProfileName,
      name: profileName,
      note: 'SHUT0405 payroll-only site profile cloned from p0 Shutdown profile. Scoped to the Attarat shutdown site; p0 system rules remain unchanged.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-a11-shut0405-profile-clone' })
    if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 SHUT0405 profile clone returned HTTP ${cloned.status}.`, { status: cloned.status, payload: cloned.json })
    profile = profileByName(profileName, site.legal_entity_id)
  }
  if (!profile) throw new HarnessError('DATABASE', `A-11 profile ${profileName} was not persisted.`)

  const profileDigestBefore = digest(profile.rule_set_id, 'site-profile-digest-before')
  const initial = rulesForSet(profile.rule_set_id, 'profile-rules-before')
  const base = (kind: string): RuleRow => {
    const rows = initial.filter((rule) => rule.kind === kind && hasPlaceholder(rule)
      && (!allConditions(rule).some((condition) => condition.attr === 'attendance_type') || targetsAttendance(rule, attendanceType)))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `${profileName} needs one profile base ${kind}; found ${rows.length}.`)
    return rows[0]!
  }
  const bases = {
    pay_model: base('pay_model'), ot_rule: base('ot_rule'), rest_day_multiplier: base('rest_day_multiplier'),
    rest_proration: base('rest_proration'), ph_multiplier: base('ph_multiplier'), holiday_allowance: base('holiday_allowance'),
    allowance_proration: base('allowance_proration'), classification_source: base('classification_source'), income_tax: base('income_tax'),
  }
  const saveRule = (result: { status: number; json?: unknown }, label: string) => {
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }
  const edit = async (rule: RuleRow, parameters: Record<string, unknown>, notes: string, evidenceKey: string, templateCode?: string, priority = rule.priority) => {
    const targeting = targetsAttendance(rule, attendanceType)
      ? {}
      : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: attendanceType }] }
    const result = await a10.editRule(payroll, {
      ruleId: rule.id, kind: rule.kind,
      template: `${templateCode ?? rule.template_code} · v${rule.template_version}`,
      ruleSetId: profile!.rule_set_id, priority, targeting, parameters, notes,
    }, { config, evidence: 'shot', evidenceKey })
    saveRule(result, `A-10 SHUT0405 ${rule.kind}`)
  }

  // Keep the shutdown's daily-wage attendance rule separate from the cycle-only flat_cycle rule.
  // P-9 resolves its selected pay-model rule directly from pay_cycle.pay_model_rule_id.
  await edit(bases.pay_model,
    { enabled: true, day_divisor: 12, rate_source: 'personal_flat_day', fixed_site_rate: '0.0000', ratio_numerator: '1.0000', ratio_denominator: '1.0000', days_param: 27, ot_rule_ref: bases.ot_rule.id },
    'SHUT0405 daily-wage attendance (يوميات): preserve personal flat-day classification; divisor 12; explicitly reference this site profile OT rule. Cycle settlement selects the separate flat_cycle rule by P-9.',
    'stage1a-a10-shut0405-daily-wage', 'daily_wage', 1)
  await edit(bases.ot_rule,
    { enabled: true, variant: 'multiplier', multiplier: '1.0000', basic_hourly: '1.0000', basic_denominator: '1.0000', premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: null },
    'CONVENTION SHUT0405: daily-wage overtime multiplier 1.0; retain multiplier classification and existing basis flags (BR-21).',
    'stage1a-a10-shut0405-overtime')
  await edit(bases.rest_day_multiplier, { enabled: true, multiplier: '1.0000' },
    'CONVENTION SHUT0405: daily-wage rest-day work multiplier 1.0.', 'stage1a-a10-shut0405-rest-day')
  await edit(bases.rest_proration, { enabled: false, weighting: 'weekly', nominal_day_hours: 12, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    'CONVENTION SHUT0405: BR-6a rest proration none; all-work pattern has no rest day. Nominal day remains 12 h.', 'stage1a-a10-shut0405-rest-proration')
  await edit(bases.ph_multiplier, { enabled: true, multiplier: '1.0000' },
    'CONVENTION SHUT0405: daily-wage public-holiday work multiplier 1.0; no public holidays are entered for this window.', 'stage1a-a10-shut0405-public-holiday')
  await edit(bases.holiday_allowance, { enabled: false, source: 'roster_hours_of_day', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    'CONVENTION SHUT0405: holiday allowance off.', 'stage1a-a10-shut0405-holiday-allowance')
  await edit(bases.allowance_proration, { enabled: false, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    'CONVENTION SHUT0405: allowance proration not applicable; disabled for this daily-wage shutdown profile.', 'stage1a-a10-shut0405-allowance-proration')

  const profileRules = rulesForSet(profile.rule_set_id, 'profile-rules-after')
  const profileSsPolicy = profileRules.find((rule) => rule.kind === 'ss_policy' && hasPlaceholder(rule))
  if (!profileSsPolicy) throw new HarnessError('DATABASE', 'The cloned Shutdown profile does not contain its own SS policy.')
  const payRule = profileRules.find((rule) => rule.id === bases.pay_model.id)
  if (!payRule || payRule.template_code !== 'daily_wage' || !targetsAttendance(payRule, attendanceType)
    || Number(payRule.parameters.day_divisor) !== 12 || payRule.parameters.rate_source !== 'personal_flat_day') {
    throw new HarnessError('DATABASE', `Daily-wage profile rule did not read back as configured: ${JSON.stringify(payRule)}.`)
  }

  const profileDigestAfter = digest(profile.rule_set_id, 'profile-digest-after')
  let candidates = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)
      ORDER BY rs.created_at DESC,rs.id DESC),'[]'::json)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status IN ('draft','active')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
  `, 'site-rule-set-candidates')) as RuleSetRow[]
  if (siteInfo().profile_id !== profile.id || candidates.length === 0) {
    const applied = await a11.applyProfileToSite(payroll, {
      profile: profileName, profileId: profile.id, site: siteName, siteId: site.id,
      reason: 'Apply SHUT0405 payroll-only Shutdown rules to the Attarat shutdown site before workforce import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-a11-shut0405-profile-apply' })
    saveRule(applied, 'A-11 SHUT0405 profile apply')
    candidates = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)
        ORDER BY rs.created_at DESC,rs.id DESC),'[]'::json)::text
      FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status IN ('draft','active')
        AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
          AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
    `, 'site-rule-set-candidates-after-apply')) as RuleSetRow[]
  }
  if (siteInfo().profile_id !== profile.id) throw new HarnessError('DATABASE', 'A-11 did not attach the SHUT0405 profile to the target site.')
  const targetSet = candidates.find((row) => row.status === 'draft') ?? candidates.find((row) => row.status === 'active')
  if (!targetSet) throw new HarnessError('DATABASE', `No site-scoped rule set was created for ${siteName}: ${JSON.stringify(candidates)}.`)

  let siteSetRules = siteRules(targetSet.id, site.id)
  let flatCycleRule = siteSetRules.find((rule) => rule.kind === 'pay_model' && rule.template_code === 'flat_cycle')
  if (!flatCycleRule) {
    const created = await a10.createRule(payroll, {
      kind: 'pay_model', template: 'flat_cycle · v1', ruleSetId: targetSet.id, priority: 0,
      targeting: { conditions: [{ attribute: 'site', operator: 'eq', value: site.id }] },
      parameters: { enabled: true, standard_day_hours: 12, daily_rate_source: 'participation_personal_rate' },
      notes: 'CONVENTION SHUT0405 P-9 cycle model: (personal daily rate ÷ 12) × cycle hours; flat_cycle has no premiums. P-9 links this rule by id.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1a-a10-shut0405-flat-cycle-rule' })
    saveRule(created, 'A-10 SHUT0405 flat_cycle')
    siteSetRules = siteRules(targetSet.id, site.id)
    flatCycleRule = siteSetRules.find((rule) => rule.kind === 'pay_model' && rule.template_code === 'flat_cycle')
  }
  if (!flatCycleRule || flatCycleRule.parameters.enabled !== true || Number(flatCycleRule.parameters.standard_day_hours) !== 12
    || flatCycleRule.parameters.daily_rate_source !== 'participation_personal_rate' || !hasSite(flatCycleRule, site.id)) {
    throw new HarnessError('DATABASE', `P-9 flat_cycle rule readback differs: ${JSON.stringify(flatCycleRule)}.`)
  }

  let profileApplyReadback: Record<string, unknown> = { status: targetSet.status, ruleSetId: targetSet.id }
  if (targetSet.status === 'draft') {
    activationContext = await createContext(browser, { config, userId: activationLogin })
    const projectManager = await loginAs(activationContext, activationLogin, config)
    const completenessResponse = await a9.runCompleteness(projectManager, { ruleSetId: targetSet.id }, { config, evidence: 'shot', evidenceKey: 'stage1a-a12-shut0405-completeness' })
    saveRule(completenessResponse, 'A-12 SHUT0405 completeness')
    const completion = completenessResponse.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    const dryRunResponse = await a9.dryRun(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, period: '2026-04' }, { config, evidence: 'shot', evidenceKey: 'stage1a-a9-shut0405-dry-run' })
    saveRule(dryRunResponse, 'A-9 SHUT0405 dry run')
    let dryRunReadback: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${quote(targetSet.id)} AND j.period='2026-04' ORDER BY j.created_at DESC LIMIT 1`, `dry-run-${attempt + 1}`)
      if (raw) { dryRunReadback = JSON.parse(raw) as Record<string, unknown>; if (dryRunReadback.status === 'complete' || dryRunReadback.status === 'failed') break }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const preview = await a9.previewActivation(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, effectiveFrom: startDate,
      reason: 'Preview SHUT0405 site-scoped daily-wage and P-9 flat-cycle rule activation before people or contracts exist.' },
    { config, evidence: 'shot', evidenceKey: 'stage1a-a9-shut0405-activation-preview' })
    let activated: { status: number; json?: unknown } | null = null
    const dryRunComplete = dryRunReadback?.status === 'complete' && dryRunReadback.report_status === 'complete'
    if (completion.errorCount === 0 && dryRunComplete && preview.allowed && !preview.confirmDisabled) {
      activated = await a9.activateRuleSet(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, effectiveFrom: startDate,
        reason: 'Activate SHUT0405 site-scoped payroll rules effective at the free-date cycle start.' },
      { config, evidence: 'shot', evidenceKey: 'stage1a-a9-shut0405-activate' })
      saveRule(activated, 'A-9 SHUT0405 activation')
    }
    profileApplyReadback = {
      ruleSetId: targetSet.id, completeness: { response: completenessResponse.json, ...completion },
      dryRun: { response: dryRunResponse.json, readback: dryRunReadback }, activationPreview: preview,
      activation: activated?.json ?? null,
      notActivatedBecause: activated ? null : {
        completenessErrorCount: completion.errorCount ?? null,
        dryRunComplete,
        previewAllowed: preview.allowed,
        confirmDisabled: preview.confirmDisabled,
      },
    }
  } else {
    profileApplyReadback = { ruleSetId: targetSet.id, status: targetSet.status, effectiveFrom: targetSet.effective_from, activation: 'already active' }
  }

  const systemDigestAfter = digest(baselineSystemId, 'p0-system-digest-after-activation')
  if (systemDigestAfter !== baselineSystemDigestBefore) throw new HarnessError('DATABASE', 'The p0 system rule set changed; SHUT0405 rules must remain site scoped.')
  const activeSetRaw = query(`
    SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effectiveFrom',rs.effective_from::text,'version',rs.version)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status='active'
      AND rs.effective_from=DATE '${startDate}'
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.id=${quote(flatCycleRule.id)} AND r.archived_at IS NULL)
    ORDER BY rs.created_at DESC,rs.id DESC LIMIT 1
  `, 'active-site-rule-set')
  const activeSet = activeSetRaw ? JSON.parse(activeSetRaw) as { id: string; name: string; status: string; effectiveFrom: string; version: number } : null
  const effectiveSetId = activeSet?.id ?? targetSet.id
  siteSetRules = siteRules(effectiveSetId, site.id)
  const resolve = (kind: string, attendance: string | null = attendanceType): RuleRow => {
    const rows = siteSetRules.filter((rule) => rule.kind === kind && (attendance === null || targetsAttendance(rule, attendance)))
      .sort((a, b) => b.scope_level - a.scope_level || b.priority - a.priority || a.id.localeCompare(b.id))
    if (!rows.length || (rows.length > 1 && rows[0]!.scope_level === rows[1]!.scope_level && rows[0]!.priority === rows[1]!.priority)) {
      throw new HarnessError('DATABASE', `No unique SHUT0405 rule resolves for ${kind}/${attendance}: ${JSON.stringify(rows.slice(0, 2))}`)
    }
    return rows[0]!
  }
  const resolved = Object.fromEntries(['pay_model','ot_rule','rest_day_multiplier','rest_proration','ph_multiplier','holiday_allowance','allowance_proration']
    .map((kind) => [kind, resolve(kind)])) as Record<string, RuleRow>
  resolved.classification_source = resolve('classification_source', null)
  resolved.income_tax = resolve('income_tax', null)
  if (resolved.pay_model.template_code !== 'daily_wage' || resolved.ot_rule.parameters.multiplier !== '1.0000'
    || resolved.rest_day_multiplier.parameters.multiplier !== '1.0000' || resolved.rest_proration.parameters.enabled !== false
    || Number(resolved.classification_source.parameters.standard_day_hours) !== 12
    || resolved.ph_multiplier.parameters.multiplier !== '1.0000' || resolved.holiday_allowance.parameters.enabled !== false
    || resolved.allowance_proration.parameters.enabled !== false || resolved.income_tax.parameters.enabled !== true || resolved.income_tax.parameters.applies !== true) {
    throw new HarnessError('DATABASE', `SHUT0405 effective daily-wage parameters differ from the rulings: ${JSON.stringify(resolved)}.`)
  }
  const sourceSs = rulesForSet(profile.rule_set_id, 'profile-ss-policy-readback').find((rule) => rule.kind === 'ss_policy' && hasPlaceholder(rule))
  const appliedSs = siteSetRules.find((rule) => rule.kind === 'ss_policy')
  if (!sourceSs || !appliedSs) throw new HarnessError('DATABASE', 'Could not read the Shutdown site profile SS policy and applied copy.')
  const summary = (rule: RuleRow) => ({ id: rule.id, kind: rule.kind, template: rule.template_code, scopeLevel: rule.scope_level, priority: rule.priority, targeting: rule.targeting, parameters: rule.parameters })
  const output = {
    database, client: clientName, legalEntity: entity, site: { id: site.id, name: siteName }, department: { name: departmentName },
    profile: { name: profileName, id: profile.id, ruleSetId: profile.rule_set_id, clonedFrom: sourceProfileName, attachedToSite: siteInfo().profile_id === profile.id },
    actors: { cloneAndEdit: `${payrollLogin} / scoped payroll via A-11 and A-10`, applyProfile: `${payrollLogin} / scoped payroll via A-11`, completenessDryRunActivation: `${activationLogin} / entity-scoped project manager via A-12 and A-9` },
    rules: Object.fromEntries(Object.entries(resolved).map(([kind, rule]) => [kind, summary(rule)])),
    resolvedParams: {
      attendanceType, dailyWage: resolved.pay_model.parameters,
      overtime: { multiplier: resolved.ot_rule.parameters.multiplier, classification: resolved.ot_rule.parameters.variant, baseOverride: resolved.ot_rule.parameters.base_override, includesAllowances: resolved.ot_rule.parameters.ot_base_includes_allowances },
      restDayMultiplier: resolved.rest_day_multiplier.parameters.multiplier,
      restProration: { enabled: resolved.rest_proration.parameters.enabled, nominalDayHours: resolved.rest_proration.parameters.nominal_day_hours, weighting: resolved.rest_proration.parameters.weighting },
      publicHolidayMultiplier: resolved.ph_multiplier.parameters.multiplier, holidayAllowance: resolved.holiday_allowance.parameters.enabled,
      allowanceProration: resolved.allowance_proration.parameters.enabled ? resolved.allowance_proration.parameters : 'n/a (disabled)',
      standardDayHours: resolved.classification_source.parameters.standard_day_hours,
      incomeTax: { enabled: resolved.income_tax.parameters.enabled, applies: resolved.income_tax.parameters.applies, source: resolved.income_tax.parameters.bracket_source },
    },
    siteProfileOwnParams: { ssPolicy: summary(sourceSs), payModel: summary(payRule!), standardDayHours: bases.classification_source.parameters.standard_day_hours,
      standardDayRuleEdited: false, note: 'The cloned shutdown profile already had standard_day_hours=12.0000; the parameter was preserved unchanged because A-10 serialized its unchanged weekday_as_holiday array as a string and the API rejected the save.',
      profileDigestBefore, profileDigestAfter },
    appliedSiteSsPolicy: summary(appliedSs),
    cyclePayModelRule: summary(flatCycleRule),
    activeRuleSet: activeSet,
    completenessDryRunPreviewActivation: profileApplyReadback,
    p0SystemRuleSet: { id: baselineSystemId, digestBefore: baselineSystemDigestBefore, digestAfter: systemDigestAfter, unchanged: true },
    sourceProfileDigest: sourceDigestBefore === digest(sourceProfile.rule_set_id, 'source-profile-digest-after') ? 'unchanged' : 'CHANGED',
    payrollOnly: true,
  }
  if (output.sourceProfileDigest !== 'unchanged') throw new HarnessError('DATABASE', 'The p0 source Shutdown profile changed unexpectedly.')
  save(output)
  process.stdout.write(`PASS SHUT0405 site payroll rules ${JSON.stringify({ profile: profileName, site: siteName, activeRuleSet: activeSet?.id ?? null, flatCycleRuleId: flatCycleRule.id, systemRuleSetUnchanged: true, activation: profileApplyReadback })}\n`)
} finally {
  if (activationContext) await closeContext(activationContext)
  await closeContext(payrollContext)
  await browser.close()
}
