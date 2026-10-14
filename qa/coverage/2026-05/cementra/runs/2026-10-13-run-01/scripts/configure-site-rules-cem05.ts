import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const db = 'tajwal_qa_cem05_202605'
const startDate = '2026-05-01'
const endDate = '2026-05-31'
const clientName = 'شركة سمنترا (Cementra)'
const siteName = 'سمنترا — الراجحي'
const departmentName = 'الراجحي'
const sourceProfileName = 'الصيانة — يوميات'
const profileName = 'Cementra payroll — May 2026'
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'Cementra May payroll rules require tajwal_qa_cem05_202605 on ports 3600/4773.')
}

const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cem05-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/stage1-cem05-site-rules.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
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
  if (rows.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate site profile ${name}.`)
  return rows[0] ?? null
}
const siteInfo = (): SiteRow => {
  const raw = query(`
    SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
    FROM site s JOIN client c ON c.id=s.client_id LEFT JOIN site_profile sp ON sp.id=s.profile_id
    JOIN department d ON d.site_id=s.id
    WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND d.name_ar='${exact(departmentName)}'
  `, 'site-info')
  if (!raw) throw new HarnessError('DATABASE_GUARD', 'Cementra May client/site/department was not found.')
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
if (!sourceProfile) throw new HarnessError('DATABASE_GUARD', `Source site profile ${sourceProfileName} was not found.`)
const sourceDigestBefore = digest(sourceProfile.rule_set_id, 'source-profile-digest-before')
const baselineSystemId = query(`SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY created_at,id LIMIT 1`, 'baseline-system-rule-set')
if (!baselineSystemId) throw new HarnessError('DATABASE_GUARD', 'The p0 active system rule set was not found.')
const baselineSystemDigestBefore = digest(baselineSystemId, 'baseline-system-digest-before')

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
let activationContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const payroll = await loginAs(payrollContext, 'U-104', config)
  const site = siteInfo()
  let profile = profileByName(profileName)
  if (!profile) {
    const cloned = await a11.cloneProfile(payroll, {
      profile: sourceProfileName,
      name: profileName,
      note: 'Cementra May 2026 payroll-only site profile: monthly and يوميات rules are attendance-type scoped; no billed work package; do not edit the existing system rule set.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-clone-cem05-site-profile' })
    if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 profile clone returned HTTP ${cloned.status}.`, { status: cloned.status })
    profile = profileByName(profileName)
  }
  if (!profile) throw new HarnessError('DATABASE_GUARD', `A-11 profile ${profileName} was not persisted.`)

  const initial = rulesForSet(profile.rule_set_id, 'profile-rules-before')
  const base = (kind: string, template: string): RuleRow => {
    const rows = initial.filter((rule) => rule.kind === kind && rule.template_code === template && hasPlaceholder(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE_GUARD', `${profileName} expected one profile-base ${kind}/${template} rule; found ${rows.length}.`)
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
    throw new HarnessError('DATABASE_GUARD', 'Classification scalar arrays differ from p0; leaving them untouched and refusing an implicit edit.')
  }

  const editMonthlyRule = async (rule: RuleRow, parameters: Record<string, unknown>, notes: string, evidenceKey?: string) => {
    let result: Awaited<ReturnType<typeof a10.editRule>>
    try {
      result = await a10.editRule(payroll, {
      ruleId: rule.id, kind: rule.kind, template: `${rule.template_code} · v${rule.template_version}`,
      ruleSetId: profile!.rule_set_id, priority: rule.priority,
      targeting: targetsAttendance(rule, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters, notes,
      }, { config, ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey } : {}) })
    } catch (error) {
      const diagnostics = await payroll.locator('body').innerText().catch(() => '')
      const invalid = await payroll.locator('[aria-invalid="true"]').evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute('data-testid'), name: node.getAttribute('name'), value: (node as HTMLInputElement).value,
        label: node.getAttribute('aria-label'),
      }))).catch(() => [])
      await payroll.screenshot({ path: path.join(config.runDir, 'screenshots/stage1-a10-cem05-rule-save-failure.png'), fullPage: true }).catch(() => undefined)
      writeFileSync(path.join(config.runDir, 'data/stage1-cem05-rule-save-failure.json'), `${JSON.stringify({ rule: rule.kind, error: String(error), diagnostics: diagnostics.slice(-12000), invalid }, null, 2)}\n`, { mode: 0o600 })
      throw error
    }
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-10 monthly ${rule.kind} rule returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
    return result
  }
  await editMonthlyRule(payBase, { enabled: true, salary: '290.0000', denominator_hours_per_day: 8 },
    'Cementra May 2026: monthly salary is 290 JOD; salary ÷ (8 × 31 calendar days) = 290/248 JOD/hour.', 'stage1-a10-cem05-monthly-pay-model')
  await editMonthlyRule(otBase, {
    enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
    premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: null,
  }, 'Cementra May 2026: monthly overtime ×1.25 on the monthly basic hourly rate; allowance excluded from OT base.', 'stage1-a10-cem05-monthly-ot')
  await editMonthlyRule(restBase, { enabled: true, multiplier: '1.5000' },
    'Cementra May 2026: monthly Friday rest-day work ×1.5.', 'stage1-a10-cem05-monthly-rest')
  await editMonthlyRule(prorationBase, {
    enabled: true, weighting: 'weekly', nominal_day_hours: 8, min_qualifying_days: 3, partial_week_handling: 'weighted',
  }, 'Cementra May 2026 BR-6a: weekly weighted rest entitlement; minimum three qualifying days; nominal day 8 h.', 'stage1-a10-cem05-monthly-rest-proration')
  await editMonthlyRule(phBase, { enabled: true, multiplier: '1.5000' },
    'Cementra May 2026: monthly public-holiday work ×1.5.', 'stage1-a10-cem05-monthly-ph-multiplier')
  await editMonthlyRule(holidayBase, {
    enabled: true, source: 'roster_hours_of_day', bonus_multiplier: '1.0000', fixed_hours_per_day: 8,
    denial_cutoff: 3, requires_continuity: true,
  }, 'Cementra May 2026: monthly PH allowance at ×1; requires continuity and at least three attended PH days.', 'stage1-a10-cem05-monthly-holiday-allowance')
  await editMonthlyRule(allowanceBase, {
    enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000',
  }, 'Cementra May 2026 closest available: A-10 offers numerator worked_days and denominator pattern_days only; it has no positive-basic-days / fixed 21 or 31 fields. See recorded finding.', 'stage1-a10-cem05-monthly-allowance-proration')

  const upsertDailyRule = async (draft: RuleDraft, kind: string, template: string, evidenceKey?: string) => {
    const matches = rulesForSet(profile!.rule_set_id, `find-${kind}-${template}`)
      .filter((rule) => rule.kind === kind && rule.template_code === template
        && hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
    if (matches.length > 1) throw new HarnessError('DATABASE_GUARD', `Multiple Cementra site-scoped ${kind}/${template}/يوميات rules exist.`)
    const options = evidenceKey ? { config, evidence: 'shot' as const, evidenceKey } : { config }
    return matches.length
      ? a10.editRule(payroll, { ...draft, ruleId: matches[0]!.id }, options)
      : a10.createRule(payroll, draft, options)
  }
  const dailyTargeting = { conditions: [
    { attribute: 'site', operator: 'eq' as const, value: site.id },
    { attribute: 'attendance_type', operator: 'eq' as const, value: 'يوميات' },
  ] }
  const checkSave = (result: { status: number; json?: unknown }, label: string) => {
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }

  const dailyOtParameters = {
    enabled: true, variant: 'same_rate', multiplier: '1.0000', basic_hourly: '1.0000',
    basic_denominator: '1.0000', premium_denominator: '1.0000', premium_flat_hourly: '1.1250',
    ot_base_includes_allowances: false, base_override: null,
  }
  checkSave(await upsertDailyRule({
    kind: 'ot_rule', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: otBase.priority,
    targeting: dailyTargeting, parameters: dailyOtParameters,
    notes: 'Cementra May 2026: daily overtime uses same_rate (×1.0); 9 JOD/day ÷ 8 h = 1.125 JOD/hour.',
  }, 'ot_rule', 'default', 'stage1-a10-cem05-daily-ot-same-rate'), 'A-10 daily same-rate OT')
  const dailyOt = rulesForSet(profile.rule_set_id, 'daily-ot-rule-readback')
    .filter((rule) => rule.kind === 'ot_rule' && rule.template_code === 'default'
      && hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات'))
  if (dailyOt.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected one site-scoped Cementra daily OT rule, found ${dailyOt.length}.`)

  checkSave(await upsertDailyRule({
    kind: 'pay_model', template: 'daily_wage · v1', ruleSetId: profile.rule_set_id, priority: payBase.priority,
    targeting: dailyTargeting,
    parameters: { enabled: true, day_divisor: 8, rate_source: 'fixed_site_rate', fixed_site_rate: '9.0000',
      ratio_numerator: '1.0000', ratio_denominator: '1.0000', days_param: 31, ot_rule_ref: dailyOt[0]!.id },
    notes: 'Cementra May 2026: E-3 rate is 9 JOD/day; fixed_site_rate 9 ÷ day_divisor 8 = 1.125 JOD/hour. SALARY C=290 is not the K rate.',
  }, 'pay_model', 'daily_wage', 'stage1-a10-cem05-daily-pay-model'), 'A-10 daily pay model')
  checkSave(await upsertDailyRule({
    kind: 'rest_day_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id, priority: restBase.priority,
    targeting: dailyTargeting, parameters: { enabled: false, multiplier: '1.0000' },
    notes: 'Cementra May 2026: K has no weekly rest day; rest-day multiplier disabled.',
  }, 'rest_day_multiplier', 'default', 'stage1-a10-cem05-no-daily-rest'), 'A-10 daily rest multiplier')
  checkSave(await upsertDailyRule({
    kind: 'rest_proration', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: prorationBase.priority,
    targeting: dailyTargeting, parameters: { enabled: false, weighting: 'none', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    notes: 'Cementra May 2026: K has no weekly rest; BR-6a rest proration is disabled.',
  }, 'rest_proration', 'default', 'stage1-a10-cem05-no-rest-proration'), 'A-10 daily rest proration')
  checkSave(await upsertDailyRule({
    kind: 'ph_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id, priority: phBase.priority,
    targeting: dailyTargeting, parameters: { enabled: false, multiplier: '1.5000' },
    notes: 'Cementra May 2026: K has no PH premium; if the global calendar overlays PH dates on K, disabled ph_multiplier prevents ×1.5.',
  }, 'ph_multiplier', 'default', 'stage1-a10-cem05-daily-no-ph-premium'), 'A-10 daily PH multiplier')
  checkSave(await upsertDailyRule({
    kind: 'holiday_allowance', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: holidayBase.priority,
    targeting: dailyTargeting,
    parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    notes: 'Cementra May 2026: K is not entitled to a PH allowance.',
  }, 'holiday_allowance', 'default', 'stage1-a10-cem05-daily-no-holiday-allowance'), 'A-10 daily holiday allowance')
  checkSave(await upsertDailyRule({
    kind: 'allowance_proration', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: allowanceBase.priority,
    targeting: dailyTargeting,
    parameters: { enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    notes: 'Cementra May 2026 closest available for K: A-10 only offers worked_days / pattern_days; no positive-basic-days / fixed 31 fields.',
  }, 'allowance_proration', 'default', 'stage1-a10-cem05-daily-allowance-proration'), 'A-10 daily allowance proration')

  const ssPolicySave = await a10.editRule(payroll, {
    ruleId: ssBase.id, kind: 'ss_policy', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: ssBase.priority, targeting: {},
    parameters: { enabled: true, min_distinct_days: 16, mode: 'by_employment_type', day_threshold: 16,
      first_month_threshold: 16, threshold_operator: 'gte', employee_rate: '0.0750', employer_rate: '0.1425',
      pot_source: 'registered_wage' },
    notes: 'Cementra May 2026: daily SS threshold is ≥16 positive attendance dates; enrolled persons use registered wage, employee 7.5%, employer 14.25%. A-10 exposes counted_entitled_states as an untyped text box, so the inherited empty array is preserved without editing it.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cem05-ss-policy' })
  checkSave(ssPolicySave, 'A-10 SS policy')
  const ssAllocationSave = await a10.editRule(payroll, {
    ruleId: ssAllocationBase.id, kind: 'ss_allocation', template: 'default · v2', ruleSetId: profile.rule_set_id,
    priority: ssAllocationBase.priority, targeting: {},
    parameters: { enabled: true, strategy: 'primary_contract', fallback: 'earliest_active_contract' },
    notes: 'Cementra May 2026: SS is allocated once through the primary contract, with earliest active contract fallback.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a10-cem05-ss-allocation-primary' })
  checkSave(ssAllocationSave, 'A-10 SS allocation')

  const edited = rulesForSet(profile.rule_set_id, 'profile-rules-after')
  const unique = (kind: string, template: string, predicate: (rule: RuleRow) => boolean): RuleRow => {
    const rows = edited.filter((rule) => rule.kind === kind && rule.template_code === template && predicate(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE_GUARD', `${profileName} has ${rows.length} ${kind}/${template} rules after A-10.`)
    return rows[0]!
  }
  const monthlyTarget = (rule: RuleRow) => hasPlaceholder(rule) && targetsAttendance(rule, 'شهري')
  const dailyTarget = (rule: RuleRow) => hasSite(rule, site.id) && targetsAttendance(rule, 'يوميات')
  const monthlyRules = {
    pay_model: unique('pay_model', 'monthly', monthlyTarget),
    ot_rule: unique('ot_rule', 'default', monthlyTarget),
    rest_day_multiplier: unique('rest_day_multiplier', 'default', monthlyTarget),
    rest_proration: unique('rest_proration', 'default', monthlyTarget),
    ph_multiplier: unique('ph_multiplier', 'default', monthlyTarget),
    holiday_allowance: unique('holiday_allowance', 'default', monthlyTarget),
    allowance_proration: unique('allowance_proration', 'default', monthlyTarget),
  }
  const dailyRules = {
    pay_model: unique('pay_model', 'daily_wage', dailyTarget),
    ot_rule: unique('ot_rule', 'default', dailyTarget),
    rest_day_multiplier: unique('rest_day_multiplier', 'default', dailyTarget),
    rest_proration: unique('rest_proration', 'default', dailyTarget),
    ph_multiplier: unique('ph_multiplier', 'default', dailyTarget),
    holiday_allowance: unique('holiday_allowance', 'default', dailyTarget),
    allowance_proration: unique('allowance_proration', 'default', dailyTarget),
  }
  const sharedRules = {
    ss_policy: unique('ss_policy', 'default', hasPlaceholder),
    ss_allocation: unique('ss_allocation', 'default', hasPlaceholder),
    qualifying_day: unique('qualifying_day', 'default', hasPlaceholder),
  }
  if (Number(monthlyRules.pay_model.parameters.salary) !== 290
    || Number(monthlyRules.pay_model.parameters.denominator_hours_per_day) !== 8
    || monthlyRules.ot_rule.parameters.variant !== 'multiplier' || monthlyRules.ot_rule.parameters.multiplier !== '1.2500'
    || monthlyRules.rest_day_multiplier.parameters.enabled !== true || monthlyRules.rest_day_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.rest_proration.parameters.enabled !== true || monthlyRules.rest_proration.parameters.weighting !== 'weekly'
    || Number(monthlyRules.rest_proration.parameters.min_qualifying_days) !== 3
    || monthlyRules.ph_multiplier.parameters.enabled !== true || monthlyRules.ph_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.holiday_allowance.parameters.enabled !== true || monthlyRules.holiday_allowance.parameters.source !== 'roster_hours_of_day'
    || Number(monthlyRules.holiday_allowance.parameters.denial_cutoff) !== 3 || monthlyRules.holiday_allowance.parameters.requires_continuity !== true
    || monthlyRules.allowance_proration.parameters.numerator !== 'worked_days' || monthlyRules.allowance_proration.parameters.denominator !== 'pattern_days'
    || Number(monthlyRules.allowance_proration.parameters.rounding_dp) !== 2) {
    throw new HarnessError('DATABASE_GUARD', `Cementra monthly profile parameters differ from the ruling: ${JSON.stringify(monthlyRules)}`)
  }
  if (dailyRules.pay_model.parameters.rate_source !== 'fixed_site_rate' || dailyRules.pay_model.parameters.fixed_site_rate !== '9.0000'
    || Number(dailyRules.pay_model.parameters.day_divisor) !== 8
    || dailyRules.ot_rule.parameters.variant !== 'same_rate' || dailyRules.ot_rule.parameters.multiplier !== '1.0000'
    || dailyRules.rest_day_multiplier.parameters.enabled !== false || dailyRules.rest_proration.parameters.enabled !== false
    || dailyRules.rest_proration.parameters.weighting !== 'none'
    || dailyRules.ph_multiplier.parameters.enabled !== false
    || dailyRules.holiday_allowance.parameters.enabled !== false || dailyRules.holiday_allowance.parameters.source !== 'none'
    || dailyRules.allowance_proration.parameters.numerator !== 'worked_days' || dailyRules.allowance_proration.parameters.denominator !== 'pattern_days'
    || Number(dailyRules.allowance_proration.parameters.rounding_dp) !== 2) {
    throw new HarnessError('DATABASE_GUARD', `Cementra daily profile parameters differ from the ruling: ${JSON.stringify(dailyRules)}`)
  }
  if (sharedRules.ss_policy.parameters.threshold_operator !== 'gte' || Number(sharedRules.ss_policy.parameters.day_threshold) !== 16
    || sharedRules.ss_policy.parameters.employee_rate !== '0.0750' || sharedRules.ss_policy.parameters.employer_rate !== '0.1425'
    || sharedRules.ss_policy.parameters.pot_source !== 'registered_wage'
    || !Array.isArray(sharedRules.ss_policy.parameters.counted_entitled_states) || sharedRules.ss_policy.parameters.counted_entitled_states.length !== 0
    || sharedRules.ss_allocation.parameters.strategy !== 'primary_contract'
    || sharedRules.ss_allocation.parameters.fallback !== 'earliest_active_contract'
    || sharedRules.qualifying_day.parameters.rule !== 'any_basic_hours') {
    throw new HarnessError('DATABASE_GUARD', `Cementra shared SS/qualifying-day parameters differ from the ruling: ${JSON.stringify(sharedRules)}`)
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
  if (systemDigestBeforeApply !== baselineSystemDigestBefore) throw new HarnessError('DATABASE_GUARD', 'The p0 system rule set changed during profile configuration.')
  let candidateSets = loadSiteRuleSets()
  const profileCopyAlreadyApplied = candidateSets.some((ruleSet) => copyMatchesProfile(ruleSet))
  if (!profileCopyAlreadyApplied) {
    const applied = await a11.applyProfileToSite(payroll, {
      profile: profileName,
      site: siteName,
      siteId: site.id,
      reason: 'Apply the site-scoped Cementra May 2026 payroll profile before import; شهري and يوميات contracts are both in this cohort.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-apply-cem05-profile-to-site' })
    if (applied.status < 200 || applied.status >= 300) throw new ProductError('API_NON_2XX', `A-11 CEM05 profile apply returned HTTP ${applied.status}.`, { status: applied.status })
    candidateSets = loadSiteRuleSets()
  }
  const attached = siteInfo()
  if (attached.profile_name !== profileName) throw new HarnessError('DATABASE_GUARD', 'A-11 did not attach the CEM05 profile to the expected site.')
  const matchingSets = candidateSets.filter(copyMatchesProfile).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const siteRuleSet = matchingSets.find((row) => row.status === 'draft') ?? matchingSets.find((row) => row.status === 'active')
  if (!siteRuleSet) throw new HarnessError('DATABASE_GUARD', `A-11 did not leave a CEM05 site copy matching the configured profile; candidate set IDs: ${candidateSets.map((row) => row.id).join(',')}.`)
  const unactivatedSiteDrafts = candidateSets.filter((row) => row.status === 'draft' && row.id !== siteRuleSet.id)
  const activations: Array<Record<string, unknown>> = []
  let activationEvidence: Record<string, unknown>
  if (siteRuleSet.status === 'active') {
    if (siteRuleSet.effective_from !== startDate) throw new HarnessError('DATABASE_GUARD', `Active CEM05 rule set is effective ${siteRuleSet.effective_from}, expected ${startDate}.`)
    const oldDryRunRaw = query(`
      SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
      FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
      WHERE j.rule_set_id='${exact(siteRuleSet.id)}' AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1
    `, 'previous-dry-run')
    if (!oldDryRunRaw) throw new HarnessError('DATABASE_GUARD', 'Active CEM05 rule set has no May dry-run readback.')
    const dryRunReadback = JSON.parse(oldDryRunRaw) as Record<string, unknown>
    if (dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') throw new HarnessError('DATABASE_GUARD', `Previous CEM05 May dry run is incomplete: ${JSON.stringify(dryRunReadback)}`)
    activationEvidence = { status: 'already_active', effectiveFrom: siteRuleSet.effective_from, priorDryRun: dryRunReadback }
    activations.push(activationEvidence)
  } else if (siteRuleSet.status === 'draft') {
    activationContext = await createContext(browser, { config, userId: 'U-140' })
    const rosterOwner = await loginAs(activationContext, 'U-140', config)
    const completeness = await a9.runCompleteness(rosterOwner, { ruleSetId: siteRuleSet.id }, { config, evidence: 'shot', evidenceKey: 'stage1-a12-cem05-completeness' })
    if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned HTTP ${completeness.status}.`, { status: completeness.status, payload: completeness.json })
    const completenessBody = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    if (completenessBody.errorCount !== 0) throw new HarnessError('CONFIGURATION', `A-12 CEM05 reported rule errors: ${JSON.stringify(completenessBody)}`)

    const dryRun = await a9.dryRun(rosterOwner, { ruleSetId: siteRuleSet.id, ruleSet: siteRuleSet.id, period: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cem05-dry-run' })
    if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 CEM05 May dry run returned HTTP ${dryRun.status}.`, { status: dryRun.status, payload: dryRun.json })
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
      throw new HarnessError('CONFIGURATION', `A-9 CEM05 May dry run did not complete: ${JSON.stringify(dryRunReadback)}`)
    }
    const preview = await a9.previewActivation(rosterOwner, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Preview the Cementra May 2026 payroll profile before activation and import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cem05-activation-preview' })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `CEM05 activation preview is blocked: ${JSON.stringify(preview)}`)
    const activated = await a9.activateRuleSet(rosterOwner, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Activate the site-scoped Cementra May 2026 payroll rules before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-cem05-activate' })
    if (activated.status < 200 || activated.status >= 300) throw new ProductError('API_NON_2XX', `A-9 CEM05 activation returned HTTP ${activated.status}.`, { status: activated.status, payload: activated.json })
    activationEvidence = { completeness: completenessBody, dryRun: dryRunReadback, activationPreview: preview, activation: activated }
    activations.push(activationEvidence)
  } else {
    throw new HarnessError('DATABASE_GUARD', `Unexpected CEM05 site rule set status ${siteRuleSet.status}.`)
  }

  const baselineSystemDigestAfter = digest(baselineSystemId, 'baseline-system-digest-after-activation')
  if (baselineSystemDigestAfter !== baselineSystemDigestBefore) throw new HarnessError('DATABASE_GUARD', 'The p0 system rule set changed; CEM05 rules must remain profile/site scoped.')
  const activeSetRaw = query(`
    SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version)::text
    FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' AND rs.effective_from=DATE '${startDate}'
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}'))))
    ORDER BY rs.created_at DESC,rs.id LIMIT 1
  `, 'active-cem05-rule-set')
  if (!activeSetRaw) throw new HarnessError('DATABASE_GUARD', 'No active May system snapshot contains the CEM05 site profile rules.')
  const activeSet = JSON.parse(activeSetRaw) as RuleSetRow
  const activeRules = siteRules(activeSet.id, site.id)
  const resolve = (kind: string, attendance: string | null): RuleRow => {
    let candidates = activeRules.filter((rule) => rule.kind === kind
      && (attendance ? targetsAttendance(rule, attendance) : !hasAttendanceCondition(rule)))
    candidates = candidates.sort((left, right) => right.scope_level - left.scope_level || right.priority - left.priority || left.id.localeCompare(right.id))
    if (!candidates.length) throw new HarnessError('DATABASE_GUARD', `No active site rule resolves for ${kind}/${attendance ?? 'shared'}.`)
    if (candidates.length > 1 && candidates[0]!.scope_level === candidates[1]!.scope_level && candidates[0]!.priority === candidates[1]!.priority) {
      throw new HarnessError('DATABASE_GUARD', `Active ${kind}/${attendance ?? 'shared'} resolution has a top-priority tie: ${JSON.stringify(candidates.slice(0, 2))}`)
    }
    return candidates[0]!
  }
  const resolveAttendance = (attendance: string) => ({
    pay_model: resolve('pay_model', attendance),
    ot_rule: resolve('ot_rule', attendance),
    rest_day_multiplier: resolve('rest_day_multiplier', attendance),
    rest_proration: resolve('rest_proration', attendance),
    ph_multiplier: resolve('ph_multiplier', attendance),
    holiday_allowance: resolve('holiday_allowance', attendance),
    allowance_proration: resolve('allowance_proration', attendance),
  })
  const resolvedMonthly = resolveAttendance('شهري')
  const resolvedDaily = resolveAttendance('يوميات')
  const sharedResolved = {
    ss_policy: resolve('ss_policy', null),
    ss_allocation: resolve('ss_allocation', null),
    qualifying_day: resolve('qualifying_day', null),
  }
  if (resolvedMonthly.pay_model.template_code !== 'monthly' || Number(resolvedMonthly.pay_model.parameters.salary) !== 290
    || Number(resolvedMonthly.pay_model.parameters.denominator_hours_per_day) !== 8
    || resolvedMonthly.ot_rule.parameters.variant !== 'multiplier' || resolvedMonthly.ot_rule.parameters.multiplier !== '1.2500'
    || resolvedMonthly.rest_day_multiplier.parameters.multiplier !== '1.5000'
    || resolvedMonthly.rest_proration.parameters.enabled !== true || resolvedMonthly.rest_proration.parameters.weighting !== 'weekly'
    || Number(resolvedMonthly.rest_proration.parameters.min_qualifying_days) !== 3
    || resolvedMonthly.ph_multiplier.parameters.enabled !== true || resolvedMonthly.ph_multiplier.parameters.multiplier !== '1.5000'
    || resolvedMonthly.holiday_allowance.parameters.enabled !== true || Number(resolvedMonthly.holiday_allowance.parameters.denial_cutoff) !== 3
    || resolvedMonthly.holiday_allowance.parameters.requires_continuity !== true) {
    throw new HarnessError('DATABASE_GUARD', `Active resolved monthly rule parameters differ from the ruling: ${JSON.stringify(resolvedMonthly)}`)
  }
  if (resolvedDaily.pay_model.template_code !== 'daily_wage' || resolvedDaily.pay_model.parameters.rate_source !== 'fixed_site_rate'
    || resolvedDaily.pay_model.parameters.fixed_site_rate !== '9.0000' || Number(resolvedDaily.pay_model.parameters.day_divisor) !== 8
    || resolvedDaily.ot_rule.parameters.variant !== 'same_rate' || resolvedDaily.ot_rule.parameters.multiplier !== '1.0000'
    || resolvedDaily.rest_day_multiplier.parameters.enabled !== false || resolvedDaily.rest_proration.parameters.enabled !== false
    || resolvedDaily.rest_proration.parameters.weighting !== 'none' || resolvedDaily.ph_multiplier.parameters.enabled !== false
    || resolvedDaily.holiday_allowance.parameters.enabled !== false || resolvedDaily.holiday_allowance.parameters.source !== 'none') {
    throw new HarnessError('DATABASE_GUARD', `Active resolved daily rule parameters differ from the ruling: ${JSON.stringify(resolvedDaily)}`)
  }
  for (const set of [resolvedMonthly, resolvedDaily]) {
    if (set.allowance_proration.parameters.enabled !== true || set.allowance_proration.parameters.numerator !== 'worked_days'
      || set.allowance_proration.parameters.denominator !== 'pattern_days' || Number(set.allowance_proration.parameters.rounding_dp) !== 2) {
      throw new HarnessError('DATABASE_GUARD', `Active allowance-proration pair differs from the A-10 offer: ${JSON.stringify(set.allowance_proration)}`)
    }
  }
  if (sharedResolved.ss_policy.parameters.threshold_operator !== 'gte' || Number(sharedResolved.ss_policy.parameters.day_threshold) !== 16
    || sharedResolved.ss_policy.parameters.employee_rate !== '0.0750' || sharedResolved.ss_policy.parameters.employer_rate !== '0.1425'
    || sharedResolved.ss_policy.parameters.pot_source !== 'registered_wage'
    || !Array.isArray(sharedResolved.ss_policy.parameters.counted_entitled_states) || sharedResolved.ss_policy.parameters.counted_entitled_states.length !== 0
    || sharedResolved.ss_allocation.parameters.strategy !== 'primary_contract'
    || sharedResolved.ss_allocation.parameters.fallback !== 'earliest_active_contract'
    || sharedResolved.qualifying_day.parameters.rule !== 'any_basic_hours') {
    throw new HarnessError('DATABASE_GUARD', `Active resolved shared rules differ from the ruling: ${JSON.stringify(sharedResolved)}`)
  }

  const setupMap = JSON.parse(readFileSync(path.join(config.runDir, 'data/setup-map.json'), 'utf8')) as {
    people: Array<{ alias: string; contracts: Array<{ contractKey: string; attendanceType: string; contractStart: string }> }>
  }
  const registeredPeople = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; personId: string }>
  const candidates = setupMap.people.flatMap((person) => person.contracts.map((contract) => ({ alias: person.alias, ...contract })))
  const monthlySource = candidates.find((contract) => contract.attendanceType === 'شهري' && contract.contractStart === startDate)
  const dailySource = candidates.find((contract) => contract.attendanceType === 'يوميات' && contract.contractStart === startDate)
  if (!monthlySource || !dailySource) throw new HarnessError('DATABASE_GUARD', 'Need one full-May monthly and daily contract to verify effective rule resolution.')
  const registeredByAlias = new Map(registeredPeople.map((person) => [person.alias, person]))
  const sampleSources = [monthlySource, dailySource]
  const sampleValues = sampleSources.map((source) => {
    const person = registeredByAlias.get(source.alias)
    if (!person?.jobNumber) throw new HarnessError('DATABASE_GUARD', `Missing job number for rule-resolution sample ${source.alias}.`)
    return `('${exact(source.alias)}','${exact(person.jobNumber)}',DATE '${source.contractStart}')`
  }).join(',')
  const sampleContracts = JSON.parse(query(`
    WITH sample(alias,job_number,effective_from) AS (VALUES ${sampleValues})
    SELECT coalesce(json_agg(json_build_object('alias',sample.alias,'personId',p.id,'jobNumber',p.master_job_number,
      'contractId',ec.id,'jobTitle',jt.name_ar,'isPrimary',ec.is_primary,'attendanceType',ec.attendance_type,
      'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'effectiveFrom',ec.effective_from::text,
      'hireDate',p.hire_date::text,'ssEnrolled',p.ss_enrolled,'registeredWage',coalesce(p.ss_registered_wage::text,'0'))
      ORDER BY sample.alias),'[]'::json)::text
    FROM sample JOIN person p ON p.master_job_number=sample.job_number
    JOIN employment_contract ec ON ec.person_id=p.id AND ec.effective_from=sample.effective_from
    JOIN job_title jt ON jt.id=ec.job_title_id
    WHERE ec.site_id='${exact(site.id)}' AND ec.department_id=(SELECT id FROM department WHERE site_id='${exact(site.id)}' AND name_ar='${exact(departmentName)}') AND ec.status='active'
  `, 'resolved-rule-sample-contracts')) as Array<Record<string, unknown> & { alias: string; contractId: string; attendanceType: string; payRate: string; payRateKind: string }>
  if (sampleContracts.length !== 2 || !sampleContracts.some((row) => row.alias === monthlySource.alias && row.attendanceType === 'شهري')
    || !sampleContracts.some((row) => row.alias === dailySource.alias && row.attendanceType === 'يوميات')) {
    throw new HarnessError('DATABASE_GUARD', `Need one active M and K contract sample, got ${JSON.stringify(sampleContracts)}.`)
  }
  const patternWorkDays = new Map<string, number>()
  for (const sample of sampleContracts) {
    patternWorkDays.set(sample.alias, Number(query(`
      SELECT count(*) FROM rostering_day(ARRAY['${exact(sample.contractId)}']::text[], DATE '${startDate}', DATE '${endDate}')
      WHERE day_kind='work'
    `, `pattern-work-days-${sample.alias}`)))
  }
  const monthlySample = sampleContracts.find((row) => row.attendanceType === 'شهري')!
  const dailySample = sampleContracts.find((row) => row.attendanceType === 'يوميات')!
  const monthlyPatternWorkDays = patternWorkDays.get(monthlySample.alias)!
  const dailyPatternWorkDays = patternWorkDays.get(dailySample.alias)!
  if (monthlyPatternWorkDays !== 21 || ![25, 31].includes(dailyPatternWorkDays)) {
    throw new HarnessError('DATABASE_GUARD', `Rule-sample pattern denominator readback differs from expected May calendar behavior: ${JSON.stringify({ monthly: monthlyPatternWorkDays, daily: dailyPatternWorkDays })}`)
  }
  const ruleSummary = (rule: RuleRow) => ({ id: rule.id, kind: rule.kind, template: rule.template_code, scopeLevel: rule.scope_level, priority: rule.priority, targeting: rule.targeting, parameters: rule.parameters })
  const resolvedContractSamples = sampleContracts.map((contract) => {
    const rules = contract.attendanceType === 'شهري' ? resolvedMonthly : resolvedDaily
    return {
      ...contract,
      resolvedRules: Object.fromEntries(Object.entries({ ...rules, ...sharedResolved }).map(([kind, rule]) => [kind, ruleSummary(rule)])),
      hourlyBase: contract.attendanceType === 'شهري'
        ? { formula: '290 / (8 × 31)', valueJodPerHour: (290 / 248).toFixed(8) }
        : { formula: '9 JOD/day / 8', valueJodPerHour: (9 / 8).toFixed(8) },
      allowancePatternWorkDays: patternWorkDays.get(contract.alias),
    }
  })
  const allowanceProrationFinding = {
    requested: { numerator: 'positive-basic days', monthlyDenominator: 21, dailyDenominator: 31 },
    screen: 'A-10 allowance_proration editor',
    offeredFields: { numerator: ['worked_days'], denominator: ['pattern_days'], rounding_dp: 2, cap_percent: '100.0000' },
    effectiveMayReadback: { monthlyPatternWorkDays, dailyPatternWorkDays },
    finding: dailyPatternWorkDays === 25
      ? 'Global legal-entity holiday calendar converted the six May 25–30 K work days to public_holiday. The allowance denominator reads pattern_day day_kind=work, so K resolves to 25 rather than the requested 31. No attendance-specific holiday-calendar exclusion or fixed 31 denominator is offered. The worked_days numerator is the system formula for days with positive basic seconds.'
      : 'K has 31 pattern work days, so the offered pattern_days denominator matches the requested denominator for this May projection; worked_days is the system formula for days with positive basic seconds.',
  }
  const output = {
    database: db,
    client: clientName,
    site: siteName,
    department: departmentName,
    sourceProfile: sourceProfileName,
    siteProfile: { name: profileName, id: profile.id, ruleSetId: profile.rule_set_id, attachedToSite: true },
    actors: {
      profileCloneAndEdit: 'U-104 / Payroll accountant',
      profileApply: 'U-104 / Payroll accountant',
      completenessDryRunPreviewActivation: 'U-140 / project manager',
    },
    scope: 'Cloned site payroll profile with explicit شهري and يوميات rules, applied through A-11 and activated as a site-targeted snapshot; p0 system rule digest unchanged.',
    rules: {
      monthly: {
        payModel: { kind: 'pay_model', template: 'monthly · v1', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.pay_model.parameters, formula: 'contract monthly rate 290 ÷ (8 × 31) = 290/248 JOD/hour for May 2026' },
        overtime: { kind: 'ot_rule', template: 'default · v2', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.ot_rule.parameters, formula: 'monthly basic hourly rate × 1.25' },
        restDay: { kind: 'rest_day_multiplier', template: 'default · v1', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.rest_day_multiplier.parameters, formula: 'monthly rest-day work × 1.5' },
        restProration: { kind: 'rest_proration', template: 'default · v2', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.rest_proration.parameters, formula: 'weekly BR-6a; min_qualifying_days=3; nominal day 8 h' },
        publicHoliday: { kind: 'ph_multiplier', template: 'default · v1', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.ph_multiplier.parameters, formula: 'monthly PH work ×1.5' },
        holidayAllowance: { kind: 'holiday_allowance', template: 'default · v2', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.holiday_allowance.parameters, formula: 'roster hours ×1.0; requires continuity and 3 attended PH days' },
        allowanceProration: { kind: 'allowance_proration', template: 'default · v2', scope: 'site profile + attendance_type=شهري', parameters: resolvedMonthly.allowance_proration.parameters, formula: 'worked_days ÷ pattern_days; May M sample has 21 pattern work days' },
      },
      daily: {
        payModel: { kind: 'pay_model', template: 'daily_wage · v1', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.pay_model.parameters, formula: 'fixed daily rate 9 ÷ 8 h = 1.125 JOD/hour' },
        overtime: { kind: 'ot_rule', template: 'default · v2', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.ot_rule.parameters, formula: 'same_rate (×1.0); 1.125 JOD/hour' },
        restDay: { kind: 'rest_day_multiplier', template: 'default · v1', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.rest_day_multiplier.parameters, formula: 'disabled; K has no weekly rest day' },
        restProration: { kind: 'rest_proration', template: 'default · v2', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.rest_proration.parameters, formula: 'disabled; no weekly rest' },
        publicHoliday: { kind: 'ph_multiplier', template: 'default · v1', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.ph_multiplier.parameters, formula: 'disabled; no K PH premium even if the global calendar overlays PH day kinds' },
        holidayAllowance: { kind: 'holiday_allowance', template: 'default · v2', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.holiday_allowance.parameters, formula: 'disabled / none' },
        allowanceProration: { kind: 'allowance_proration', template: 'default · v2', scope: 'site profile + attendance_type=يوميات', parameters: resolvedDaily.allowance_proration.parameters, formula: 'worked_days ÷ pattern_days; May K sample readback below' },
      },
      shared: {
        socialSecurityPolicy: { kind: 'ss_policy', template: 'default · v2', scope: 'site profile', parameters: sharedResolved.ss_policy.parameters },
        socialSecurityAllocation: { kind: 'ss_allocation', template: 'default · v2', scope: 'site profile', parameters: sharedResolved.ss_allocation.parameters },
        qualifyingDay: { kind: 'qualifying_day', template: 'default · v1', scope: 'site profile', parameters: sharedResolved.qualifying_day.parameters },
      },
    },
    allowanceProrationFinding,
    sampleContractsResolved: resolvedContractSamples,
    sourceProfileDigestBefore: sourceDigestBefore,
    sourceProfileDigestAfter: digest(sourceProfile.rule_set_id, 'source-profile-digest-after'),
    p0SystemRuleSetId: baselineSystemId,
    p0SystemRuleDigestBefore: baselineSystemDigestBefore,
    p0SystemRuleDigestAfter: baselineSystemDigestAfter,
    activeRuleSet: activeSet,
    unactivatedSiteDrafts,
    completenessDryRunPreviewActivation: activationEvidence,
    activations,
    tax: 'Jordan-2026 brackets are applied separately by seed-tax-workaround.ts as a labelled WORKAROUND.',
    commercialScope: 'Payroll only. No work package, A-4 sale rate, invoice evidence, or A-8 billing recognition was created.',
  }
  if (output.sourceProfileDigestBefore !== output.sourceProfileDigestAfter || profileDigestAfter !== digest(profile.rule_set_id, 'final-profile-rule-digest')) {
    throw new HarnessError('DATABASE_GUARD', 'Source or configured profile digest changed unexpectedly after activation.')
  }
  save(output)
  process.stdout.write(`PASS CEM05 site payroll rules ${JSON.stringify({ profile: profileName, activeRuleSet: activeSet.id, systemRuleSetUnchanged: true, completeness: activationEvidence })}\n`)
} finally {
  if (activationContext) await closeContext(activationContext)
  await closeContext(payrollContext)
  await browser.close()
}
