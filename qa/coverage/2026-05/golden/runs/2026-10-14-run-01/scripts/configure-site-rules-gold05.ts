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
const db = 'tajwal_qa_gold05_202605'
const startDate = '2026-05-01'
const clientName = 'شركة المثلث الذهبي'
const siteName = 'موقع المثلث الذهبي — غير مسمى'
const departmentName = 'عام'
const sourceProfileName = 'المثلث الذهبي — يوميات'
const profileName = 'Golden May payroll — May 2026 QA-GOLD05-PAYROLL'
const payrollLogin = 'QA-GOLD05-PAYROLL'
const activationLogin = 'U-140'
const expectedHours = { D01: 168, D05: 160, D04: 240, D11: 324 } as const
if (config.expectedDb !== db || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'Golden May payroll rules require tajwal_qa_gold05_202605 on ports 3630/4803.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `gold05-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/stage1-gold05-site-rules.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

type RuleRow = {
  id: string; kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>
  parameters: Record<string, unknown>; notes: string | null; template_code: string; template_version: number
}
type ProfileRow = { id: string; name_ar: string; rule_set_id: string }
type SiteRow = { id: string; legal_entity_id: string; name_ar: string; profile_id: string | null; profile_name: string | null; profile_rule_set_id: string | null }
type RuleSetRow = { id: string; name: string; status: string; effective_from: string | null; version: number; created_at: string }

const rulesForSet = (ruleSetId: string, name: string): RuleRow[] => JSON.parse(query(`
  SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
    'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
    ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
  FROM rule r JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.rule_set_id=${quote(ruleSetId)} AND r.archived_at IS NULL
`, name)) as RuleRow[]
const siteInfo = (): SiteRow => {
  const raw = query(`
    SELECT json_build_object('id',s.id,'legal_entity_id',s.legal_entity_id,'name_ar',s.name_ar,
      'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
    FROM site s JOIN client c ON c.id=s.client_id LEFT JOIN site_profile sp ON sp.id=s.profile_id
    JOIN department d ON d.site_id=s.id
    WHERE c.name_ar=${quote(clientName)} AND s.name_ar=${quote(siteName)} AND d.name_ar=${quote(departmentName)}
  `, 'site-info')
  if (!raw) throw new HarnessError('DATABASE', 'Golden May client/site/department was not found.')
  return JSON.parse(raw) as SiteRow
}
const profileByName = (name: string, legalEntityId: string): ProfileRow | null => {
  const rows = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',sp.id,'name_ar',sp.name_ar,'rule_set_id',sp.rule_set_id)),'[]'::json)::text
    FROM site_profile sp WHERE sp.name_ar=${quote(name)} AND sp.legal_entity_id=${quote(legalEntityId)}
  `, `profile-${name}`)) as ProfileRow[]
  if (rows.length > 1) throw new HarnessError('DATABASE', `Duplicate site profile ${name} in the Golden legal entity.`)
  return rows[0] ?? null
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
  kind: rule.kind, priority: rule.priority, scope_level: rule.scope_level, template_code: rule.template_code,
  template_version: rule.template_version,
  targeting: profileSource ? retargetForSite(rule.targeting, siteId) : rule.targeting,
  parameters: rule.parameters, notes: rule.notes,
})).sort().join('\n')
const digest = (ruleSetId: string, name: string) => query(`
  SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,E'\\n' ORDER BY r.kind,r.priority,r.id),''))
  FROM rule r WHERE r.rule_set_id=${quote(ruleSetId)} AND r.archived_at IS NULL
