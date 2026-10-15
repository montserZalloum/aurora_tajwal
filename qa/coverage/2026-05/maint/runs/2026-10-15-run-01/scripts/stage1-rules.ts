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
const database = 'tajwal_qa_maint05_202605'
const startDate = '2026-05-01'
const clientName = 'شركة العطارات للتشغيل والصيانة (OMCO)'
const siteName = 'MHD صيانة — العطارات'
const departmentName = 'Maintenance'
const sourceProfileName = 'الصيانة — يوميات'
const profileName = 'Maint May payroll — May 2026 QA-MAINT05'
const payrollLogin = 'QA-MAINT05-PAYROLL'
const activationLogin = 'U-140'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 payroll rules require the guarded 3640/4813 stack.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `maint05-rules-${name}`, config }).result.trim()
const save = (value: unknown) => {
  const target = path.join(config.runDir, 'data/stage1-rules-readback.json')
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
  if (!raw) throw new HarnessError('DATABASE', 'Maint May client/site/department was not found.')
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
const hasPlaceholder = (rule: RuleRow): boolean => ((rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? [])
  .some((item) => item.attr === 'site' && item.op === 'not_in' && Array.isArray(item.value) && item.value.includes('$PROFILE'))
const hasSite = (rule: RuleRow, siteId: string): boolean => ((rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? [])
  .some((item) => item.attr === 'site' && item.op === 'eq' && item.value === siteId)
const targetsAttendance = (rule: RuleRow, attendance: string): boolean => ((rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? [])
  .some((item) => item.op === 'eq' && item.attr === 'attendance_type' && item.value === attendance)
const hasAttendanceCondition = (rule: RuleRow): boolean => ((rule.targeting as { all?: Array<{ op?: string; attr?: string }> }).all ?? [])
  .some((item) => item.attr === 'attendance_type')
const canonical = (value: unknown): string => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
    : JSON.stringify(value)
const retargetForSite = (value: unknown, siteId: string): unknown => {
  if (Array.isArray(value)) return value.map((item) => retargetForSite(item, siteId))
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  if (record.attr === 'site' && (record.value === '$PROFILE' || (Array.isArray(record.value) && record.value.includes('$PROFILE')))) return { attr: 'site', op: 'eq', value: siteId }
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, retargetForSite(item, siteId)]))
}
const rulePayloadSignature = (rows: RuleRow[], siteId: string, profileSource: boolean): string => rows.map((rule) => canonical({
  kind: rule.kind, priority: rule.priority, scope_level: rule.scope_level, template_code: rule.template_code,
  template_version: rule.template_version, targeting: profileSource ? retargetForSite(rule.targeting, siteId) : rule.targeting,
  parameters: rule.parameters, notes: rule.notes,
})).sort().join('\n')
const digest = (ruleSetId: string, key: string) => query(`
  SELECT md5(coalesce(string_agg(r.id||'|'||r.kind||'|'||r.priority||'|'||r.targeting::text||'|'||r.parameters::text,E'\\n' ORDER BY r.kind,r.priority,r.id),''))
  FROM rule r WHERE r.rule_set_id=${quote(ruleSetId)} AND r.archived_at IS NULL
`, key)
const siteRules = (ruleSetId: string, siteId: string) => rulesForSet(ruleSetId, `site-rules-${siteId}`).filter((rule) => hasSite(rule, siteId))
const site = siteInfo()
const entity = JSON.parse(query(`SELECT json_build_object('code',code,'name',name_ar,'isDefault',is_default,'status',status)::text FROM legal_entity WHERE id=${quote(site.legal_entity_id)}`, 'entity-guard')) as { code: string; name: string; isDefault: boolean; status: string }
if (!entity.isDefault || entity.status !== 'active' || entity.code !== 'TAJWAL') throw new HarnessError('DATABASE', `Maint rules are not under p0's active default entity: ${JSON.stringify(entity)}.`)
const sourceProfile = profileByName(sourceProfileName, site.legal_entity_id)
if (!sourceProfile) throw new HarnessError('DATABASE', `Source profile ${sourceProfileName} is unavailable.`)
const sourceDigestBefore = digest(sourceProfile.rule_set_id, 'source-profile-digest-before')
const baselineSystemId = query(`SELECT id FROM rule_set WHERE legal_entity_id=${quote(site.legal_entity_id)} AND kind='system' AND status='active' ORDER BY created_at,id LIMIT 1`, 'baseline-system-rule-set')
if (!baselineSystemId) throw new HarnessError('DATABASE', 'The p0 active system rule set was not found.')
const baselineSystemDigestBefore = digest(baselineSystemId, 'baseline-system-digest-before')

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
let activationContext: Awaited<ReturnType<typeof createContext>> | undefined
let activationEvidence: Record<string, unknown> = {}
let profile: ProfileRow | null = null
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  profile = profileByName(profileName, site.legal_entity_id)
  if (!profile) {
    const cloned = await a11.cloneProfile(payroll, {
      profile: sourceProfileName, name: profileName,
      note: 'Maint May 2026 payroll-only profile cloned from the p0 Maint profile; scoped to this client/site before import. The system rule set remains unchanged.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-clone-maint05-site-profile' })
    if (cloned.status < 200 || cloned.status >= 300) throw new ProductError('API_NON_2XX', `A-11 Maint profile clone returned HTTP ${cloned.status}.`, { status: cloned.status, payload: cloned.json })
    profile = profileByName(profileName, site.legal_entity_id)
  }
  if (!profile) throw new HarnessError('DATABASE', `A-11 profile ${profileName} was not persisted.`)
  const initial = rulesForSet(profile.rule_set_id, 'profile-rules-before')
  const base = (kind: string, template: string): RuleRow => {
    const rows = initial.filter((rule) => rule.kind === kind && rule.template_code === template && hasPlaceholder(rule)
      && (!hasAttendanceCondition(rule) || targetsAttendance(rule, 'شهري')))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `${profileName} needs one unscoped profile base ${kind}/${template}; found ${rows.length}.`)
    return rows[0]!
  }
  const bases = {
    pay_model: base('pay_model', 'monthly'), ot_rule: base('ot_rule', 'default'),
    rest_day_multiplier: base('rest_day_multiplier', 'default'), rest_proration: base('rest_proration', 'default'),
    ph_multiplier: base('ph_multiplier', 'default'), holiday_allowance: base('holiday_allowance', 'default'),
    allowance_proration: base('allowance_proration', 'default'),
  }
  const saveRule = (result: { status: number; json?: unknown }, label: string) => {
    if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `${label} returned HTTP ${result.status}.`, { status: result.status, payload: result.json })
  }
  const edit = async (rule: RuleRow, parameters: Record<string, unknown>, notes: string, evidenceKey: string) => {
    const result = await a10.editRule(payroll, {
      ruleId: rule.id, kind: rule.kind, template: `${rule.template_code} · v${rule.template_version}`,
      ruleSetId: profile!.rule_set_id, priority: rule.priority,
      targeting: targetsAttendance(rule, 'شهري') ? {} : { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters, notes,
    }, { config, evidence: 'shot', evidenceKey })
    saveRule(result, `A-10 شهري ${rule.kind}`)
  }
  await edit(bases.pay_model, { enabled: true, salary: '500.0000', denominator_hours_per_day: 8 },
    'Maint May 2026 monthly basic uses C ÷ (8 × 31 calendar days) = C/248 JOD/hour (PD-364); actual C is stored on each E-3 contract.', 'stage1-a10-maint05-monthly-pay-model')
  await edit(bases.ot_rule, { enabled: true, variant: 'multiplier', multiplier: '1.2500', basic_hourly: '1.0000', basic_denominator: '1.0000',
    premium_denominator: '1.0000', premium_flat_hourly: '1.7500', ot_base_includes_allowances: false, base_override: null },
  'Maint May 2026 overtime = C/248 × 1.25; no base override.', 'stage1-a10-maint05-monthly-ot')
  await edit(bases.rest_day_multiplier, { enabled: true, multiplier: '1.5000' },
    'Maint May 2026 scheduled rest-day work ×1.5.', 'stage1-a10-maint05-monthly-rest')
  await edit(bases.rest_proration, { enabled: true, weighting: 'monthly', nominal_day_hours: 8, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    'Maint May 2026 BR-6a monthly completion rest, nominal day 8 h. Annual and sick leave types and approved leave entries count toward rest under FR-FRI-12.', 'stage1-a10-maint05-monthly-rest-proration')
  await edit(bases.ph_multiplier, { enabled: true, multiplier: '1.5000' },
    'Maint May 2026 recognized public-holiday work ×1.5.', 'stage1-a10-maint05-monthly-ph')
  await edit(bases.holiday_allowance, { enabled: true, source: 'roster_hours_of_day', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    'Maint May 2026 holiday allowance equals roster hours for the day; continuity required; denial_cutoff=0.', 'stage1-a10-maint05-monthly-holiday-allowance')
  await edit(bases.allowance_proration, { enabled: true, numerator: 'worked_days', denominator: 'pattern_days', rounding_dp: 2, cap_percent: '100.0000' },
    'Maint May 2026 allowance proration follows BA: worked_days ÷ pattern_days, 2 dp, 100% cap.', 'stage1-a10-maint05-monthly-allowance-proration')

  const edited = rulesForSet(profile.rule_set_id, 'profile-rules-after')
  const monthly = (kind: string, template: string) => {
    const rows = edited.filter((rule) => rule.kind === kind && rule.template_code === template && hasPlaceholder(rule) && targetsAttendance(rule, 'شهري'))
    if (rows.length !== 1) throw new HarnessError('DATABASE', `Configured profile has ${rows.length} ${kind}/${template} monthly rules.`)
    return rows[0]!
  }
  const monthlyRules = {
    pay_model: monthly('pay_model', 'monthly'), ot_rule: monthly('ot_rule', 'default'),
    rest_day_multiplier: monthly('rest_day_multiplier', 'default'), rest_proration: monthly('rest_proration', 'default'),
    ph_multiplier: monthly('ph_multiplier', 'default'), holiday_allowance: monthly('holiday_allowance', 'default'),
    allowance_proration: monthly('allowance_proration', 'default'),
  }
  if (monthlyRules.pay_model.parameters.enabled !== true || Number(monthlyRules.pay_model.parameters.denominator_hours_per_day) !== 8
    || monthlyRules.ot_rule.parameters.multiplier !== '1.2500' || monthlyRules.ot_rule.parameters.base_override !== null
    || monthlyRules.rest_day_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.rest_proration.parameters.enabled !== true || monthlyRules.rest_proration.parameters.weighting !== 'monthly' || Number(monthlyRules.rest_proration.parameters.nominal_day_hours) !== 8
    || monthlyRules.ph_multiplier.parameters.multiplier !== '1.5000'
    || monthlyRules.holiday_allowance.parameters.source !== 'roster_hours_of_day' || Number(monthlyRules.holiday_allowance.parameters.denial_cutoff) !== 0 || monthlyRules.holiday_allowance.parameters.requires_continuity !== true
    || monthlyRules.allowance_proration.parameters.numerator !== 'worked_days' || monthlyRules.allowance_proration.parameters.denominator !== 'pattern_days') {
    throw new HarnessError('DATABASE', `Maint monthly profile rules differ from the ruling: ${JSON.stringify(monthlyRules)}`)
  }
  const profileDigestAfter = digest(profile.rule_set_id, 'configured-profile-digest-after')
  const expectedCopySignature = rulePayloadSignature(edited, site.id, true)
  const siteSetCandidates = () => JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)
      ORDER BY rs.created_at DESC,rs.id DESC),'[]'::json)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status IN ('draft','active')
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
  `, 'site-rule-set-candidates')) as RuleSetRow[]
  const matchesProfile = (set: RuleSetRow) => rulePayloadSignature(siteRules(set.id, site.id), site.id, false) === expectedCopySignature
  let candidates = siteSetCandidates()
  if (siteInfo().profile_id !== profile.id || !candidates.some(matchesProfile)) {
    const applied = await a11.applyProfileToSite(payroll, { profile: profileName, profileId: profile.id, site: siteName, siteId: site.id,
      reason: 'Apply Maint May 2026 monthly payroll rules to this payroll-only site before import.' },
    { config, evidence: 'shot', evidenceKey: 'stage1-a11-apply-maint05-profile-to-site' })
    saveRule(applied, 'A-11 MAINT05 profile apply')
    candidates = siteSetCandidates()
  }
  if (siteInfo().profile_id !== profile.id) throw new HarnessError('DATABASE', 'A-11 did not attach the Maint profile to the target site.')
  const matching = candidates.filter(matchesProfile).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const targetSet = matching.find((row) => row.status === 'draft') ?? matching.find((row) => row.status === 'active')
  if (!targetSet) throw new HarnessError('DATABASE', `No site rule-set copy matches Maint profile ${profileName}; candidates=${JSON.stringify(candidates)}.`)
  if (targetSet.status === 'draft') {
    activationContext = await createContext(browser, { config, userId: activationLogin })
    const projectManager = await loginAs(activationContext, activationLogin, config)
    const completeness = await a9.runCompleteness(projectManager, { ruleSetId: targetSet.id }, { config, evidence: 'shot', evidenceKey: 'stage1-a12-maint05-completeness' })
    saveRule(completeness, 'A-12 Maint completeness')
    const completion = completeness.json as { errorCount?: number; warningCount?: number; cohortCount?: number }
    if (completion.errorCount !== 0) throw new HarnessError('CONFIGURATION', `A-12 Maint rule errors: ${JSON.stringify(completion)}`)
    const dryRun = await a9.dryRun(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, period: '2026-05' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-maint05-dry-run' })
    saveRule(dryRun, 'A-9 Maint dry run')
    let dryRunReadback: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id WHERE j.rule_set_id=${quote(targetSet.id)} AND j.period='2026-05' ORDER BY j.created_at DESC LIMIT 1`, `dry-run-${attempt + 1}`)
      if (raw) { dryRunReadback = JSON.parse(raw) as Record<string, unknown>; if (dryRunReadback.status === 'complete' || dryRunReadback.status === 'failed') break }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') throw new HarnessError('CONFIGURATION', `Maint May dry run did not complete: ${JSON.stringify(dryRunReadback)}`)
    const preview = await a9.previewActivation(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, effectiveFrom: startDate,
      reason: 'Preview Maint May 2026 site payroll rule activation before import.' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-maint05-activation-preview' })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `Maint activation preview is blocked: ${JSON.stringify(preview)}`)
    const activated = await a9.activateRuleSet(projectManager, { ruleSet: targetSet.id, ruleSetId: targetSet.id, effectiveFrom: startDate,
      reason: 'Activate Maint May 2026 site-scoped payroll rules before import.' }, { config, evidence: 'shot', evidenceKey: 'stage1-a9-maint05-activate' })
    saveRule(activated, 'A-9 Maint activation')
    activationEvidence = { completeness: completion, dryRun: dryRunReadback, activationPreview: preview, activation: activated }
  } else {
    activationEvidence = { status: 'already_active', effectiveFrom: targetSet.effective_from }
  }

  if (digest(baselineSystemId, 'system-digest-after-activation') !== baselineSystemDigestBefore) throw new HarnessError('DATABASE', 'The p0 system rule set changed; Maint rules must remain site scoped.')
  const activeSetRaw = query(`
    SELECT json_build_object('id',rs.id,'name',rs.name,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,'created_at',rs.created_at::text)::text
    FROM rule_set rs WHERE rs.legal_entity_id=${quote(site.legal_entity_id)} AND rs.kind='system' AND rs.status='active' AND rs.effective_from=DATE '${startDate}'
      AND EXISTS (SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',${quote(site.id)}))))
    ORDER BY rs.created_at DESC,rs.id DESC LIMIT 1`, 'active-maint05-rule-set')
  if (!activeSetRaw) throw new HarnessError('DATABASE', 'No active May system snapshot contains the Maint site rules.')
  const activeSet = JSON.parse(activeSetRaw) as RuleSetRow
  const activeRules = siteRules(activeSet.id, site.id)
  const resolve = (kind: string, attendance: string): RuleRow => {
    const rows = activeRules.filter((rule) => rule.kind === kind && targetsAttendance(rule, attendance))
      .sort((a, b) => b.scope_level - a.scope_level || b.priority - a.priority || a.id.localeCompare(b.id))
    if (!rows.length || (rows.length > 1 && rows[0]!.scope_level === rows[1]!.scope_level && rows[0]!.priority === rows[1]!.priority)) {
      throw new HarnessError('DATABASE', `No unique active Maint rule resolves for ${kind}/${attendance}: ${JSON.stringify(rows.slice(0, 2))}`)
    }
    return rows[0]!
  }
  const resolved = Object.fromEntries(['pay_model','ot_rule','rest_day_multiplier','rest_proration','ph_multiplier','holiday_allowance','allowance_proration']
    .map((kind) => [kind, resolve(kind, 'شهري')])) as Record<string, RuleRow>
  const ruleSummary = (rule: RuleRow) => ({ id: rule.id, kind: rule.kind, template: rule.template_code, scopeLevel: rule.scope_level, priority: rule.priority, targeting: rule.targeting, parameters: rule.parameters })
  const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
  const byAlias = new Map(registered.map((person) => [person.alias, person]))
  const sampleValues = ['N01', 'N31'].map((alias) => {
    const person = byAlias.get(alias)
    if (!person?.jobNumber) throw new HarnessError('DATABASE', `Maint rule sample ${alias} has no E-7 job number.`)
    return `(${quote(alias)}::text,${quote(person.jobNumber)}::text)`
  }).join(',')
  const sample = JSON.parse(query(`
    WITH sample(alias,job_number) AS (VALUES ${sampleValues})
    SELECT coalesce(json_agg(json_build_object('alias',x.alias,'personId',p.id,'jobNumber',p.master_job_number,'contractId',ec.id,
      'patternCode',rp.code,'patternId',rp.id,'patternValidFrom',pa.valid_from::text,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
      'attendanceType',ec.attendance_type,'effectiveFrom',ec.effective_from::text,'effectiveTo',ec.effective_to::text,
      'patternPeriodKind',rp.period_kind,'patternPeriodStart',rp.period_start::text) ORDER BY x.alias),'[]'::json)::text
    FROM sample x JOIN person p ON p.master_job_number=x.job_number AND p.archived_at IS NULL
    JOIN employment_contract ec ON ec.person_id=p.id AND ec.site_id=${quote(site.id)} AND ec.effective_from=DATE '${startDate}' AND ec.status='active'
    JOIN pattern_assignment pa ON pa.employment_contract_id=ec.id AND pa.valid_from=DATE '${startDate}'
    JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id AND rp.period_start=DATE '${startDate}'
  `, 'sample-contracts')) as Array<Record<string, unknown>>
  if (sample.length !== 2) throw new HarnessError('DATABASE', `Maint resolved rule readback did not produce two pattern contracts: ${JSON.stringify(sample)}.`)
  const sampleByAlias = new Map(sample.map((row) => [String(row.alias), row]))
  if (!String(sampleByAlias.get('N01')?.patternCode).endsWith('R-3') || !String(sampleByAlias.get('N31')?.patternCode).endsWith('R-1')
    || sample.some((row) => row.attendanceType !== 'شهري' || row.payRateKind !== 'monthly' || row.effectiveFrom !== startDate || row.effectiveTo !== null)
    || sampleByAlias.get('N01')?.patternCode === sampleByAlias.get('N31')?.patternCode) {
    throw new HarnessError('DATABASE', `Maint resolved rule samples differ from the distinct N01/R-3 and N31/R-1 contracts: ${JSON.stringify(sample)}.`)
  }
  const summaryRules = Object.fromEntries(Object.entries(resolved).map(([kind, rule]) => [kind, ruleSummary(rule)]))
  const output = {
    database, client: clientName, entity, site: siteName, siteId: site.id, department: departmentName,
    sourceProfile: sourceProfileName, siteProfile: { name: profileName, id: profile.id, ruleSetId: profile.rule_set_id, attachedToSite: true },
    actors: { profileCloneAndRuleEdits: `${payrollLogin} / scoped payroll via A-11/A-10`, profileApply: `${payrollLogin} / scoped payroll via A-11`, completenessDryRunPreviewActivation: `${activationLogin} / entity-scoped project manager via A-12/A-9` },
    scope: 'Cloned site profile applied to this site; p0 system rule set digest remains unchanged.',
    rules: summaryRules,
    effectiveParams: {
      basicHourly: 'C ÷ (8 × 31) = C/248 JOD/hour (PD-364)',
      restCompletion: { model: 'BR-6a monthly', nominalDayHours: 8, weighting: 'monthly', leaveTypesCount: ['إجازة سنوية','إجازة مرضية'] },
      holidayAllowance: { source: 'roster_hours_of_day', continuity: true, denial_cutoff: 0 },
      publicHolidayWorkMultiplier: '1.5', restDayWorkMultiplier: '1.5', overtimeMultiplier: '1.25',
      allowanceProration: { numerator: 'worked_days', denominator: 'pattern_days', roundingDp: 2, capPercent: '100.0000' },
    },
    resolvedOnContracts: sample.map((row) => ({ ...row, resolvedRules: summaryRules })),
    allowanceProrationFinding: { requested: 'worked_days ÷ pattern_days (BA)', offered: 'worked_days ÷ pattern_days, 2 dp, 100% cap', exact: true },
    sourceProfileDigestBefore: sourceDigestBefore, sourceProfileDigestAfter: digest(sourceProfile.rule_set_id, 'source-profile-digest-after'),
    p0SystemRuleSetId: baselineSystemId, p0SystemRuleDigestBefore: baselineSystemDigestBefore,
    p0SystemRuleDigestAfter: digest(baselineSystemId, 'system-digest-final'), activeRuleSet: activeSet,
    completenessDryRunPreviewActivation: activationEvidence,
    unsupportedRules: [],
    commercialScope: 'Payroll only; no work package, A-4 price list, billed contract, invoice, or billing run.',
  }
  if (output.sourceProfileDigestBefore !== output.sourceProfileDigestAfter || output.p0SystemRuleDigestBefore !== output.p0SystemRuleDigestAfter) {
    throw new HarnessError('DATABASE', 'Source Maint profile or p0 system rule-set digest changed unexpectedly.')
  }
  save(output)
  process.stdout.write(`PASS MAINT05 site monthly payroll rules ${JSON.stringify({ profile: profileName, activeRuleSet: activeSet.id, systemRuleSetUnchanged: true, samples: sample.map((row) => row.alias), activation: activationEvidence })}\n`)
} finally {
  if (activationContext) await closeContext(activationContext)
  await closeContext(payrollContext)
  await browser.close()
}
