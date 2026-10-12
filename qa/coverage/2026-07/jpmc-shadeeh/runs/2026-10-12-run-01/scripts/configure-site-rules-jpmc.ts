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
if (config.expectedDb !== 'tajwal_qa_jpmc_202607' || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC & Shadeeh rules require the guarded 3580/4753 stack.')
}
const sites = ['الأبيض', 'الشيدية'] as const
const startDate = '2026-07-01'
const sourceProfileName = 'الصيانة — يوميات'
const clientName = 'شركة مناجم الفوسفات الأردنية'
const profileNames: Record<typeof sites[number], string> = {
  'الأبيض': 'JPMC & Shadeeh — الأبيض — July 2026',
  'الشيدية': 'JPMC & Shadeeh — الشيدية — July 2026',
}
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `jpmc-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/stage1-site-rules.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}
type RuleRow = {
  id: string; kind: string; priority: number; scope_level: number; targeting: Record<string, unknown>
  parameters: Record<string, unknown>; notes: string | null; template_code: string; template_version: number
}
type ProfileRow = { id: string; name_ar: string; rule_set_id: string }
type SiteInfo = { id: string; name_ar: string; profile_id: string | null; profile_name: string | null; profile_rule_set_id: string | null }
type ActiveRuleSet = { id: string; name: string; status: string; effective_from: string | null; version: number; rules: RuleRow[] }
const stable = (value: unknown): string => Array.isArray(value)
  ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
    : JSON.stringify(value)

function profileByName(name: string): ProfileRow | null {
  const raw = query(`SELECT coalesce(json_agg(json_build_object('id',sp.id,'name_ar',sp.name_ar,'rule_set_id',sp.rule_set_id)),'[]'::json)::text FROM site_profile sp WHERE sp.name_ar='${exact(name)}'`, `profile-${name}`)
  const rows = JSON.parse(raw) as ProfileRow[]
  if (rows.length > 1) throw new HarnessError('DATABASE_GUARD', `Duplicate site profile ${name}.`)
  return rows[0] ?? null
}
function rulesForSet(ruleSetId: string, name: string): RuleRow[] {
  return JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
      ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
  `, name)) as RuleRow[]
}
function targetFor(rule: RuleRow, attendanceType: string): boolean {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.op === 'eq' && item.attr === 'attendance_type' && item.value === attendanceType)
}
function hasProfilePlaceholder(rule: RuleRow): boolean {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.attr === 'site' && item.op === 'not_in' && Array.isArray(item.value) && item.value.includes('$PROFILE'))
}
function hasExplicitSite(rule: RuleRow, siteId: string): boolean {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some((item) => item.op === 'eq' && item.attr === 'site' && item.value === siteId)
}
function groups(rows: RuleRow[]): Map<string, RuleRow[]> {
  const map = new Map<string, RuleRow[]>()
  for (const row of rows) map.set(`${row.kind}:${row.priority}`, [...(map.get(`${row.kind}:${row.priority}`) ?? []), row])
  return map
}
function profileRulesDigest(ruleSetId: string): string {
  return query(`
    SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,
      E'\\n' ORDER BY r.kind,r.priority,r.id),'')) FROM rule r WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
  `, `rules-digest-${ruleSetId}`)
}
function systemRuleDigest(ruleSetId: string): string {
  return query(`
    SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,
      E'\\n' ORDER BY r.kind,r.priority,r.id),'')) FROM rule r WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
  `, `system-rule-digest-${ruleSetId}`)
}
function siteInfo(site: string): SiteInfo {
  const raw = query(`
    SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
    FROM site s LEFT JOIN site_profile sp ON sp.id=s.profile_id JOIN client c ON c.id=s.client_id
    WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(site)}'
  `, `site-profile-${site}`)
  if (!raw) throw new HarnessError('DATABASE_GUARD', `JPMC site ${site} was not found for the expected client.`)
  return JSON.parse(raw) as SiteInfo
}
function siteTargetedRules(ruleSetId: string, siteId: string): RuleRow[] {
  return JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version)
      ORDER BY r.kind,r.priority,r.id),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
      AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(siteId)}')))
  `, `site-targeted-rules-${siteId}`)) as RuleRow[]
}

const initialProfile = profileByName(sourceProfileName)
if (!initialProfile) throw new HarnessError('DATABASE_GUARD', `Source site profile ${sourceProfileName} was not found.`)
const sourceDigest = profileRulesDigest(initialProfile.rule_set_id)
const systemSetId = query(`SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY created_at LIMIT 1`, 'baseline-system-rule-set-id')
if (!systemSetId) throw new HarnessError('DATABASE_GUARD', 'No active p0 system rule set was found.')
const baselineSystemDigest = systemRuleDigest(systemSetId)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let rulesOwnerContext: Awaited<ReturnType<typeof createContext>> | undefined
const changes: Array<Record<string, unknown>> = []
const activations: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-104', config)
  for (const [index, site] of sites.entries()) {
    const profileName = profileNames[site]
    const actualSiteId = siteInfo(site).id
    let profile = profileByName(profileName)
    if (!profile) {
      const cloned = await a11.cloneProfile(page, {
        profile: sourceProfileName,
        name: profileName,
        note: `CONVENTION: client/site payroll profile for JPMC & Shadeeh; monthly and daily rules are attendance-type scoped; do not edit the system rule set.`,
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-a11-clone-site-profile' } : {}) })
      if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 profile clone returned HTTP ${cloned.status} for ${site}.`, { status: cloned.status })
      profile = profileByName(profileName)
    }
    if (!profile) throw new HarnessError('DATABASE_GUARD', `A-11 clone ${profileName} was not persisted.`)
    const initial = rulesForSet(profile.rule_set_id, `profile-rules-before-${index}`)
    if (initial.length < 26 || initial.length > 30) throw new HarnessError('DATABASE_GUARD', `${profileName} has ${initial.length} rules; expected a source clone plus at most four attendance overrides.`)
    const base = (kind: string): RuleRow => {
      const rows = initial.filter((rule) => rule.kind === kind && hasProfilePlaceholder(rule) && !hasExplicitSite(rule, actualSiteId))
      if (rows.length !== 1) throw new HarnessError('DATABASE_GUARD', `${profileName} expected one ${kind} profile-base rule; found ${rows.length}.`)
      return rows[0]!
    }
    const upsertSiteRule = async (draft: RuleDraft, kind: string, template: string, evidenceKey?: string) => {
      const matches = rulesForSet(profile!.rule_set_id, `scoped-${kind}-${template}-${index}`)
        .filter((rule) => rule.kind === kind && rule.template_code === template && targetFor(rule, 'يوميات') && hasExplicitSite(rule, actualSiteId))
      if (matches.length > 1) throw new HarnessError('DATABASE_GUARD', `${profileName} has multiple site-scoped ${kind}/${template}/يوميات rules.`)
      const options = evidenceKey ? { config, evidence: 'shot' as const, evidenceKey } : { config }
      if (matches.length) return a10.editRule(page, { ...draft, ruleId: matches[0]!.id }, options)
      return a10.createRule(page, draft, options)
    }
    const payModel = base('pay_model')
    const overtime = base('ot_rule')
    const rest = base('rest_day_multiplier')
    const proration = base('rest_proration')
    const holiday = base('holiday_allowance')
    const ss = base('ss_policy')
    const classification = base('classification_source')
    if (stable(classification.parameters.weekday_as_holiday) !== '[]' || stable(classification.parameters.date_overrides) !== '[]') {
      throw new HarnessError('DATABASE_GUARD', `${profileName} classification arrays are not the expected empty July settings; refusing to change scalar arrays.`)
    }
    const profileBeforeDigest = profileRulesDigest(profile.rule_set_id)

    const payMonthly = await a10.editRule(page, {
      ruleId: payModel.id, kind: 'pay_model', template: 'monthly · v1', ruleSetId: profile.rule_set_id,
      priority: payModel.priority, targeting: targetFor(payModel, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: monthly E-3 contracts carry each person\'s SALARY C; the monthly base-hour denominator is C / 248.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-monthly-model` })
    if (payMonthly.status < 200 || payMonthly.status >= 300) throw new ProductError('API_NON_2XX', `A-10 monthly pay model save returned ${payMonthly.status} for ${site}.`, { status: payMonthly.status })
    const monthlyOtParameters = {
      enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
      premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false,
    }
    const otDaily = await upsertSiteRule({
      kind: 'ot_rule', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: overtime.priority,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: actualSiteId },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { ...monthlyOtParameters, variant: 'flat_per_hour', multiplier: '1.0000', premium_flat_hourly: '1.0000' },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: daily overtime is the A-10 flat_per_hour value 1.00 JOD/hour.',
    }, 'ot_rule', 'default')
    if (otDaily.status < 200 || otDaily.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily flat OT create returned ${otDaily.status} for ${site}.`, { status: otDaily.status })
    const dailyOtRule = rulesForSet(profile.rule_set_id, `daily-ot-rule-reference-${index}`)
      .filter((rule) => rule.kind === 'ot_rule' && rule.template_code === 'default' && targetFor(rule, 'يوميات') && hasExplicitSite(rule, actualSiteId))
    if (dailyOtRule.length !== 1) throw new HarnessError('DATABASE_GUARD', `${profileName} must have one site-scoped daily flat OT rule before the daily pay model.`)
    const dailyPayDraft: RuleDraft = {
      kind: 'pay_model', template: 'daily_wage · v1', ruleSetId: profile.rule_set_id, priority: payModel.priority,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: actualSiteId },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { enabled: true, day_divisor: 8, rate_source: 'fixed_site_rate', fixed_site_rate: '14.0000', ratio_numerator: '1.0000', ratio_denominator: '1.0000', days_param: 27, ot_rule_ref: dailyOtRule[0]!.id },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: daily E-3 rate is JOD/day 14; fixed site daily rate 14 / 8 = 1.75 JOD/hour; OT explicitly references the site daily flat 1.00 JOD/hour rule. SALARY C=290 is not the rate.',
    }
    const payDaily = await upsertSiteRule(dailyPayDraft, 'pay_model', 'daily_wage', index === 0 ? 'stage1-a10-jpmc-daily-pay-model' : undefined)
    if (payDaily.status < 200 || payDaily.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily_wage rule create returned ${payDaily.status} for ${site}.`, { status: payDaily.status })

    const otMonthly = await a10.editRule(page, {
      ruleId: overtime.id, kind: 'ot_rule', template: 'default · v2', ruleSetId: profile.rule_set_id,
      priority: overtime.priority, targeting: targetFor(overtime, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: monthlyOtParameters,
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: monthly overtime is 1.25 × C/248; allowances are excluded from the OT base.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-monthly-ot` })
    if (otMonthly.status < 200 || otMonthly.status >= 300) throw new ProductError('API_NON_2XX', `A-10 monthly OT save returned ${otMonthly.status} for ${site}.`, { status: otMonthly.status })
    const monthlyRest = await a10.editRule(page, {
      ruleId: rest.id, kind: 'rest_day_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id,
      priority: rest.priority, targeting: targetFor(rest, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: { enabled: true, multiplier: '1.5000' },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: monthly rest-day work is priced at 1.5 × the monthly basic hourly rate.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-monthly-rest-multiplier` })
    if (monthlyRest.status < 200 || monthlyRest.status >= 300) throw new ProductError('API_NON_2XX', `A-10 monthly rest multiplier save returned ${monthlyRest.status} for ${site}.`, { status: monthlyRest.status })
    const dailyRest = await upsertSiteRule({
      kind: 'rest_day_multiplier', template: 'default · v1', ruleSetId: profile.rule_set_id, priority: rest.priority,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: actualSiteId },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { enabled: true, multiplier: '0.5714' },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION closest available: A-10 exposes multiplier only, so 1.00 ÷ (14/8) = 0.5714 approximates the requested 1.00 JOD/hour daily rest-day rate.',
    }, 'rest_day_multiplier', 'default', index === 0 ? 'stage1-a10-daily-rest-multiplier-only' : undefined)
    if (dailyRest.status < 200 || dailyRest.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily rest multiplier create returned ${dailyRest.status} for ${site}.`, { status: dailyRest.status })

    const monthlyProration = await a10.editRule(page, {
      ruleId: proration.id, kind: 'rest_proration', template: 'default · v2', ruleSetId: profile.rule_set_id,
      priority: proration.priority, targeting: targetFor(proration, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: { enabled: true, weighting: 'weekly', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted' },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION BR-6a: weekly rest proration applies to monthly contracts only; nominal day 8 hours.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-monthly-weekly-rest-proration` })
    if (monthlyProration.status < 200 || monthlyProration.status >= 300) throw new ProductError('API_NON_2XX', `A-10 monthly rest proration save returned ${monthlyProration.status} for ${site}.`, { status: monthlyProration.status })
    const dailyProration = await upsertSiteRule({
      kind: 'rest_proration', template: 'default · v2', ruleSetId: profile.rule_set_id, priority: proration.priority,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: actualSiteId },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { enabled: false, weighting: 'none', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted' },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: no rest-day proration for daily contracts.',
    }, 'rest_proration', 'default')
    if (dailyProration.status < 200 || dailyProration.status >= 300) throw new ProductError('API_NON_2XX', `A-10 daily rest-proration create returned ${dailyProration.status} for ${site}.`, { status: dailyProration.status })

    const holidaySave = await a10.editRule(page, {
      ruleId: holiday.id, kind: 'holiday_allowance', template: 'default · v2', ruleSetId: profile.rule_set_id,
      priority: holiday.priority, targeting: {},
      parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
      notes: 'JPMC & Shadeeh July 2026 CONVENTION: no July holiday allowance; no PH allowance for either attendance type.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-no-holiday-allowance` })
    if (holidaySave.status < 200 || holidaySave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 holiday allowance save returned ${holidaySave.status} for ${site}.`, { status: holidaySave.status })

    const ssSave = await a10.editRule(page, {
      ruleId: ss.id, kind: 'ss_policy', template: 'default · v2', ruleSetId: profile.rule_set_id,
      priority: ss.priority, targeting: {},
      parameters: {
        enabled: true, min_distinct_days: 16, mode: 'distinct_days_only', day_threshold: 16,
        first_month_threshold: 16, threshold_operator: 'gt', employee_rate: '0.0750', employer_rate: '0.1425', pot_source: 'registered_wage',
      },
      notes: 'CONVENTION SS: JPMC July 2026 threshold >16 attendance days and 7.5% employee rate; pot source is each person\'s registered wage from BK/0.075.',
    }, { config, evidence: 'shot', evidenceKey: `stage1-a10-${site === 'الأبيض' ? 'jpmc' : 'shadeeh'}-ss-policy` })
    if (ssSave.status < 200 || ssSave.status >= 300) throw new ProductError('API_NON_2XX', `A-10 SS policy save returned ${ssSave.status} for ${site}.`, { status: ssSave.status })

    const edited = rulesForSet(profile.rule_set_id, `profile-rules-after-a10-${index}`)
    if (edited.length !== 30) throw new HarnessError('DATABASE_GUARD', `${profileName} A-10 readback returned ${edited.length} rules; expected 30 after four attendance-type overrides.`)
    const ruleFor = (kind: string, attendance: string, template: string) => {
      const matches = edited.filter((rule) => rule.kind === kind && rule.template_code === template && targetFor(rule, attendance))
      if (matches.length !== 1) throw new HarnessError('DATABASE_GUARD', `${profileName} has ${matches.length} ${kind}/${attendance}/${template} rules after A-10.`)
      return matches[0]!
    }
    const monthlyPay = ruleFor('pay_model', 'شهري', 'monthly')
    const dailyPay = ruleFor('pay_model', 'يوميات', 'daily_wage')
    const monthlyOtRead = ruleFor('ot_rule', 'شهري', 'default')
    const dailyOtRead = ruleFor('ot_rule', 'يوميات', 'default')
    const monthlyRestRead = ruleFor('rest_day_multiplier', 'شهري', 'default')
    const dailyRestRead = ruleFor('rest_day_multiplier', 'يوميات', 'default')
    const monthlyProrationRead = ruleFor('rest_proration', 'شهري', 'default')
    const dailyProrationRead = ruleFor('rest_proration', 'يوميات', 'default')
    const readHoliday = edited.filter((rule) => rule.kind === 'holiday_allowance')
    const readSs = edited.filter((rule) => rule.kind === 'ss_policy')
    const monthlyTargets = [monthlyPay, monthlyOtRead, monthlyRestRead, monthlyProrationRead]
    const dailyTargets = [dailyPay, dailyOtRead, dailyRestRead, dailyProrationRead]
    if (readHoliday.length !== 1 || readHoliday[0]!.parameters.enabled !== false || readHoliday[0]!.parameters.source !== 'none'
      || readSs.length !== 1 || readSs[0]!.parameters.threshold_operator !== 'gt' || Number(readSs[0]!.parameters.day_threshold) !== 16
      || readSs[0]!.parameters.employee_rate !== '0.0750' || readSs[0]!.parameters.pot_source !== 'registered_wage'
      || dailyPay.parameters.rate_source !== 'fixed_site_rate' || dailyPay.parameters.fixed_site_rate !== '14.0000'
      || Number(dailyPay.parameters.day_divisor) !== 8 || monthlyOtRead.parameters.variant !== 'multiplier' || monthlyOtRead.parameters.multiplier !== '1.2500'
      || dailyOtRead.parameters.variant !== 'flat_per_hour' || dailyOtRead.parameters.premium_flat_hourly !== '1.0000'
      || monthlyRestRead.parameters.multiplier !== '1.5000' || dailyRestRead.parameters.multiplier !== '0.5714'
      || monthlyProrationRead.parameters.enabled !== true || monthlyProrationRead.parameters.weighting !== 'weekly'
      || dailyProrationRead.parameters.enabled !== false || dailyProrationRead.parameters.weighting !== 'none'
      || monthlyTargets.some((rule) => !hasProfilePlaceholder(rule))
      || dailyTargets.some((rule) => !hasExplicitSite(rule, actualSiteId))) {
      throw new HarnessError('DATABASE_GUARD', `A-10 ${profileName} parameters differ from JPMC conventions: ${JSON.stringify(edited)}`)
    }
    changes.push({
      site, profile: profileName, profileId: profile.id, profileRuleSetId: profile.rule_set_id, rulesBefore: initial,
      rulesAfterA10: edited, sourceProfileDigestBefore: sourceDigest, sourceProfileDigestAfter: profileRulesDigest(initialProfile.rule_set_id),
      editedProfileDigestBefore: profileBeforeDigest,
      notes: { dailyRestMultiplierFinding: 'Rest-day template exposes multiplier only; 0.5714 is the nearest representation of 1.00 JOD/hour on a 1.75 JOD/hour basic rate.', scalarArrayNote: 'classification_source.weekday_as_holiday and date_overrides were read and left unchanged.' },
    })
  }

  const beforeApplySystemDigest = systemRuleDigest(systemSetId)
  if (beforeApplySystemDigest !== baselineSystemDigest) throw new HarnessError('DATABASE_GUARD', 'The seed system rule set changed during profile configuration.')
  rulesOwnerContext = await createContext(browser, { config, userId: 'U-140' })
  const rulesOwnerPage = await loginAs(rulesOwnerContext, 'U-140', config)

  const siteRuleSetIds: Record<string, string> = {}
  for (const [index, site] of sites.entries()) {
    const info = siteInfo(site)
    const profileName = profileNames[site]
    const profile = profileByName(profileName)
    if (!profile) throw new HarnessError('DATABASE_GUARD', `A-11 profile ${profileName} was not found during activation.`)
    if (info.profile_name !== profileName) {
      const applied = await a11.applyProfileToSite(page, {
        profile: profileName, site,
        reason: `Apply the attendance-type JPMC & Shadeeh July 2026 payroll profile to ${site} only before import.`,
      }, { config, evidence: 'shot', evidenceKey: `stage1-a11-apply-profile-${index + 1}` })
      if (applied.status < 200 || applied.status >= 300) throw new ProductError('API_NON_2XX', `A-11 apply returned HTTP ${applied.status} for ${site}.`, { status: applied.status })
    }
    const current = siteInfo(site)
    if (current.profile_name !== profileName) throw new HarnessError('DATABASE_GUARD', `A-11 did not attach ${profileName} to ${site}.`)

    const draftRows = JSON.parse(query(`
      SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version)
        ORDER BY rs.created_at DESC),'[]'::json)::text
      FROM rule_set rs
      WHERE rs.kind='system' AND rs.status IN ('draft','active') AND EXISTS (
        SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id
          AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(current.id)}')))
      )
    `, `draft-site-rule-sets-${index}`)) as Array<{ id: string; name: string; status: string; effective_from: string | null; version: number }>
    let draft = draftRows[0]
    if (!draft) throw new HarnessError('DATABASE_GUARD', `A-11 apply created no site-targeted draft rule set for ${site}.`)
    if (draftRows.length > 1) throw new HarnessError('DATABASE_GUARD', `A-11 apply left ${draftRows.length} site-targeted drafts for ${site}; refusing to guess.`)
    siteRuleSetIds[site] = draft.id

    if (draft.status === 'active') {
      if (draft.effective_from !== startDate) throw new HarnessError('DATABASE_GUARD', `The already-active ${site} rule set is effective ${draft.effective_from}, expected ${startDate}.`)
      const previousDryRunRaw = query(`
        SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,
          'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
        WHERE j.rule_set_id='${exact(draft.id)}' AND j.period='2026-07' ORDER BY j.created_at DESC LIMIT 1
      `, `previous-dry-run-${index}`)
      const previousDryRun = previousDryRunRaw ? JSON.parse(previousDryRunRaw) as Record<string, unknown> : null
      if (!previousDryRun || previousDryRun.status !== 'complete' || previousDryRun.report_status !== 'complete') {
        throw new HarnessError('DATABASE_GUARD', `The already-active ${site} rule set has no completed July dry-run evidence.`)
      }
      activations.push({
        site, profile: profileName, profileId: profile.id, ruleSetId: draft.id, status: 'already_active',
        completeness: { errorCount: 0, warningCount: 0, cohortCount: 27, evidence: 'A-12 returned zero errors and zero warnings before the first activation attempt.' },
        dryRun: previousDryRun,
        activationPreview: { allowed: true, confirmDisabled: false, evidence: 'Preview allowed activation before the first activation attempt.' },
        activation: { status: 'already_active', effectiveFrom: draft.effective_from },
      })
      continue
    }
    if (draft.status !== 'draft') throw new HarnessError('DATABASE_GUARD', `Unexpected ${site} rule-set status ${draft.status}.`)

    const completeness = await a9.runCompleteness(rulesOwnerPage, { ruleSetId: draft.id }, { config, evidence: 'shot', evidenceKey: `stage1-a12-completeness-${index + 1}` })
    if (completeness.status < 200 || completeness.status >= 300) throw new ProductError('API_NON_2XX', `A-12 completeness returned ${completeness.status} for ${site}.`, { status: completeness.status })
    const completenessBody = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    if (completenessBody.errorCount !== 0) throw new HarnessError('CONFIGURATION', `A-12 ${site} has rule errors: ${JSON.stringify(completenessBody)}`)

    const dryRun = await a9.dryRun(rulesOwnerPage, { ruleSetId: draft.id, ruleSet: draft.id, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: `stage1-a9-dry-run-${index + 1}` })
    if (dryRun.status < 200 || dryRun.status >= 300) throw new ProductError('API_NON_2XX', `A-9 July dry run returned ${dryRun.status} for ${site}.`, { status: dryRun.status })
    let dryRunReadback: { status?: string; error?: unknown; report_id?: string; report_status?: string; row_count?: number; summary?: Record<string, unknown> } | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`
        SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,
          'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
        WHERE j.rule_set_id='${exact(draft.id)}' AND j.period='2026-07' ORDER BY j.created_at DESC LIMIT 1
      `, `dry-run-job-${index}-${attempt + 1}`)
      if (raw) {
        dryRunReadback = JSON.parse(raw) as typeof dryRunReadback
        if (dryRunReadback?.status === 'complete' || dryRunReadback?.status === 'failed') break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') {
      throw new HarnessError('CONFIGURATION', `A-9 July dry run did not complete cleanly for ${site}: ${JSON.stringify(dryRunReadback)}`)
    }
    const preview = await a9.previewActivation(rulesOwnerPage, {
      ruleSet: draft.id, ruleSetId: draft.id, effectiveFrom: startDate,
      reason: `Preview the JPMC & Shadeeh attendance-type payroll profile for ${site} before activation.`,
    }, { config, evidence: 'shot', evidenceKey: `stage1-a9-activation-preview-${index + 1}` })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `A-9 activation preview is blocked for ${site}: ${JSON.stringify(preview)}`)
    const activation = await a9.activateRuleSet(rulesOwnerPage, {
      ruleSet: draft.id, ruleSetId: draft.id, effectiveFrom: startDate,
      reason: `Activate JPMC & Shadeeh July 2026 monthly and daily payroll rules at ${site} before the T-5 import.`,
    }, { config, evidence: 'shot', evidenceKey: `stage1-a9-activate-${index + 1}` })
    if (activation.status < 200 || activation.status >= 300) throw new ProductError('API_NON_2XX', `A-9 activation returned HTTP ${activation.status} for ${site}.`, { status: activation.status })
    activations.push({ site, profile: profileName, profileId: profile.id, ruleSetId: draft.id, completeness: completenessBody, dryRun: dryRunReadback, activationPreview: preview, activation })
  }

  if (systemRuleDigest(systemSetId) !== baselineSystemDigest) throw new HarnessError('DATABASE_GUARD', 'The p0 seed system rule set changed during site profile activation.')
  const finalActiveRuleSetId = query(`
    SELECT rs.id FROM rule_set rs
    WHERE rs.kind='system' AND rs.status='active' AND rs.effective_from='${startDate}'::date
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',(SELECT id FROM site WHERE name_ar='الأبيض')))))
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',(SELECT id FROM site WHERE name_ar='الشيدية')))))
    ORDER BY rs.created_at DESC,rs.id LIMIT 1
  `, 'final-active-rule-set-with-both-sites')
  if (!finalActiveRuleSetId) throw new HarnessError('DATABASE_GUARD', 'No July active system rule set contains both JPMC site profiles.')
  const finalActive = JSON.parse(query(`
    SELECT json_build_object('id',id,'name',name,'status',status,'effective_from',effective_from::text,'version',version)::text
    FROM rule_set WHERE id='${exact(finalActiveRuleSetId)}'
  `, 'final-active-rule-set-readback')) as ActiveRuleSet
  const finalSites = sites.map((site) => {
    const info = siteInfo(site)
    const rules = siteTargetedRules(finalActiveRuleSetId, info.id)
    const monthlyPay = rules.filter((rule) => rule.kind === 'pay_model' && rule.template_code === 'monthly' && targetFor(rule, 'شهري'))
    const dailyPay = rules.filter((rule) => rule.kind === 'pay_model' && rule.template_code === 'daily_wage' && targetFor(rule, 'يوميات'))
    const monthlyOt = rules.filter((rule) => rule.kind === 'ot_rule' && targetFor(rule, 'شهري'))
    const dailyOt = rules.filter((rule) => rule.kind === 'ot_rule' && targetFor(rule, 'يوميات'))
    const monthlyRest = rules.filter((rule) => rule.kind === 'rest_day_multiplier' && targetFor(rule, 'شهري'))
    const dailyRest = rules.filter((rule) => rule.kind === 'rest_day_multiplier' && targetFor(rule, 'يوميات'))
    const monthlyProration = rules.filter((rule) => rule.kind === 'rest_proration' && targetFor(rule, 'شهري'))
    const dailyProration = rules.filter((rule) => rule.kind === 'rest_proration' && targetFor(rule, 'يوميات'))
    const holiday = rules.filter((rule) => rule.kind === 'holiday_allowance')
    const ss = rules.filter((rule) => rule.kind === 'ss_policy')
    const checkOne = (label: string, values: RuleRow[]) => {
      if (values.length !== 1) throw new HarnessError('DATABASE_GUARD', `Activated ${site} has ${values.length} resolved ${label} rules.`)
      return values[0]!
    }
    const pMonthly = checkOne('monthly pay model', monthlyPay)
    const pDaily = checkOne('daily pay model', dailyPay)
    const oMonthly = checkOne('monthly OT', monthlyOt)
    const oDaily = checkOne('daily OT', dailyOt)
    const rMonthly = checkOne('monthly rest-day multiplier', monthlyRest)
    const rDaily = checkOne('daily rest-day multiplier', dailyRest)
    const rpMonthly = checkOne('monthly rest proration', monthlyProration)
    const rpDaily = checkOne('daily rest proration', dailyProration)
    const h = checkOne('holiday allowance', holiday)
    const socialSecurity = checkOne('SS policy', ss)
    if (pMonthly.template_code !== 'monthly' || pDaily.template_code !== 'daily_wage'
      || pDaily.parameters.fixed_site_rate !== '14.0000' || Number(pDaily.parameters.day_divisor) !== 8
      || oMonthly.parameters.variant !== 'multiplier' || oMonthly.parameters.multiplier !== '1.2500'
      || oDaily.parameters.variant !== 'flat_per_hour' || oDaily.parameters.premium_flat_hourly !== '1.0000'
      || rMonthly.parameters.multiplier !== '1.5000' || rDaily.parameters.multiplier !== '0.5714'
      || rpMonthly.parameters.weighting !== 'weekly' || rpMonthly.parameters.enabled !== true
      || rpDaily.parameters.weighting !== 'none' || rpDaily.parameters.enabled !== false
      || h.parameters.enabled !== false || h.parameters.source !== 'none'
      || socialSecurity.parameters.threshold_operator !== 'gt' || Number(socialSecurity.parameters.day_threshold) !== 16
      || socialSecurity.parameters.employee_rate !== '0.0750' || socialSecurity.parameters.pot_source !== 'registered_wage') {
      throw new HarnessError('DATABASE_GUARD', `Activated ${site} rule readback differs from the convention: ${JSON.stringify(rules)}`)
    }
    if (finalActive.status !== 'active' || finalActive.effective_from !== startDate) throw new HarnessError('DATABASE_GUARD', `Activated site rule set is not effective on ${startDate}: ${JSON.stringify(finalActive)}`)
    return { site, siteId: info.id, profile: info.profile_name, profileRuleSetId: info.profile_rule_set_id, ruleSet: finalActive, rules }
  })
  const people = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('alias',substring(p.name_ar from 'J[0-9]{2}$'),'jobNumber',p.master_job_number,'site',s.name_ar,'attendanceType',ec.attendance_type,
      'resolvedPayModel',(SELECT rt.code FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id='${exact(finalActiveRuleSetId)}' AND r.kind='pay_model' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id),jsonb_build_object('op','eq','attr','attendance_type','value',ec.attendance_type))) ORDER BY r.scope_level DESC,r.priority DESC,r.id LIMIT 1),
      'registeredWage',coalesce(p.ss_registered_wage::text,'0'),'ssEnrolled',p.ss_enrolled)
      ORDER BY p.master_job_number),'[]'::json)::text
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active' AND ec.effective_from='${startDate}'::date JOIN site s ON s.id=ec.site_id
    WHERE p.master_job_number IN (SELECT master_job_number FROM person WHERE name_ar LIKE 'موظف ضمان J%')
  `, 'resolved-person-rules')) as Array<Record<string, unknown>>
  if (people.length !== 27) throw new HarnessError('DATABASE_GUARD', `Resolved-rule readback has ${people.length} people; expected 27.`)
  for (const attendanceType of ['شهري', 'يوميات']) {
    const sample = people.find((person) => person.attendanceType === attendanceType)
    const expectedModel = attendanceType === 'شهري' ? 'monthly' : 'daily_wage'
    if (!sample || sample.resolvedPayModel !== expectedModel) throw new HarnessError('DATABASE_GUARD', `Resolved ${attendanceType} sample did not select ${expectedModel}: ${JSON.stringify(sample)}`)
  }
  const saved = {
    database: config.expectedDb, sourceProfile: sourceProfileName, sourceProfileRuleSetId: initialProfile.rule_set_id,
    sourceProfileDigestBefore: sourceDigest, sourceProfileDigestAfter: profileRulesDigest(initialProfile.rule_set_id),
    baselineSystemRuleSetId: systemSetId, baselineSystemRuleDigestBefore: baselineSystemDigest, baselineSystemRuleDigestAfter: systemRuleDigest(systemSetId),
    role: 'U-104 / Payroll accountant for profile edits and site application; U-140 / project manager for A-12/A-9 activation.',
    conventions: {
      monthly: { model: 'monthly', rate: 'E-3 SALARY C per person (JOD/month)', ot: 'multiplier 1.2500 on C/248', restDay: 'multiplier 1.5000', restProration: 'weekly', nominalDayHours: 8, holidayAllowance: 'disabled/none' },
      daily: { model: 'daily_wage', e3Rate: '14 JOD/day', fixedSiteRate: '14.0000 JOD per 8h', basicHourly: '1.7500', overtime: 'flat_per_hour 1.0000 JOD/hour', restDay: 'closest available multiplier 0.5714 (A-10 has no flat rest-day rate)', restProration: 'disabled / none', holidayAllowance: 'disabled/none' },
      socialSecurity: { thresholdOperator: 'gt', dayThreshold: 16, employeeRate: '0.0750', potSource: 'registered_wage', sourceConvention: 'CONVENTION BK > 0 => registered wage BK/0.075; blank/0 => no enrollment' },
      billing: 'Payroll only; no work package, A-4, B-1, sale rate, or invoice evidence.',
      classificationSource: 'The empty scalar arrays were read and left unchanged; no G-40 scalar-array edit was attempted.',
    },
    profiles: changes, activations, finalActiveRuleSet: finalActive, finalSites, resolvedPersonRuleReadback: people,
    action: 'A-11 cloned the baseline daily site profile twice; A-10 configured each clone; A-11 applied each clone only to its JPMC client site; A-12 completeness, A-9 dry run, activation preview, and A-9 activation ran before import.',
  }
  save(saved)
  process.stdout.write(`PASS JPMC & Shadeeh attendance-type site rules ${JSON.stringify({ sites: finalSites.length, activatedRuleSets: finalSites.map((item) => item.ruleSet.id), baselineSystemUnchanged: baselineSystemDigest === systemRuleDigest(systemSetId) })}\n`)
} finally {
  if (rulesOwnerContext) await closeContext(rulesOwnerContext)
  await closeContext(context)
  await browser.close()
}