`, name)
const siteRules = (ruleSetId: string, siteId: string): RuleRow[] => rulesForSet(ruleSetId, `site-targeted-rules-${siteId}`).filter((rule) => hasSite(rule, siteId))

const site = siteInfo()
const legalEntity = JSON.parse(query(`SELECT json_build_object('code',code,'name',name_ar,'isDefault',is_default,'status',status)::text
  FROM legal_entity WHERE id=${quote(site.legal_entity_id)}`, 'entity-guard')) as { code: string; name: string; isDefault: boolean; status: string }
if (!legalEntity.isDefault || legalEntity.status !== 'active' || legalEntity.code !== 'TAJWAL') {
  throw new HarnessError('DATABASE', `Golden payroll rules must be scoped to p0's active default TAJWAL employing entity; got ${JSON.stringify(legalEntity)}.`)
}
const sourceProfile = profileByName(sourceProfileName, site.legal_entity_id)
if (!sourceProfile) throw new HarnessError('DATABASE', `Golden source profile ${sourceProfileName} was not found in the Golden legal entity.`)
const sourceDigestBefore = digest(sourceProfile.rule_set_id, 'source-profile-digest-before')
const baselineSystemId = query(`SELECT id FROM rule_set WHERE legal_entity_id=${quote(site.legal_entity_id)} AND kind='system' AND status='active' ORDER BY created_at,id LIMIT 1`, 'baseline-system-rule-set')
if (!baselineSystemId) throw new HarnessError('DATABASE', 'The Golden legal entity active system rule set was not found.')
const baselineSystemDigestBefore = digest(baselineSystemId, 'baseline-system-digest-before')

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
let activationContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  let profile = profileByName(profileName, site.legal_entity_id)
  if (!profile) {
    const cloned = await a11.cloneProfile(payroll, {
      profile: sourceProfileName, name: profileName,
      note: 'Golden May 2026 payroll-only site profile: explicit M, شفتات, and يوميات rules for this client/site; no billed work package; the p0/system rule set remains unchanged.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-clone-gold05-site-profile' })
    if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 Golden profile clone returned HTTP ${cloned.status}.`, { status: cloned.status, payload: cloned.json })
    profile = profileByName(profileName, site.legal_entity_id)
  }
  if (!profile) throw new HarnessError('DATABASE', `A-11 profile ${profileName} was not persisted.`)

  const initial = rulesForSet(profile.rule_set_id, 'profile-rules-before')
  const base = (kind: string, template: string): RuleRow => {
    const rows = initial.filter((rule) => rule.kind === kind && rule.template_code === template && hasPlaceholder(rule) && !hasAttendanceCondition(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `${profileName} needs one unscoped profile base ${kind}/${template}; found ${rows.length}.`)
    return rows[0]!
  }
  const monthlyBases = {
    pay_model: base('pay_model', 'monthly'), ot_rule: base('ot_rule', 'default'),
    rest_day_multiplier: base('rest_day_multiplier', 'default'), rest_proration: base('rest_proration', 'default'),
    ph_multiplier: base('ph_multiplier', 'default'), holiday_allowance: base('holiday_allowance', 'default'),
    allowance_proration: base('allowance_proration', 'default'),
  }
  base('ss_policy', 'default')
  base('ss_allocation', 'default')
  base('qualifying_day', 'default')
  const classificationBase = base('classification_source', 'default')
  if (JSON.stringify(classificationBase.parameters.weekday_as_holiday) !== '[]' || JSON.stringify(classificationBase.parameters.date_overrides) !== '[]') {
    throw new HarnessError('DATABASE', 'Classification scalar arrays differ from the p0 Golden profile; leaving them untouched and refusing an implicit edit.')
  }

  const saveRule = (result: { status: number; json?: unknown }, label: string) => {
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }
  const editMonthlyRule = async (rule: RuleRow, parameters: Record<string, unknown>, notes: string, evidenceKey?: string) => {
    try {
      const result = await a10.editRule(payroll, {
        ruleId: rule.id, kind: rule.kind, template: `${rule.template_code} · v${rule.template_version}`,
        ruleSetId: profile!.rule_set_id, priority: rule.priority,
        targeting: targetsAttendance(rule, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
        parameters, notes,
      }, { config, ...(evidenceKey ? { evidence: 'shot' as const, evidenceKey } : {}) })
      saveRule(result, `A-10 شهري ${rule.kind}`)
      return result
    } catch (error) {
      const diagnostics = await payroll.locator('body').innerText().catch(() => '')
      const invalid = await payroll.locator('[aria-invalid="true"]').evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute('data-testid'), name: node.getAttribute('name'), value: (node as HTMLInputElement).value,
        label: node.getAttribute('aria-label'),
      }))).catch(() => [])
      writeFileSync(path.join(config.runDir, 'data/stage1-gold05-rule-save-failure.json'), `${JSON.stringify({ rule: rule.kind, error: String(error), diagnostics: diagnostics.slice(-12000), invalid }, null, 2)}\n`, { mode: 0o600 })
      throw error
    }
  }
  await editMonthlyRule(monthlyBases.pay_model, { enabled: true, salary: '500.0000', denominator_hours_per_day: 8 },
    'Golden May 2026 M (PD-364): rule uses monthly pay_model; contract C ÷ (8 × 31 calendar days) = C/248 JOD/hour. The saved salary is a template value; actual C comes from each E-3 contract.',
    'stage1-a10-gold05-monthly-pay-model')
  await editMonthlyRule(monthlyBases.ot_rule, {
    enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
    premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: null,
  }, 'Golden May 2026 M overtime = C/248 × 1.25; no Golden 290 override applies to M.', 'stage1-a10-gold05-monthly-ot')
  await editMonthlyRule(monthlyBases.rest_day_multiplier, { enabled: true, multiplier: '1.5000' },
    'Golden May 2026 M Friday/rest-day work ×1.5.', 'stage1-a10-gold05-monthly-rest')
  await editMonthlyRule(monthlyBases.rest_proration, {
    enabled: true, weighting: 'monthly', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted',
  }, 'Golden May 2026 M BR-6a monthly completion rest, nominal day 8 h. Annual and sick leave types and approved leave entries are marked count-toward-rest per FR-FRI-12.',
  'stage1-a10-gold05-monthly-rest-proration')
  await editMonthlyRule(monthlyBases.ph_multiplier, { enabled: true, multiplier: '1.5000' },
    'Golden May 2026 M public-holiday work ×1.5.', 'stage1-a10-gold05-monthly-ph')
  await editMonthlyRule(monthlyBases.holiday_allowance, {
    enabled: true, source: 'roster_hours_of_day', bonus_multiplier: '1.0000', fixed_hours_per_day: 8,
    denial_cutoff: 0, requires_continuity: true,
  }, 'Golden May 2026 M holiday allowance equals roster hours for that day; continuity required; denial_cutoff=0.',
  'stage1-a10-gold05-monthly-holiday-allowance')
  await editMonthlyRule(monthlyBases.allowance_proration, {
    enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000',
  }, 'A-10 nearest available allowance proration: worked_days / pattern_days, 2 dp, 100% cap. The editor has no positive-basic-days numerator or fixed workday denominator. Golden has no allowance inputs, so this does not price an allowance in this run.',
  'stage1-a10-gold05-monthly-allowance-proration')

  const targetingFor = (attendance: string) => ({ conditions: [
    { attribute: 'site', operator: 'eq' as const, value: site.id },
    { attribute: 'attendance_type', operator: 'eq' as const, value: attendance },
  ] })
  const upsertAttendanceRule = async (attendance: string, draft: RuleDraft, kind: string, template: string, evidenceKey?: string) => {
    const matches = rulesForSet(profile!.rule_set_id, `find-${attendance}-${kind}-${template}`)
      .filter((rule) => rule.kind === kind && rule.template_code === template && hasSite(rule, site.id) && targetsAttendance(rule, attendance))
    if (matches.length > 1) throw new HarnessError('DATABASE', `Multiple Golden ${attendance} ${kind}/${template} rules exist.`)
    const options = evidenceKey ? { config, evidence: 'shot' as const, evidenceKey } : { config }
    const result = matches.length ? await a10.editRule(payroll, { ...draft, ruleId: matches[0]!.id }, options) : await a10.createRule(payroll, draft, options)
    saveRule(result, `A-10 ${attendance} ${kind}`)
    return result
  }
  const sharedParameters = (priority: number, attendance: string) => ({ ruleSetId: profile!.rule_set_id, priority, targeting: targetingFor(attendance) })
  const shift = 'شفتات'
  await upsertAttendanceRule(shift, {
    kind: 'pay_model', template: 'shifts · v1', ...sharedParameters(monthlyBases.pay_model.priority, shift),
    parameters: { enabled: true, premium_denominator_source: 'basic', premium_denominator_hours: '0.0000' },
    notes: 'Golden May 2026 S1/S2: shifts basic hours × contract C ÷ that assigned pattern required hours; premiums use that same C/required denominator (PD-383).',
  }, 'pay_model', 'shifts', 'stage1-a10-gold05-shifts-pay-model')
  await upsertAttendanceRule(shift, {
    kind: 'ot_rule', template: 'default · v2', ...sharedParameters(monthlyBases.ot_rule.priority, shift),
    parameters: { enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
      premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: null },
    notes: 'Golden May 2026 S1/S2 overtime = C ÷ assigned required hours × 1.25; no Golden 290 override.',
  }, 'ot_rule', 'default', 'stage1-a10-gold05-shifts-ot')
  await upsertAttendanceRule(shift, {
    kind: 'rest_day_multiplier', template: 'default · v1', ...sharedParameters(monthlyBases.rest_day_multiplier.priority, shift),
    parameters: { enabled: true, multiplier: '1.2500' }, notes: 'Golden May 2026 PD-428: S1/S2 off-pattern rest-day work ×1.25 on C/required.',
  }, 'rest_day_multiplier', 'default', 'stage1-a10-gold05-shifts-rest')
  await upsertAttendanceRule(shift, {
    kind: 'rest_proration', template: 'default · v2', ...sharedParameters(monthlyBases.rest_proration.priority, shift),
    parameters: { enabled: false, weighting: 'none', nominal_day_hours: 16, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    notes: 'Golden May 2026 S1/S2: no rest entitlement proration.',
  }, 'rest_proration', 'default', 'stage1-a10-gold05-shifts-rest-proration')
  await upsertAttendanceRule(shift, {
    kind: 'ph_multiplier', template: 'default · v1', ...sharedParameters(monthlyBases.ph_multiplier.priority, shift),
    parameters: { enabled: true, multiplier: '1.5000' }, notes: 'Golden May 2026 PD-383: S1/S2 public-holiday work ×1.5 on C/required.',
  }, 'ph_multiplier', 'default', 'stage1-a10-gold05-shifts-ph')
  await upsertAttendanceRule(shift, {
    kind: 'holiday_allowance', template: 'default · v2', ...sharedParameters(monthlyBases.holiday_allowance.priority, shift),
    parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    notes: 'Golden May 2026 S1/S2 receive no unworked-public-holiday allowance.',
  }, 'holiday_allowance', 'default', 'stage1-a10-gold05-shifts-no-holiday-allowance')
  await upsertAttendanceRule(shift, {
    kind: 'allowance_proration', template: 'default · v2', ...sharedParameters(monthlyBases.allowance_proration.priority, shift),
    parameters: { enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    notes: 'A-10 nearest available allowance proration is worked_days / pattern_days (2 dp, cap 100%); no positive-basic-days or fixed workday field. No allowances are assigned to Golden contracts.',
  }, 'allowance_proration', 'default', 'stage1-a10-gold05-shifts-allowance-proration')

  const daily = 'يوميات'
  await upsertAttendanceRule(daily, {
    kind: 'ot_rule', template: 'default · v2', ...sharedParameters(monthlyBases.ot_rule.priority, daily),
    parameters: { enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
      premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: '290.0000' },
    notes: 'Golden May 2026 K overtime base override 290 (Cementra May method): OT hours × (290 ÷ (8 × 31)) × 1.25 = hours × (290/248) × 1.25.',
  }, 'ot_rule', 'default', 'stage1-a10-gold05-daily-ot-290')
  const dailyOtRule = rulesForSet(profile.rule_set_id, 'daily-ot-rule-readback')
    .filter((rule) => rule.kind === 'ot_rule' && rule.template_code === 'default' && hasSite(rule, site.id) && targetsAttendance(rule, daily))
  if (dailyOtRule.length !== 1) throw new HarnessError('DATABASE', `Golden K needs one scoped A-10 daily OT rule; found ${dailyOtRule.length}.`)
  await upsertAttendanceRule(daily, {
    kind: 'pay_model', template: 'daily_wage · v1', ...sharedParameters(monthlyBases.pay_model.priority, daily),
    parameters: { enabled: true, day_divisor: 12, rate_source: 'salary_div_days', fixed_site_rate: '1.0000',
      ratio_numerator: '1.0000', ratio_denominator: '1.0000', days_param: 27, ot_rule_ref: dailyOtRule[0]!.id },
    notes: 'Golden May 2026 K: E-3 C=450; daily_wage salary_div_days stores C ÷ 27 days ÷ 12 hours = 1.388888… JOD/hour; exact basic = worked hours ÷ 12 × C ÷ 27.',
  }, 'pay_model', 'daily_wage', 'stage1-a10-gold05-daily-pay-model')
  await upsertAttendanceRule(daily, {
    kind: 'rest_day_multiplier', template: 'default · v1', ...sharedParameters(monthlyBases.rest_day_multiplier.priority, daily),
    parameters: { enabled: true, multiplier: '1.0000' },
    notes: 'Golden May 2026 PD-438: K rest-day work uses the plain personal rate ×1.0. G-54 workbook flat 1 JOD/hour is not representable as a flat hourly field here; A-10 offers a multiplier, and the current ×1.0 rule preserves the personal C/324 hourly rate.',
  }, 'rest_day_multiplier', 'default', 'stage1-a10-gold05-daily-rest')
  await upsertAttendanceRule(daily, {
    kind: 'rest_proration', template: 'default · v2', ...sharedParameters(monthlyBases.rest_proration.priority, daily),
    parameters: { enabled: false, weighting: 'none', nominal_day_hours: 12, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    notes: 'Golden May 2026 K: no weekly rest entitlement/proration; nominal workday 12 hours.',
  }, 'rest_proration', 'default', 'stage1-a10-gold05-daily-rest-proration')
  await upsertAttendanceRule(daily, {
    kind: 'ph_multiplier', template: 'default · v1', ...sharedParameters(monthlyBases.ph_multiplier.priority, daily),
    parameters: { enabled: false, multiplier: '1.5000' },
    notes: 'Golden May 2026: K keeps the legal-entity A-8 public-holiday day-class overlay on work dates 25, 26, 28, 30 (G-64); daily PH premium remains disabled.',
  }, 'ph_multiplier', 'default', 'stage1-a10-gold05-daily-no-ph-premium')
  await upsertAttendanceRule(daily, {
    kind: 'holiday_allowance', template: 'default · v2', ...sharedParameters(monthlyBases.holiday_allowance.priority, daily),
    parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    notes: 'Golden May 2026 K receives no holiday allowance.',
  }, 'holiday_allowance', 'default', 'stage1-a10-gold05-daily-no-holiday-allowance')
  await upsertAttendanceRule(daily, {
    kind: 'allowance_proration', template: 'default · v2', ...sharedParameters(monthlyBases.allowance_proration.priority, daily),
    parameters: { enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    notes: 'A-10 nearest available allowance proration is worked_days / pattern_days (2 dp, cap 100%); no positive-basic-days or fixed workday field. No allowances are assigned to Golden contracts.',
  }, 'allowance_proration', 'default', 'stage1-a10-gold05-daily-allowance-proration')

  const edited = rulesForSet(profile.rule_set_id, 'profile-rules-after')
  const unique = (kind: string, template: string, predicate: (rule: RuleRow) => boolean): RuleRow => {
    const rows = edited.filter((rule) => rule.kind === kind && rule.template_code === template && predicate(rule))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `${profileName} has ${rows.length} ${kind}/${template} rules after A-10.`)
    return rows[0]!
  }
  const profileMonthly = (rule: RuleRow) => hasPlaceholder(rule) && targetsAttendance(rule, 'شهري')
  const siteAttendance = (attendance: string) => (rule: RuleRow) => hasSite(rule, site.id) && targetsAttendance(rule, attendance)
  const monthlyRules = {
    pay_model: unique('pay_model', 'monthly', profileMonthly), ot_rule: unique('ot_rule', 'default', profileMonthly),
    rest_day_multiplier: unique('rest_day_multiplier', 'default', profileMonthly), rest_proration: unique('rest_proration', 'default', profileMonthly),
    ph_multiplier: unique('ph_multiplier', 'default', profileMonthly), holiday_allowance: unique('holiday_allowance', 'default', profileMonthly),
    allowance_proration: unique('allowance_proration', 'default', profileMonthly),
  }
  const shiftRules = {
    pay_model: unique('pay_model', 'shifts', siteAttendance(shift)), ot_rule: unique('ot_rule', 'default', siteAttendance(shift)),
    rest_day_multiplier: unique('rest_day_multiplier', 'default', siteAttendance(shift)), rest_proration: unique('rest_proration', 'default', siteAttendance(shift)),
    ph_multiplier: unique('ph_multiplier', 'default', siteAttendance(shift)), holiday_allowance: unique('holiday_allowance', 'default', siteAttendance(shift)),
    allowance_proration: unique('allowance_proration', 'default', siteAttendance(shift)),
  }
  const dailyRules = {
    pay_model: unique('pay_model', 'daily_wage', siteAttendance(daily)), ot_rule: unique('ot_rule', 'default', siteAttendance(daily)),
    rest_day_multiplier: unique('rest_day_multiplier', 'default', siteAttendance(daily)), rest_proration: unique('rest_proration', 'default', siteAttendance(daily)),
    ph_multiplier: unique('ph_multiplier', 'default', siteAttendance(daily)), holiday_allowance: unique('holiday_allowance', 'default', siteAttendance(daily)),
    allowance_proration: unique('allowance_proration', 'default', siteAttendance(daily)),
  }
  if (monthlyRules.pay_model.parameters.enabled !== true || Number(monthlyRules.pay_model.parameters.denominator_hours_per_day) !== 8
    || monthlyRules.ot_rule.parameters.multiplier !== '1.2500' || monthlyRules.ot_rule.parameters.base_override !== null
    || monthlyRules.rest_day_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.rest_proration.parameters.enabled !== true || monthlyRules.rest_proration.parameters.weighting !== 'monthly'
    || Number(monthlyRules.rest_proration.parameters.nominal_day_hours) !== 8
    || monthlyRules.ph_multiplier.parameters.enabled !== true || monthlyRules.ph_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.holiday_allowance.parameters.enabled !== true || monthlyRules.holiday_allowance.parameters.source !== 'roster_hours_of_day'
    || Number(monthlyRules.holiday_allowance.parameters.denial_cutoff) !== 0 || monthlyRules.holiday_allowance.parameters.requires_continuity !== true) {
    throw new HarnessError('DATABASE', `Golden M profile rules differ from the ruling: ${JSON.stringify(monthlyRules)}`)
  }
  if (shiftRules.pay_model.parameters.enabled !== true || shiftRules.pay_model.parameters.premium_denominator_source !== 'basic'
    || shiftRules.ot_rule.parameters.multiplier !== '1.2500' || shiftRules.ot_rule.parameters.base_override !== null
    || shiftRules.rest_day_multiplier.parameters.multiplier !== '1.2500' || shiftRules.rest_proration.parameters.enabled !== false
    || shiftRules.rest_proration.parameters.weighting !== 'none' || shiftRules.ph_multiplier.parameters.enabled !== true
    || shiftRules.ph_multiplier.parameters.multiplier !== '1.5000' || shiftRules.holiday_allowance.parameters.enabled !== false) {
    throw new HarnessError('DATABASE', `Golden S1/S2 profile rules differ from the ruling: ${JSON.stringify(shiftRules)}`)
  }
  if (dailyRules.pay_model.parameters.rate_source !== 'salary_div_days' || Number(dailyRules.pay_model.parameters.day_divisor) !== 12
    || Number(dailyRules.pay_model.parameters.days_param) !== 27 || dailyRules.ot_rule.parameters.multiplier !== '1.2500'
    || dailyRules.ot_rule.parameters.base_override !== '290.0000' || dailyRules.rest_day_multiplier.parameters.multiplier !== '1.0000'
    || dailyRules.rest_proration.parameters.enabled !== false || dailyRules.rest_proration.parameters.weighting !== 'none'
    || dailyRules.ph_multiplier.parameters.enabled !== false || dailyRules.holiday_allowance.parameters.enabled !== false) {
    throw new HarnessError('DATABASE', `Golden K rules differ from the ruling: ${JSON.stringify(dailyRules)}`)
  }

  const profileDigestAfter = digest(profile.rule_set_id, 'configured-profile-digest-after')
  const expectedSiteCopySignature = rulePayloadSignature(edited, site.id, true)
  const loadSiteRuleSets = () => JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,
      'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)
      ORDER BY rs.created_at DESC,rs.id DESC),'[]'::json)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status IN ('draft','active')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
  `, 'site-rule-set-candidates')) as RuleSetRow[]
  const copyMatchesProfile = (ruleSet: RuleSetRow) => {
    const copiedRows = rulesForSet(ruleSet.id, `profile-copy-${ruleSet.id}`).filter((rule) => hasSite(rule, site.id))
    return rulePayloadSignature(copiedRows, site.id, false) === expectedSiteCopySignature
  }

  if (digest(baselineSystemId, 'system-digest-before-apply') !== baselineSystemDigestBefore) {
    throw new HarnessError('DATABASE', 'Golden system rule set changed during site-profile configuration.')
  }
  let candidateSets = loadSiteRuleSets()
  const profileAlreadyAttached = siteInfo().profile_id === profile.id
  const profileCopyAlreadyApplied = profileAlreadyAttached && candidateSets.some(copyMatchesProfile)
  if (!profileCopyAlreadyApplied) {
    const applied = await a11.applyProfileToSite(payroll, {
      profile: profileName, profileId: profile.id, site: siteName, siteId: site.id,
      reason: 'Apply Golden May 2026 M, S1/S2 and K payroll rules before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-apply-gold05-profile-to-site' })
    saveRule(applied, 'A-11 GOLD05 profile apply')
    candidateSets = loadSiteRuleSets()
  }
  if (siteInfo().profile_name !== profileName) throw new HarnessError('DATABASE', 'A-11 did not attach the Golden profile to the target site.')
  const matchingSets = candidateSets.filter(copyMatchesProfile).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const siteRuleSet = matchingSets.find((row) => row.status === 'draft') ?? matchingSets.find((row) => row.status === 'active')
  if (!siteRuleSet) throw new HarnessError('DATABASE', `No Golden site rule-set copy matches the configured profile; candidates=${JSON.stringify(candidateSets)}.`)
  const unactivatedSiteDrafts = candidateSets.filter((row) => row.status === 'draft' && row.id !== siteRuleSet.id)
  let activationEvidence: Record<string, unknown>
  if (siteRuleSet.status === 'active') {
    if (siteRuleSet.effective_from !== startDate) throw new HarnessError('DATABASE', `Active Golden rule set effective ${siteRuleSet.effective_from}; expected ${startDate}.`)
    const prior = query(`SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
      FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${quote(siteRuleSet.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, 'prior-dry-run')
    if (!prior) throw new HarnessError('DATABASE', 'Active Golden rule set has no May dry-run evidence.')
    const previous = JSON.parse(prior) as Record<string, unknown>
    if (previous.status !== 'complete' || previous.report_status !== 'complete') throw new HarnessError('DATABASE', `Prior Golden May dry run is incomplete: ${JSON.stringify(previous)}`)
    activationEvidence = { status: 'already_active', effectiveFrom: siteRuleSet.effective_from, priorDryRun: previous }
  } else if (siteRuleSet.status === 'draft') {
    activationContext = await createContext(browser, { config, userId: activationLogin })
    const projectManager = await loginAs(activationContext, activationLogin, config)
    const completeness = await a9.runCompleteness(projectManager, { ruleSetId: siteRuleSet.id }, { config, evidence: 'shot', evidenceKey: 'stage1-a12-gold05-completeness' })
    saveRule(completeness, 'A-12 Golden completeness')
    const completenessBody = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    if (completenessBody.errorCount !== 0) throw new HarnessError('CONFIGURATION', `A-12 Golden rule errors: ${JSON.stringify(completenessBody)}`)
    const dryRun = await a9.dryRun(projectManager, { ruleSetId: siteRuleSet.id, ruleSet: siteRuleSet.id, period: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-gold05-dry-run' })
    saveRule(dryRun, 'A-9 Golden dry run')
    let dryRunReadback: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${quote(siteRuleSet.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `dry-run-${attempt + 1}`)
      if (raw) {
        dryRunReadback = JSON.parse(raw) as Record<string, unknown>
        if (dryRunReadback.status === 'complete' || dryRunReadback.status === 'failed') break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') {
      throw new HarnessError('CONFIGURATION', `Golden May A-9 dry run did not complete: ${JSON.stringify(dryRunReadback)}`)
    }
    const preview = await a9.previewActivation(projectManager, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Preview Golden May 2026 payroll rule activation before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-gold05-activation-preview' })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `Golden rule activation preview is blocked: ${JSON.stringify(preview)}`)
    const activated = await a9.activateRuleSet(projectManager, {
      ruleSet: siteRuleSet.id, ruleSetId: siteRuleSet.id, effectiveFrom: startDate,
      reason: 'Activate Golden May 2026 site-scoped payroll rules before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-gold05-activate' })
    saveRule(activated, 'A-9 Golden activation')
    activationEvidence = { completeness: completenessBody, dryRun: dryRunReadback, activationPreview: preview, activation: activated }
  } else {
    throw new HarnessError('DATABASE', `Unexpected Golden site rule-set status ${siteRuleSet.status}.`)
  }

  const baselineSystemDigestAfter = digest(baselineSystemId, 'system-digest-after-activation')
  if (baselineSystemDigestAfter !== baselineSystemDigestBefore) throw new HarnessError('DATABASE', 'Golden system rule set changed; GOLD05 changes must remain profile/site scoped.')
  const activeSetRaw = query(`SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status='active' AND rs.effective_from=DATE '${startDate}'
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
    ORDER BY rs.created_at DESC,rs.id LIMIT 1`, 'active-gold05-rule-set')
  if (!activeSetRaw) throw new HarnessError('DATABASE', 'No active May system snapshot contains the Golden site rules.')
  const activeSet = JSON.parse(activeSetRaw) as RuleSetRow
  const activeRules = siteRules(activeSet.id, site.id)
  const resolve = (kind: string, attendance: string | null): RuleRow => {
    const candidates = activeRules.filter((rule) => rule.kind === kind && (attendance ? targetsAttendance(rule, attendance) : !hasAttendanceCondition(rule)))
      .sort((left, right) => right.scope_level - left.scope_level || right.priority - left.priority || left.id.localeCompare(right.id))
    if (!candidates.length) throw new HarnessError('DATABASE', `No active Golden site rule resolves for ${kind}/${attendance ?? 'shared'}.`)
    if (candidates.length > 1 && candidates[0]!.scope_level === candidates[1]!.scope_level && candidates[0]!.priority === candidates[1]!.priority) {
      throw new HarnessError('DATABASE', `Active Golden ${kind}/${attendance ?? 'shared'} resolution has a priority tie: ${JSON.stringify(candidates.slice(0, 2))}`)
    }
    return candidates[0]!
  }
  const resolveAttendance = (attendance: string) => ({
    pay_model: resolve('pay_model', attendance), ot_rule: resolve('ot_rule', attendance),
    rest_day_multiplier: resolve('rest_day_multiplier', attendance), rest_proration: resolve('rest_proration', attendance),
    ph_multiplier: resolve('ph_multiplier', attendance), holiday_allowance: resolve('holiday_allowance', attendance),
    allowance_proration: resolve('allowance_proration', attendance),
  })
  const resolved = { monthly: resolveAttendance('شهري'), shifts: resolveAttendance(shift), daily: resolveAttendance(daily) }
  const sharedResolved = { ss_policy: resolve('ss_policy', null), ss_allocation: resolve('ss_allocation', null), qualifying_day: resolve('qualifying_day', null) }
  const dailyOtReferenceReadback = {
    profilePayModelOtRuleRef: dailyRules.pay_model.parameters.ot_rule_ref,
    activeResolvedOtRuleId: resolved.daily.ot_rule.id,
    matchesActiveRule: dailyRules.pay_model.parameters.ot_rule_ref === resolved.daily.ot_rule.id,
    note: 'A-11 applies a site-profile rule copy with new rule IDs. The daily_wage parameter retains its profile OT rule reference; the effective OT rule also resolves independently by site and attendance type. Record both IDs for the next stage calculation trace.',
  }
  const ruleSummary = (rule: RuleRow) => ({ id: rule.id, kind: rule.kind, template: rule.template_code, scopeLevel: rule.scope_level, priority: rule.priority, targeting: rule.targeting, parameters: rule.parameters })

  if (resolved.monthly.pay_model.template_code !== 'monthly' || Number(resolved.monthly.pay_model.parameters.denominator_hours_per_day) !== 8
    || resolved.monthly.ot_rule.parameters.multiplier !== '1.2500' || resolved.monthly.ot_rule.parameters.base_override !== null
    || resolved.monthly.rest_day_multiplier.parameters.multiplier !== '1.5000' || resolved.monthly.rest_proration.parameters.weighting !== 'monthly'
    || resolved.monthly.holiday_allowance.parameters.source !== 'roster_hours_of_day' || Number(resolved.monthly.holiday_allowance.parameters.denial_cutoff) !== 0) {
    throw new HarnessError('DATABASE', `Active M rules differ from the ruling: ${JSON.stringify(resolved.monthly)}`)
  }
  if (resolved.shifts.pay_model.template_code !== 'shifts' || resolved.shifts.pay_model.parameters.premium_denominator_source !== 'basic'
    || resolved.shifts.ot_rule.parameters.multiplier !== '1.2500' || resolved.shifts.rest_day_multiplier.parameters.multiplier !== '1.2500'
    || resolved.shifts.ph_multiplier.parameters.enabled !== true || resolved.shifts.holiday_allowance.parameters.enabled !== false
    || resolved.shifts.rest_proration.parameters.enabled !== false) {
    throw new HarnessError('DATABASE', `Active S1/S2 rules differ from the ruling: ${JSON.stringify(resolved.shifts)}`)
  }
  if (resolved.daily.pay_model.template_code !== 'daily_wage' || resolved.daily.pay_model.parameters.rate_source !== 'salary_div_days'
    || Number(resolved.daily.pay_model.parameters.day_divisor) !== 12 || Number(resolved.daily.pay_model.parameters.days_param) !== 27
    || resolved.daily.ot_rule.parameters.multiplier !== '1.2500' || resolved.daily.ot_rule.parameters.base_override !== '290.0000'
    || resolved.daily.rest_day_multiplier.parameters.multiplier !== '1.0000' || resolved.daily.rest_proration.parameters.enabled !== false
    || resolved.daily.ph_multiplier.parameters.enabled !== false || resolved.daily.holiday_allowance.parameters.enabled !== false) {
    throw new HarnessError('DATABASE', `Active K rules differ from the ruling: ${JSON.stringify(resolved.daily)}`)
  }

  const setupMap = JSON.parse(readFileSync(path.join(config.runDir, 'data/gold05-setup-map.json'), 'utf8')) as {
    people: Array<{ alias: string; attendanceType: string; contractKey: string; contractStart: string; payRate: string; expectedPayRateKind: string; requiredHoursFromSource: number; patternCode: string }>
  }
  const registeredPeople = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; personId: string }>
  const sourceByAlias = new Map(setupMap.people.map((person) => [person.alias, person]))
  const registeredByAlias = new Map(registeredPeople.map((person) => [person.alias, person]))
  const sampleAliases = ['D01', 'D05', 'D04', 'D11'] as const
  const sampleValues = sampleAliases.map((alias) => {
    const source = sourceByAlias.get(alias); const person = registeredByAlias.get(alias)
    if (!source || !person || source.contractStart !== startDate) throw new HarnessError('DATABASE', `Golden rule sample ${alias} is missing or not a May 1 contract.`)
    return `(${quote(alias)}::text,${quote(person.jobNumber)}::text,${quote(source.patternCode)}::text,${expectedHours[alias]}::integer)`
  }).join(',')
  const sampleContracts = JSON.parse(query(`
    WITH sample(alias,job_number,pattern_code,expected_hours) AS (VALUES ${sampleValues})
    SELECT coalesce(json_agg(json_build_object('alias',sample.alias,'patternCode',sample.pattern_code,'expectedRequiredHours',sample.expected_hours,
      'personId',p.id,'jobNumber',p.master_job_number,'contractId',ec.id,'jobTitle',jt.name_ar,'isPrimary',ec.is_primary,
      'attendanceType',ec.attendance_type,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
      'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,'hireDate',p.hire_date::text,
      'ssEnrolled',p.ss_enrolled,'registeredWage',coalesce(p.ss_registered_wage::text,'0')) ORDER BY sample.alias),'[]'::json)::text
    FROM sample JOIN person p ON p.master_job_number=sample.job_number JOIN employment_contract ec ON ec.person_id=p.id AND ec.effective_from=DATE '${startDate}'
    JOIN job_title jt ON jt.id=ec.job_title_id WHERE ec.site_id=${quote(site.id)} AND ec.status='active'
      AND ec.department_id=(SELECT id FROM department WHERE site_id=${quote(site.id)} AND name_ar=${quote(departmentName)})
  `, 'resolved-rule-sample-contracts')) as Array<Record<string, unknown> & { alias: string; patternCode: string; expectedRequiredHours: number; attendanceType: string; payRate: string; payRateKind: string }>
  const expectedContracts = new Map<string, { attendanceType: string; patternCode: string; rate: number; rateKind: string }>([
    ['D01', { attendanceType: 'شهري', patternCode: 'M', rate: 500, rateKind: 'monthly' }],
    ['D05', { attendanceType: 'شفتات', patternCode: 'S1', rate: 450, rateKind: 'monthly' }],
    ['D04', { attendanceType: 'شفتات', patternCode: 'S2', rate: 430, rateKind: 'monthly' }],
    ['D11', { attendanceType: 'يوميات', patternCode: 'K', rate: 450, rateKind: 'daily' }],
  ])
  if (sampleContracts.length !== 4 || sampleContracts.some((row) => {
    const expected = expectedContracts.get(row.alias)
    const source = sourceByAlias.get(row.alias)
    return !expected || !source || row.attendanceType !== expected.attendanceType || row.patternCode !== expected.patternCode
      || row.payRateKind !== expected.rateKind || Number(row.payRate) !== expected.rate || row.effectiveTo !== null
      || row.effectiveFrom !== startDate || source.requiredHoursFromSource !== row.expectedRequiredHours
  })) throw new HarnessError('DATABASE', `Expected exact D01/M, D05/S1, D04/S2, D11/K sample contracts and ruling hours; got ${JSON.stringify(sampleContracts)}.`)
  const resolvedContractSamples = sampleContracts.map((contract) => {
    const rules = contract.attendanceType === 'شهري' ? resolved.monthly : contract.attendanceType === 'شفتات' ? resolved.shifts : resolved.daily
    const rate = Number(contract.payRate)
    const formula = contract.patternCode === 'M' ? { expression: 'C ÷ (8 × 31)', hours: 248, hourlyJod: (rate / 248).toFixed(8) }
      : contract.patternCode === 'K' ? { expression: 'hours ÷ 12 × C ÷ 27', dayHours: 12, daysParam: 27, hourlyJod: (rate / 12 / 27).toFixed(8) }
        : { expression: 'hours × C ÷ assigned pattern required hours', requiredHours: contract.expectedRequiredHours, hourlyJod: (rate / contract.expectedRequiredHours).toFixed(8) }
    return { ...contract, basicRateFormula: formula,
      resolvedRules: Object.fromEntries(Object.entries({ ...rules, ...sharedResolved }).map(([kind, rule]) => [kind, ruleSummary(rule)])) }
  })
  const allowanceProrationFinding = {
    requested: 'positive-basic-days numerator and fixed workday denominator',
    screen: 'A-10 allowance_proration editor',
    offered: { numerator: ['worked_days'], denominator: ['pattern_days'], rounding_dp: 2, cap_percent: '100.0000' },
    closest: 'worked_days / pattern_days',
    limitation: 'No positive-basic-days numerator or fixed workday denominator field. No D/BB allowance inputs exist for these contracts, so this rule does not generate an allowance amount in this run.',
  }
  const output = {
    database: db, client: clientName, legalEntity, site: siteName, siteId: site.id, department: departmentName,
    sourceProfile: sourceProfileName,
    siteProfile: { name: profileName, id: profile.id, ruleSetId: profile.rule_set_id, attachedToSite: true },
    actors: { profileCloneAndRuleEdits: `${payrollLogin} / scoped payroll`, profileApply: `${payrollLogin} / scoped payroll`,
      completenessDryRunPreviewActivation: `${activationLogin} / entity-scoped project manager; role split required by A-9` },
    scope: 'Golden-specific cloned site profile applied to the one Golden site and active from 2026-05-01; the existing system rule set digest is unchanged.',
    rules: {
      monthly: Object.fromEntries(Object.entries(resolved.monthly).map(([kind, rule]) => [kind, ruleSummary(rule)])),
      shifts: Object.fromEntries(Object.entries(resolved.shifts).map(([kind, rule]) => [kind, ruleSummary(rule)])),
      daily: Object.fromEntries(Object.entries(resolved.daily).map(([kind, rule]) => [kind, ruleSummary(rule)])),
      shared: Object.fromEntries(Object.entries(sharedResolved).map(([kind, rule]) => [kind, ruleSummary(rule)])),
      formulas: {
        M: 'basic C/248; rest-day and public-holiday work ×1.5; OT ×1.25; BR-6a monthly rest nominal 8 h; holiday allowance = roster hours of the day, continuity on, denial_cutoff=0.',
        S1: 'basic C/160 h; rest-day ×1.25; PH work ×1.5; OT ×1.25; no rest proration and no holiday allowance.',
        S2: 'basic C/240 h; rest-day ×1.25; PH work ×1.5; OT ×1.25; no rest proration and no holiday allowance.',
        K: 'basic hours/12 × C/27; OT hours × (290/248) ×1.25; rest-day ×1.0 personal rate; no rest proration and no holiday allowance; PH premium disabled while G-64 calendar classes remain visible.',
      },
    },
    allowanceProrationFinding,
    dailyOtReferenceReadback,
    sampleContractsResolved: resolvedContractSamples,
    sourceProfileDigestBefore: sourceDigestBefore, sourceProfileDigestAfter: digest(sourceProfile.rule_set_id, 'source-profile-digest-after'),
    p0SystemRuleSetId: baselineSystemId, p0SystemRuleDigestBefore: baselineSystemDigestBefore, p0SystemRuleDigestAfter: baselineSystemDigestAfter,
    activeRuleSet: activeSet, unactivatedSiteDrafts, completenessDryRunPreviewActivation: activationEvidence,
    tax: 'Jordan-2026 brackets are applied separately by seed-tax-workaround-gold05.ts as a labelled G-28 WORKAROUND.',
    commercialScope: 'Payroll only. No work package, A-4 sale rate, invoice evidence, billed contract, or billing run was created.',
  }
  if (output.sourceProfileDigestBefore !== output.sourceProfileDigestAfter || profileDigestAfter !== digest(profile.rule_set_id, 'final-profile-rule-digest')) {
    throw new HarnessError('DATABASE', 'The Golden source profile or configured profile digest changed unexpectedly after activation.')
  }
  save(output)
  process.stdout.write(`PASS GOLD05 site payroll rules ${JSON.stringify({ profile: profileName, activeRuleSet: activeSet.id,
    systemRuleSetUnchanged: true, samples: sampleContracts.map((row) => row.alias), completenessDryRunActivation: activationEvidence })}\n`)
} finally {
  if (activationContext) await closeContext(activationContext)
  await closeContext(payrollContext)
  await browser.close()
}
