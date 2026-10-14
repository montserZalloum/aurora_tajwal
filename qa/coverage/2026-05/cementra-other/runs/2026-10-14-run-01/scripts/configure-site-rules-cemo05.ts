import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import type { RuleDraft } from '../../../../../../../tools/e2e/actions/a10.js'

const config = loadConfig()
assertGuardedDatabase(config)
const db = 'tajwal_qa_cemo05_202605'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const clientName = 'شركة سمنترا (Cementra)'
const siteName = 'سمنترا — الأقسام الأخرى'
const departmentName = 'الراجحي-اقسام'
const sourceProfileName = 'الصيانة — يوميات'
const profileName = 'Cementra Other — May 2026'
if (config.expectedDb !== db || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 payroll rules require the guarded 3610/4783 stack.')
}

const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo05-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/cemo05-site-rules-readback.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type RuleRow = {
  id: string; kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>
  parameters: Record<string, unknown>; notes: string | null; template_code: string; template_version: number
}
type ProfileRow = { id: string; name_ar: string; rule_set_id: string }
type SiteRow = { id: string; name_ar: string; profile_id: string | null; profile_name: string | null; profile_rule_set_id: string | null }
type RuleSetRow = { id: string; name: string; status: string; effective_from: string | null; version: number; created_at: string }

const rulesForSet = (ruleSetId: string, name: string): RuleRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
    'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
    ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
`, name)) as RuleRow[]

const profileByName = (name: string): ProfileRow | null => {
  const rows = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',sp.id,'name_ar',sp.name_ar,'rule_set_id',sp.rule_set_id)),'[]'::json)::text
    FROM site_profile sp WHERE sp.name_ar='${exact(name)}'
  `, `profile-${name}`)) as ProfileRow[]
  if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate site profile ${name}.`)
  return rows[0] ?? null
}
const siteInfo = (): SiteRow => {
  const raw = query(`
    SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
    FROM site s JOIN client c ON c.id=s.client_id LEFT JOIN site_profile sp ON sp.id=s.profile_id
    JOIN department d ON d.site_id=s.id
    WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND d.name_ar='${exact(departmentName)}'
  `, 'site-info')
  if (!raw) throw new HarnessError('DATABASE', 'CEMO client/site/department was not found.')
  return JSON.parse(raw) as SiteRow
}
const hasPlaceholder = (rule: RuleRow): boolean => {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.attr === 'site' && item.op === 'not_in' && Array.isArray(item.value) && item.value.includes('$PROFILE'))
}
const hasSite = (rule: RuleRow, siteId: string): boolean => {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.attr === 'site' && item.op === 'eq' && item.value === siteId)
}
const targetsAttendance = (rule: RuleRow, attendance: string): boolean => {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.op === 'eq' && item.attr === 'attendance_type' && item.value === attendance)
}
const hasAttendanceCondition = (rule: RuleRow): boolean => {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string }> }).all ?? []
  return all.some((item) => item.attr === 'attendance_type')
}
const canonical = (value: unknown): string => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
    : JSON.stringify(value)
const retargetForSite = (value: unknown, siteId: string): unknown => {
  if (Array.isArray(value)) return value.map((item) => retargetForSite(item, siteId))
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  if (record.attr === 'site' && (record.value === '$PROFILE' || (Array.isArray(record.value) && record.value.includes('$PROFILE')))) {
    return { attr: 'site', op: 'eq', value: siteId }
  }
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, retargetForSite(item, siteId)]))
}
const rulePayloadSignature = (rows: RuleRow[], siteId: string, profileSource: boolean): string => rows.map((rule) => canonical({
  kind: rule.kind,
  priority: rule.priority,
  scope_level: rule.scope_level,
  template_code: rule.template_code,
  template_version: rule.template_version,
  targeting: profileSource ? retargetForSite(rule.targeting, siteId) : rule.targeting,
  parameters: rule.parameters,
  notes: rule.notes,
})).sort().join('\n')
const digest = (ruleSetId: string, name: string) => query(`
  SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,E'\\n' ORDER BY r.kind,r.priority,r.id),''))
  FROM rule r WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
`, name)
const siteRules = (ruleSetId: string, siteId: string): RuleRow[] => rulesForSet(ruleSetId, `site-targeted-rules-${siteId}`)
  .filter((rule) => hasSite(rule, siteId))

const sourceProfile = profileByName(sourceProfileName)
if (!sourceProfile) throw new HarnessError('DATABASE', `Source site profile ${sourceProfileName} was not found.`)
const sourceDigestBefore = digest(sourceProfile.rule_set_id, 'source-profile-digest-before')
const baselineSystemId = query(`SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY created_at,id LIMIT 1`, 'baseline-system-rule-set')
if (!baselineSystemId) throw new HarnessError('DATABASE', 'The p0 active system rule set was not found.')
const baselineSystemDigestBefore = digest(baselineSystemId, 'baseline-system-digest-before')

const browser = await launchBrowser(config)
  const payrollContext = await createContext(browser, { config, userId: 'QA-CEMO05-PAYROLL' })
let activationContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const payroll = await loginAs(payrollContext, 'QA-CEMO05-PAYROLL', config)
  const site = siteInfo()
  let profile = profileByName(profileName)
  if (!profile) {
    const cloned = await a11.cloneProfile(payroll, {
      profile: sourceProfileName,
      name: profileName,
      note: 'CONVENTION CEMO05 May 2026: site-scoped payroll-only profile for يوميات; source hourly rates are the per-row SALARY C values; do not edit the system rule set.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-clone-cemo-site-profile' })
    if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 profile clone returned HTTP ${cloned.status}.`, { status: cloned.status })
    profile = profileByName(profileName)
  }
  if (!profile) throw new HarnessError('DATABASE', `A-11 profile ${profileName} was not persisted.`)

  const initial = rulesForSet(profile.rule_set_id, 'profile-rules-before')
  const base = (kind: string, template: string): RuleRow => {
    const rows = initial.filter((rule) => rule.kind === kind && rule.template_code === template && hasPlaceholder(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `${profileName} expected one profile-base ${kind}/${template} rule; found ${rows.length}.`)
    return rows[0]!
  }
  const payBase = base('pay_model', 'monthly')
  const otBase = base('ot_rule', 'default')
  const restBase = base('rest_day_multiplier', 'default')
  const prorationBase = base('rest_proration', 'default')
  const phBase = base('ph_multiplier', 'default')
  const holidayBase = base('holiday_allowance', 'default')
  const allowanceBase = base('allowance_proration', 'default')
  const ssBase = base('ss_policy', 'default')
  const ssAllocationBase = base('ss_allocation', 'default')
  const classificationBase = base('classification_source', 'default')
  if (JSON.stringify(classificationBase.parameters.weekday_as_holiday) !== '[]'
    || JSON.stringify(classificationBase.parameters.date_overrides) !== '[]') {
    throw new HarnessError('DATABASE', 'Classification scalar arrays differ from p0; leaving them untouched and refusing an implicit edit.')
  }

  const restrictProfileBase = async (rule: RuleRow, evidenceKey?: string) => {
    if (targetsAttendance(rule, 'شهري')) return
    const template = `${rule.template_code} · v${rule.template_version}`
    const result = await a10.editRule(payroll, {
      ruleId: rule.id, kind: rule.kind, template, ruleSetId: profile!.rule_set_id,
      priority: rule.priority,
      targeting: { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: {},
      notes: 'CEMO05 May 2026 profile default retained for شهري only; this site has no monthly contracts, and CEMO05 يوميات rules are explicitly site-scoped.',
    }, { config, ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey } : {}) })
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-10 could not scope the inherited ${rule.kind} profile rule to شهري.`, { status: result.status, payload: result.json })
  }
  await restrictProfileBase(payBase, 'stage1-a10-cemo05-profile-default-pay-model-monthly')
  await restrictProfileBase(otBase, 'stage1-a10-cemo05-profile-default-ot-monthly')
  await restrictProfileBase(restBase)
  await restrictProfileBase(prorationBase)
  // The profile's inherited PH multiplier would otherwise be copied to the
  // site with the same precedence as the daily site override. Keep that default
  // on شهري, where the source profile rule belongs.
  await restrictProfileBase(phBase, 'stage1-a10-cemo05-profile-default-ph-monthly')

  const upsertSiteRule = async (draft: RuleDraft, kind: string, template: string, evidenceKey?: string) => {
    const matches = rulesForSet(profile!.rule_set_id, `find-${kind}-${template}`)
      .filter((rule) => rule.kind === kind && rule.template_code === template
        && hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
    if (matches.length > 1) throw new HarnessError('DATABASE', `Multiple CEMO site-scoped ${kind}/${template}/يوميات rules exist.`)
    const options = evidenceKey ? { config, evidence: 'shot' as const, evidenceKey } : { config }
    return matches.length
      ? a10.editRule(payroll, { ...draft, ruleId: matches[0]!.id }, options)
      : a10.createRule(payroll, draft, options)
  }

  const dailyTargeting = { conditions: [
    { attribute: 'site', operator: 'eq' as const, value: site.id },
    { attribute: 'attendance_type', operator: 'eq' as const, value: 'يوميات' },
  ] }
  const dailyOtParameters = {
    enabled: true, variant: 'same_rate', multiplier: '1.0000', basic_hourly: '1.0000',
    basic_denominator: '1.0000', premium_denominator: '1.0000', premium_flat_hourly: '1.1250',
    ot_base_includes_allowances: false, base_override: null,
  }
  const otSave = await upsertSiteRule({
    kind: 'ot_rule', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: otBase.priority,
    targeting: dailyTargeting,
    parameters: dailyOtParameters,
    notes: 'CONVENTION CEMO05 May 2026: daily overtime is same_rate ×1.0 on the personal hourly basic rate; no premium.',
  }, 'ot_rule', 'default', 'stage1-a10-cemo05-overtime-same-rate')
  if (otSave.status < 200 || otSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily OT save returned HTTP ${otSave.status}.`, { status: otSave.status })
  const dailyOt = rulesForSet(profile.rule_set_id, 'daily-ot-rule-readback')
    .filter((rule) => rule.kind === 'ot_rule' && rule.template_code === 'default'
      && hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  if (dailyOt.length !== 1) throw new HarnessError('DATABASE', `Expected one site-scoped CEMO daily OT rule, found ${dailyOt.length}.`)

  const dailyPaySave = await upsertSiteRule({
    kind: 'pay_model', template: 'daily_wage · v1', ruleSetId: profile.rule_set_id, priority: payBase.priority,
    targeting: dailyTargeting,
    parameters: {
      enabled: true, day_divisor: 8, rate_source: 'personal_hourly', fixed_site_rate: '0.0000',
      ratio_numerator: '1.0000', ratio_denominator: '1.0000', days_param: 31, ot_rule_ref: dailyOt[0]!.id,
    },
    notes: 'CONVENTION CEMO05 May 2026: each contract uses its own SALARY C as JOD/hour; daily_wage personal_hourly prices worked hours at that rate.',
  }, 'pay_model', 'daily_wage', 'stage1-a10-cemo05-personal-hourly')
  if (dailyPaySave.status < 200 || dailyPaySave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily pay model save returned HTTP ${dailyPaySave.status}.`, { status: dailyPaySave.status })

  const restSave = await upsertSiteRule({
    kind: 'rest_day_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id, priority: restBase.priority,
    targeting: dailyTargeting,
    parameters: { enabled: false, multiplier: '1.0000' },
    notes: 'CONVENTION CEMO05 May 2026: KK has no weekly rest days; no Friday/rest multiplier applies.',
  }, 'rest_day_multiplier', 'default', 'stage1-a10-cemo05-no-rest-multiplier')
  if (restSave.status < 200 || restSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 rest-day multiplier save returned HTTP ${restSave.status}.`, { status: restSave.status })

  const restProrationSave = await upsertSiteRule({
    kind: 'rest_proration', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: prorationBase.priority,
    targeting: dailyTargeting,
    parameters: { enabled: false, weighting: 'none', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    notes: 'CONVENTION CEMO05 May 2026: no BR-6a rest proration for يوميات; nominal day is 8 hours.',
  }, 'rest_proration', 'default', 'stage1-a10-cemo05-no-rest-proration')
  if (restProrationSave.status < 200 || restProrationSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 rest proration save returned HTTP ${restProrationSave.status}.`, { status: restProrationSave.status })

  const phSave = await upsertSiteRule({
    kind: 'ph_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id, priority: phBase.priority,
    targeting: dailyTargeting, parameters: { enabled: false, multiplier: '1.5000' },
    notes: 'CONVENTION CEMO05 May 2026: KK has no PH-marked days or PH premium; no holiday calendar/recognition is created for this site.',
  }, 'ph_multiplier', 'default', 'stage1-a10-cemo05-no-ph-premium')
  if (phSave.status < 200 || phSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 PH multiplier save returned HTTP ${phSave.status}.`, { status: phSave.status })

  const holidaySave = await a10.editRule(payroll, {
    ruleId: holidayBase.id, kind: 'holiday_allowance', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: holidayBase.priority, targeting: {},
    parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    notes: 'CONVENTION CEMO05 May 2026: no holiday allowance.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cemo05-no-holiday-allowance' })
  if (holidaySave.status < 200 || holidaySave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 holiday allowance save returned HTTP ${holidaySave.status}.`, { status: holidaySave.status })

  const allowanceSave = await a10.editRule(payroll, {
    ruleId: allowanceBase.id, kind: 'allowance_proration', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: allowanceBase.priority,
    targeting: targetsAttendance(allowanceBase, 'يوميات') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'يوميات' }] },
    parameters: { enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    notes: 'CONVENTION CEMO05 May 2026: A-10 offers worked_days ÷ pattern_days, not positive-basic-days ÷ fixed 31; KK has 31 scheduled work days, so a full May pattern resolves to denominator 31.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cemo05-allowance-proration-days-over-pattern' })
  if (allowanceSave.status < 200 || allowanceSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 allowance proration save returned HTTP ${allowanceSave.status}.`, { status: allowanceSave.status })

  const ssPolicySave = await a10.editRule(payroll, {
    ruleId: ssBase.id, kind: 'ss_policy', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: ssBase.priority, targeting: {},
    parameters: {
      enabled: true, min_distinct_days: 16, mode: 'by_employment_type', day_threshold: 16,
      first_month_threshold: 16, threshold_operator: 'gte', employee_rate: '0.0750', employer_rate: '0.1425',
      pot_source: 'registered_wage',
    },
    notes: 'CONVENTION SS-LIST: the system threshold is at least 16 distinct days; the owner list explicitly enrolls O02/O04/O06 only and leaves O01/O05/O09/O10 unenrolled. Employee 7.5%, employer 14.25%, registered wage once per person.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cemo05-ss-policy' })
  if (ssPolicySave.status < 200 || ssPolicySave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 SS policy save returned HTTP ${ssPolicySave.status}.`, { status: ssPolicySave.status })

  const ssAllocationSave = await a10.editRule(payroll, {
    ruleId: ssAllocationBase.id, kind: 'ss_allocation', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: ssAllocationBase.priority, targeting: {},
    parameters: { enabled: true, strategy: 'primary_contract', fallback: 'earliest_active_contract' },
    notes: 'CONVENTION SS-LIST: allocate once per person through the primary contract, falling back to earliest active contract.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cemo05-ss-allocation-primary' })
  if (ssAllocationSave.status < 200 || ssAllocationSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 SS allocation save returned HTTP ${ssAllocationSave.status}.`, { status: ssAllocationSave.status })

  const edited = rulesForSet(profile.rule_set_id, 'profile-rules-after')
  const unique = (kind: string, template: string, predicate: (rule: RuleRow) => boolean): RuleRow => {
    const rows = edited.filter((rule) => rule.kind === kind && rule.template_code === template && predicate(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `CEMO profile has ${rows.length} ${kind}/${template} rules after A-10.`)
    return rows[0]!
  }
  const dailyPay = unique('pay_model', 'daily_wage', (rule) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  const dailyOtRead = unique('ot_rule', 'default', (rule) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  const dailyRestRead = unique('rest_day_multiplier', 'default', (rule) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  const dailyRestProrationRead = unique('rest_proration', 'default', (rule) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  const dailyPhRead = unique('ph_multiplier', 'default', (rule) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  const allowanceRead = unique('allowance_proration', 'default', (rule) => hasPlaceholder(rule) && targetsAttendance(rule, 'يوميات'))
  const holidayRead = unique('holiday_allowance', 'default', hasPlaceholder)
  const ssPolicyRead = unique('ss_policy', 'default', hasPlaceholder)
  const ssAllocationRead = unique('ss_allocation', 'default', hasPlaceholder)
  if (dailyPay.parameters.rate_source !== 'personal_hourly' || Number(dailyPay.parameters.day_divisor) !== 8
    || dailyOtRead.parameters.variant !== 'same_rate' || dailyOtRead.parameters.multiplier !== '1.0000'
    || dailyRestRead.parameters.enabled !== false || dailyRestRead.parameters.multiplier !== '1.0000'
    || dailyRestProrationRead.parameters.enabled !== false || dailyRestProrationRead.parameters.weighting !== 'none'
    || dailyPhRead.parameters.enabled !== false
    || allowanceRead.parameters.enabled !== true || allowanceRead.parameters.numerator !== 'worked_days'
    || allowanceRead.parameters.denominator !== 'pattern_days' || Number(allowanceRead.parameters.rounding_dp) !== 2
    || holidayRead.parameters.enabled !== false || holidayRead.parameters.source !== 'none'
    || ssPolicyRead.parameters.threshold_operator !== 'gte' || Number(ssPolicyRead.parameters.day_threshold) !== 16
    || ssPolicyRead.parameters.employee_rate !== '0.0750' || ssPolicyRead.parameters.employer_rate !== '0.1425'
    || ssPolicyRead.parameters.pot_source !== 'registered_wage'
    || ssAllocationRead.parameters.strategy !== 'primary_contract' || ssAllocationRead.parameters.fallback !== 'earliest_active_contract') {
    throw new HarnessError('DATABASE', `CEMO profile parameters differ from the ruling: ${JSON.stringify({ dailyPay, dailyOtRead, dailyRestRead, dailyRestProrationRead, allowanceRead, holidayRead, ssPolicyRead, ssAllocationRead })}`)
  }
  const profileDigestAfter = digest(profile.rule_set_id, 'configured-profile-digest-after')
  const expectedSiteCopySignature = rulePayloadSignature(edited, site.id, true)
  const loadSiteRuleSets = () => JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,
      'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)
      ORDER BY rs.created_at DESC,rs.id DESC),'[]'::json)::text
    FROM rule_set rs WHERE rs.kind='system' AND rs.status IN ('draft','active')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}'))))
  `, 'site-rule-set-candidates')) as RuleSetRow[]
  const copyMatchesProfile = (ruleSet: RuleSetRow) => {
    const copiedRows = rulesForSet(ruleSet.id, `profile-copy-${ruleSet.id}`).filter((rule) => hasSite(rule, site.id))
    return rulePayloadSignature(copiedRows, site.id, false) === expectedSiteCopySignature
  }

  const systemDigestBeforeApply = digest(baselineSystemId, 'baseline-system-digest-before-apply')
  if (systemDigestBeforeApply !== baselineSystemDigestBefore) throw new HarnessError('DATABASE', 'The p0 system rule set changed during profile configuration.')
  let candidateSets = loadSiteRuleSets()
  const profileCopyAlreadyApplied = candidateSets.some((ruleSet) => copyMatchesProfile(ruleSet))
  if (!profileCopyAlreadyApplied) {
    const applied = await a11.applyProfileToSite(payroll, {
      profile: profileName,
      site: siteName,
      siteId: site.id,
      reason: 'Apply the site-scoped Cementra Other May 2026 payroll profile before import; only يوميات contracts are in this cohort.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-apply-cemo05-profile-to-site' })
    if (applied.status < 200 || applied.status >= 300) throw new ProductError('API_NON_2XX', `A-11 CEMO profile apply returned HTTP ${applied.status}.`, { status: applied.status })
    candidateSets = loadSiteRuleSets()
  }
  const attached = siteInfo()
  if (attached.profile_name !== profileName) throw new HarnessError('DATABASE', 'A-11 did not attach the CEMO profile to the expected site.')
  const matchingSets = candidateSets.filter(copyMatchesProfile).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const siteRuleSet = matchingSets.find((row) => row.status === 'draft') ?? matchingSets.find((row) => row.status === 'active')
  if (!siteRuleSet) throw new HarnessError('DATABASE', `A-11 did not leave a CEMO site copy matching the configured profile; candidate set IDs: ${candidateSets.map((row) => row.id).join(',')}.`)
  const unactivatedSiteDrafts = candidateSets.filter((row) => row.status === 'draft' && row.id !== siteRuleSet.id)
  const activations: Array<Record<string, unknown>> = []
  let activationEvidence: Record<string, unknown>
  if (siteRuleSet.status === 'active') {
    if (siteRuleSet.effective_from !== startDate) throw new HarnessError('DATABASE', `Active CEMO rule set is effective ${siteRuleSet.effective_from}, expected ${startDate}.`)
    const oldDryRunRaw = query(`
      SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
      FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
      WHERE j.rule_set_id='${exact(siteRuleSet.id)}' AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1
    `, 'previous-dry-run')
    if (!oldDryRunRaw) throw new HarnessError('DATABASE', 'Active CEMO rule set has no May dry-run readback.')
    const dryRunReadback = JSON.parse(oldDryRunRaw) as Record<string, unknown>
    if (dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') throw new HarnessError('DATABASE', `Previous CEMO May dry run is incomplete: ${JSON.stringify(dryRunReadback)}`)
    activationEvidence = { status: 'already_active', effectiveFrom: siteRuleSet.effective_from, priorDryRun: dryRunReadback }
    activations.push(activationEvidence)
  } else if (siteRuleSet.status === 'draft') {
    activationContext = await createContext(browser, { config, userId: 'U-140' })
    const rosterOwner = await loginAs(activationContext, 'U-140', config)
    const completeness = await a9.runCompleteness(payroll, { ruleSetId: siteRuleSet.id }, { config, evidence: 'shot', evidenceKey: 'stage1-a12-cemo05-completeness' })
    if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completeness.status}.`, { status: completeness.status, payload: completeness.json })
    const completenessBody = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    if (completenessBody.errorCount !== 0) throw new HarnessError('CONFIGURATION', `A-12 CEMO reported rule errors: ${JSON.stringify(completenessBody)}`)

    const dryRun = await a9.dryRun(payroll, { ruleSetId: siteRuleSet.id, ruleSet: siteRuleSet.id, period: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cemo05-dry-run' })
    if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 CEMO May dry run returned HTTP ${dryRun.status}.`, { status: dryRun.status, payload: dryRun.json })
    let dryRunReadback: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`
        SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
        WHERE j.rule_set_id='${exact(siteRuleSet.id)}' AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1
      `, `dry-run-${attempt + 1}`)
      if (raw) {
        dryRunReadback = JSON.parse(raw) as Record<string, unknown>
        if (dryRunReadback.status === 'complete' || dryRunReadback.status === 'failed') break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') {
      throw new HarnessError('CONFIGURATION', `A-9 CEMO May dry run did not complete: ${JSON.stringify(dryRunReadback)}`)
    }
    const preview = await a9.previewActivation(rosterOwner, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Preview the Cementra Other May 2026 payroll profile before activation and import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cemo05-activation-preview' })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `CEMO activation preview is blocked: ${JSON.stringify(preview)}`)
    const activated = await a9.activateRuleSet(rosterOwner, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Activate the site-scoped Cementra Other May 2026 payroll rules before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cemo05-activate' })
    if (activated.status < 200 || activated.status >= 300) throw new ProductError('API_NON_2XX', `A-9 CEMO activation returned HTTP ${activated.status}.`, { status: activated.status, payload: activated.json })
    activationEvidence = { completeness: completenessBody, dryRun: dryRunReadback, activationPreview: preview, activation: activated }
    activations.push(activationEvidence)
  } else {
    throw new HarnessError('DATABASE', `Unexpected CEMO site rule set status ${siteRuleSet.status}.`)
  }

  const baselineSystemDigestAfter = digest(baselineSystemId, 'baseline-system-digest-after-activation')
  if (baselineSystemDigestAfter !== baselineSystemDigestBefore) throw new HarnessError('DATABASE', 'The p0 system rule set changed; CEMO rules must remain profile/site scoped.')
  const activeSetRaw = query(`
    SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version)::text
    FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' AND rs.effective_from=DATE '${startDate}'
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}'))))
    ORDER BY rs.created_at DESC,rs.id LIMIT 1
  `, 'active-cemo-rule-set')
  if (!activeSetRaw) throw new HarnessError('DATABASE', 'No active May system snapshot contains the CEMO site profile rules.')
  const activeSet = JSON.parse(activeSetRaw) as RuleSetRow
  const activeRules = siteRules(activeSet.id, site.id)
  const resolve = (kind: string, attendanceScoped: boolean): RuleRow => {
    let candidates = activeRules.filter((rule) => rule.kind === kind
      && (attendanceScoped ? targetsAttendance(rule, 'يوميات') : (!hasAttendanceCondition(rule) || targetsAttendance(rule, 'يوميات'))))
    candidates = candidates.sort((a, b) => b.scope_level - a.scope_level || b.priority - a.priority || a.id.localeCompare(b.id))
    if (!candidates.length) throw new HarnessError('DATABASE', `No active site-scoped ${kind} rule resolves for CEMO يوميات.`)
    if (candidates.length > 1 && candidates[0]!.scope_level === candidates[1]!.scope_level && candidates[0]!.priority === candidates[1]!.priority) {
      throw new HarnessError('DATABASE', `CEMO ${kind} resolution has a top-priority tie: ${JSON.stringify(candidates.slice(0, 2))}`)
    }
    return candidates[0]!
  }
  const resolvedSet = {
    pay_model: resolve('pay_model', true),
    ot_rule: resolve('ot_rule', true),
    rest_day_multiplier: resolve('rest_day_multiplier', true),
    rest_proration: resolve('rest_proration', true),
    ph_multiplier: resolve('ph_multiplier', true),
    allowance_proration: resolve('allowance_proration', false),
    holiday_allowance: resolve('holiday_allowance', false),
    ss_policy: resolve('ss_policy', false),
    ss_allocation: resolve('ss_allocation', false),
  }
  if (resolvedSet.pay_model.template_code !== 'daily_wage' || resolvedSet.pay_model.parameters.rate_source !== 'personal_hourly'
    || Number(resolvedSet.pay_model.parameters.day_divisor) !== 8
    || resolvedSet.ot_rule.parameters.variant !== 'same_rate' || resolvedSet.ot_rule.parameters.multiplier !== '1.0000'
    || resolvedSet.rest_day_multiplier.parameters.enabled !== false || resolvedSet.rest_day_multiplier.parameters.multiplier !== '1.0000'
    || resolvedSet.rest_proration.parameters.enabled !== false || resolvedSet.rest_proration.parameters.weighting !== 'none'
    || resolvedSet.ph_multiplier.parameters.enabled !== false
    || resolvedSet.allowance_proration.parameters.denominator !== 'pattern_days'
    || resolvedSet.allowance_proration.parameters.numerator !== 'worked_days'
    || resolvedSet.holiday_allowance.parameters.enabled !== false || resolvedSet.holiday_allowance.parameters.source !== 'none'
    || resolvedSet.ss_policy.parameters.employee_rate !== '0.0750' || resolvedSet.ss_policy.parameters.employer_rate !== '0.1425'
    || resolvedSet.ss_policy.parameters.threshold_operator !== 'gte' || Number(resolvedSet.ss_policy.parameters.day_threshold) !== 16
    || resolvedSet.ss_policy.parameters.pot_source !== 'registered_wage'
    || resolvedSet.ss_allocation.parameters.strategy !== 'primary_contract'
    || resolvedSet.ss_allocation.parameters.fallback !== 'earliest_active_contract') {
    throw new HarnessError('DATABASE', `Active resolved CEMO rule parameters differ from the ruling: ${JSON.stringify(resolvedSet)}`)
  }

  const sampleContracts = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('alias',right(p.name_ar,3),'personId',p.id,'jobNumber',p.master_job_number,
      'contractId',ec.id,'jobTitle',jt.name_ar,'isPrimary',ec.is_primary,'attendanceType',ec.attendance_type,
      'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,
      'ssEnrolled',p.ss_enrolled,'registeredWage',coalesce(p.ss_registered_wage::text,'0'))
      ORDER BY p.name_ar,ec.is_primary DESC,ec.created_at),'[]'::json)::text
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id JOIN job_title jt ON jt.id=ec.job_title_id
    WHERE p.name_ar IN ('موظف سمنترا O04','موظف سمنترا O01') AND ec.site_id='${exact(site.id)}'
      AND ec.department_id=(SELECT id FROM department WHERE site_id='${exact(site.id)}' AND name_ar='${exact(departmentName)}')
      AND ec.effective_from=DATE '${startDate}' AND ec.status='active'
  `, 'resolved-rule-sample-contracts')) as Array<Record<string, unknown> & { alias: string; contractId: string; isPrimary: boolean; payRate: string }>
  const o04 = sampleContracts.filter((row) => row.alias === 'O04')
  const o01 = sampleContracts.filter((row) => row.alias === 'O01')
  if (o04.length !== 2 || o01.length !== 1) throw new HarnessError('DATABASE', `Rule-resolution samples need O04's two contracts and O01's one: ${JSON.stringify(sampleContracts)}`)
  const resolvedContractSamples = sampleContracts.map((contract) => ({
    ...contract,
    resolvedRules: Object.fromEntries(Object.entries(resolvedSet).map(([kind, rule]) => [kind, {
      id: rule.id, template: rule.template_code, scopeLevel: rule.scope_level, priority: rule.priority, parameters: rule.parameters,
    }])),
    hourlyRateUsedByPersonalHourly: contract.payRate,
  }))

  const output = {
    database: db,
    client: clientName,
    site: siteName,
    department: departmentName,
    sourceProfile: sourceProfileName,
    siteProfile: { name: profileName, id: profile.id, ruleSetId: profile.rule_set_id, attachedToSite: true },
    actors: { profileCloneAndEditAndApplyAndCompletenessDryRunPreview: 'QA-CEMO05-PAYROLL / scoped payroll accountant', activation: 'U-140 / project manager (only project_manager or super_admin can activate rules in the current permission matrix)' },
    scope: 'Site profile clone and site-targeted يوميات overrides; p0 system rule digest unchanged.',
    rules: {
      payModel: { kind: 'pay_model', template: 'daily_wage · v1', scope: 'site + attendance_type=يوميات', parameters: resolvedSet.pay_model.parameters, formula: 'personal hourly rate × worked hours' },
      overtime: { kind: 'ot_rule', template: 'default · v2', scope: 'site + attendance_type=يوميات', parameters: resolvedSet.ot_rule.parameters, resolvedFormula: 'same_rate ×1.0000; no premium' },
      restDay: { kind: 'rest_day_multiplier', scope: 'site + attendance_type=يوميات', parameters: resolvedSet.rest_day_multiplier.parameters, resolvedFormula: 'disabled; KK has no rest days, including Fridays' },
      restProration: { kind: 'rest_proration', scope: 'site + attendance_type=يوميات', parameters: resolvedSet.rest_proration.parameters, resolvedFormula: 'disabled; weighting none; nominal day 8' },
      publicHolidayMultiplier: { kind: 'ph_multiplier', scope: 'site + attendance_type=يوميات', parameters: resolvedSet.ph_multiplier.parameters, resolvedFormula: 'disabled; no PH days or premium' },
      allowanceProration: { kind: 'allowance_proration', scope: 'CEMO site profile, attendance_type=يوميات', parameters: resolvedSet.allowance_proration.parameters, resolvedFormula: 'closest supported: worked_days ÷ pattern_days; May KK denominator read back as 31; no positive-basic-days or fixed-31 fields' },
      holidayAllowance: { kind: 'holiday_allowance', scope: 'CEMO site profile', parameters: resolvedSet.holiday_allowance.parameters, resolvedFormula: 'disabled / none' },
      socialSecurity: { policy: resolvedSet.ss_policy.parameters, allocation: resolvedSet.ss_allocation.parameters, scope: 'CEMO site profile' },
    },
    sampleContractsResolved: resolvedContractSamples,
    sourceProfileDigestBefore: sourceDigestBefore,
    sourceProfileDigestAfter: digest(sourceProfile.rule_set_id, 'source-profile-digest-after'),
    p0SystemRuleSetId: baselineSystemId,
    p0SystemRuleDigestBefore: baselineSystemDigestBefore,
    p0SystemRuleDigestAfter: baselineSystemDigestAfter,
    activeRuleSet: activeSet,
    unactivatedSiteDrafts,
    activation: activationEvidence,
    activations,
    tax: 'Jordan-2026 brackets are applied separately by seed-tax-workaround.ts as a labelled WORKAROUND.',
  }
  if (output.sourceProfileDigestBefore !== output.sourceProfileDigestAfter || profileDigestAfter !== digest(profile.rule_set_id, 'final-profile-rule-digest')) {
    throw new HarnessError('DATABASE', 'Source or configured profile digest changed unexpectedly after activation.')
  }
  save(output)
  process.stdout.write(`PASS CEMO site payroll rules ${JSON.stringify({ profile: profileName, activeRuleSet: activeSet.id, systemRuleSetUnchanged: true, completeness: activationEvidence })}\n`)
} finally {
  if (activationContext) await closeContext(activationContext)
  await closeContext(payrollContext)
  await browser.close()
}
