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
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon profile setup requires the guarded r2 working database and dedicated ports.')
}

const siteName = 'تضامن'
const startDate = '2026-07-01'
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-r2-rules-${name}`, config }).result.trim()
type RuleRow = {
  id: string
  kind: string
  priority: number
  scope_level: number
  targeting: Record<string, unknown>
  parameters: Record<string, unknown>
  notes: string | null
  template_code: string
  template_version: number
}
type SiteRow = { id: string; name_ar: string; profile_id: string; profile_name: string; profile_rule_set_id: string }
type RuleSetRow = { id: string; status: string; effective_from: string | null; version: number; rules: RuleRow[] }

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function isTargetedToSite(rule: RuleRow, siteId: string): boolean {
  const all = (rule.targeting as { all?: Array<{ op?: string; attr?: string; value?: unknown }> }).all ?? []
  return all.some(condition => condition.op === 'eq' && condition.attr === 'site' && condition.value === siteId)
}

function groups(rows: RuleRow[]): Map<string, RuleRow[]> {
  const result = new Map<string, RuleRow[]>()
  for (const row of rows) {
    const key = `${row.kind}:${row.priority}`
    result.set(key, [...(result.get(key) ?? []), row])
  }
  return result
}

function profileStateLegacy(): { site: SiteRow; profileRules: RuleRow[]; activeRuleSet: RuleSetRow } {
  const raw = query(`
    SELECT json_build_object(
      'site',(SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::json
        FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.name_ar='${exact(siteName)}'),
      'profileRules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
        'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)
        FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule r ON r.rule_set_id=sp.rule_set_id
        JOIN rule_template rt ON rt.id=r.template_id WHERE s.name_ar='${exact(siteName)}' AND r.archived_at IS NULL),
      'activeRuleSet',(SELECT json_build_object('id',rs.id,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,
        'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
          'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)
          FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
            AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',
              (SELECT id FROM site WHERE name_ar='${exact(siteName)}')))))
        FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' AND EXISTS (
          SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.targeting @> jsonb_build_object('all',
            jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',(SELECT id FROM site WHERE name_ar='${exact(siteName)}'))))
        ) ORDER BY rs.created_at DESC LIMIT 1)
    )::text
  `, 'profile-and-active-site-checkpoint')
  const parsed = JSON.parse(raw) as { site: SiteRow | null; profileRules: RuleRow[]; activeRuleSet: RuleSetRow | null }
  if (!parsed.site?.id || !parsed.site.profile_id || !parsed.site.profile_rule_set_id || !parsed.activeRuleSet?.id) {
    throw new HarnessError('DATABASE_GUARD', `Tadamon site/profile/active site rules are incomplete: ${JSON.stringify(parsed)}`)
  }
  return { site: parsed.site, profileRules: parsed.profileRules, activeRuleSet: parsed.activeRuleSet }
}

function profileState(): { site: SiteRow; profileRules: RuleRow[]; activeRuleSet: RuleSetRow } {
  const siteRaw = query(`
    SELECT json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar,'profile_rule_set_id',sp.rule_set_id)::text
    FROM site s JOIN site_profile sp ON sp.id=s.profile_id WHERE s.name_ar='${exact(siteName)}'
  `, 'assigned-site-profile')
  const site = siteRaw ? JSON.parse(siteRaw) as SiteRow : null
  if (!site?.id || !site.profile_id || !site.profile_rule_set_id) throw new HarnessError('DATABASE_GUARD', `Tadamon site/profile is incomplete: ${siteRaw}`)
  const profileRules = JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id
    WHERE r.rule_set_id='${exact(site.profile_rule_set_id)}' AND r.archived_at IS NULL
  `, 'assigned-profile-rules')) as RuleRow[]
  const activeRaw = query(`
    SELECT json_build_object('id',rs.id,'status',rs.status,'effective_from',rs.effective_from::text,'version',rs.version,
      'rules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
        'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)
        FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
          AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}')))))::text
    FROM rule_set rs WHERE rs.kind='system' AND rs.status='active' AND EXISTS (
      SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='pay_model'
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.id)}')))
    ) ORDER BY rs.created_at DESC LIMIT 1
  `, 'active-site-rule-set')
  const activeRuleSet = activeRaw ? JSON.parse(activeRaw) as RuleSetRow : null
  if (!activeRuleSet?.id) throw new HarnessError('DATABASE_GUARD', 'No active site-scoped rule set was found for Tadamon.')
  return { site, profileRules, activeRuleSet }
}

function draftSiteRules(ruleSetId: string, siteId: string): RuleRow[] {
  return JSON.parse(query(`
    SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
      'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind,r.id),'[]'::json)::text
    FROM rule r JOIN rule_template rt ON rt.id=r.template_id
    WHERE r.rule_set_id='${exact(ruleSetId)}' AND r.archived_at IS NULL
      AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(siteId)}')))
  `, 'site-targeted-successor-rules')) as RuleRow[]
}

const initial = profileState()
const site = initial.site
const profileRules = initial.profileRules
if (profileRules.length === 0) throw new HarnessError('DATABASE_GUARD', 'The assigned Tadamon site profile has no active rules.')
const profileRuleCounts = new Map<string, number>()
for (const rule of profileRules) profileRuleCounts.set(rule.kind, (profileRuleCounts.get(rule.kind) ?? 0) + 1)
const repeatedProfileKinds = [...profileRuleCounts].filter(([, count]) => count !== 1)
if (repeatedProfileKinds.length) throw new HarnessError('DATABASE_GUARD', `The assigned profile already has duplicate kinds: ${JSON.stringify(repeatedProfileKinds)}`)
const required = (kind: string): RuleRow => {
  const found = profileRules.filter(rule => rule.kind === kind)
  if (found.length !== 1) throw new HarnessError('DATABASE_GUARD', `The Tadamon profile needs exactly one ${kind} rule; found ${found.length}.`)
  return found[0]!
}

const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
let appliedRuleSetId = ''
let runEvidence: Record<string, unknown> = {
  database: config.expectedDb,
  site,
  profileRuleSetId: site.profile_rule_set_id,
  activeRuleSetBefore: initial.activeRuleSet,
  profileRulesBefore: profileRules,
  billing: 'out of scope; payroll only',
}
try {
  const page = await loginAs(payrollContext, 'U-104', config)
  const payModel = required('pay_model')
  const classification = required('classification_source')
  const overtime = required('ot_rule')
  const restProration = required('rest_proration')
  const holidayAllowance = required('holiday_allowance')

  if (payModel.template_code !== 'all_or_prorate') throw new HarnessError('DATABASE_GUARD', `Tadamon profile pay_model is ${payModel.template_code}, expected all_or_prorate.`)
  if (classification.parameters.source !== 'roster_comparison'
    || stable(classification.parameters.weekday_as_holiday) !== '[]'
    || stable(classification.parameters.date_overrides) !== '[]') {
    throw new HarnessError('DATABASE_GUARD', `Tadamon profile classification is not roster comparison with no July holidays: ${JSON.stringify(classification.parameters)}`)
  }

  const payModelSave = await a10.editRule(page, {
    ruleId: payModel.id,
    kind: 'pay_model',
    template: 'all_or_prorate · v1',
    ruleSetId: site.profile_rule_set_id,
    priority: payModel.priority,
    targeting: {},
    parameters: { enabled: true, threshold_hours: '0.0000', threshold_source: 'pattern' },
    notes: 'Tadamon July 2026 CONVENTION PD-432: all-or-prorate threshold comes from the assigned pattern (T 260 h, TT 310 h, BB per-person cycle).',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a10-pay-model-all-or-prorate' })
  if (payModelSave.status < 200 || payModelSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save all_or_prorate (${payModelSave.status}).`)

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
    ruleSetId: site.profile_rule_set_id,
    priority: overtime.priority,
    targeting: {},
    parameters: overtimeParameters,
    notes: 'Tadamon July 2026 CONVENTION: retain the seeded 1.25 multiplier; no roster excess is expected and manual JOD OT amounts are not entered.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a10-ot-rule' })
  if (overtimeSave.status < 200 || overtimeSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save the Tadamon overtime rule (${overtimeSave.status}).`)

  const restProrationSave = await a10.editRule(page, {
    ruleId: restProration.id,
    kind: 'rest_proration',
    template: 'default · v2',
    ruleSetId: site.profile_rule_set_id,
    priority: restProration.priority,
    targeting: {},
    parameters: { enabled: false, weighting: 'none', nominal_day_hours: 10, min_qualifying_days: 0, partial_week_handling: 'weighted' },
    notes: 'Tadamon July 2026 CONVENTION: rest proration none (corpus 07-tadamon.py; Friday slots are empty in all 36 rows). Nominal day 10 h matches TAD-10H. OR-02 remains only for T18 paid-rest eligibility.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a10-rest-proration-none' })
  if (restProrationSave.status < 200 || restProrationSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save Tadamon rest_proration none (${restProrationSave.status}).`)

  const holidayAllowanceSave = await a10.editRule(page, {
    ruleId: holidayAllowance.id,
    kind: 'holiday_allowance',
    template: 'default · v2',
    ruleSetId: site.profile_rule_set_id,
    priority: holidayAllowance.priority,
    targeting: {},
    parameters: { enabled: false, source: 'none', bonus_multiplier: '1.0000', fixed_hours_per_day: 8, denial_cutoff: 0, requires_continuity: true },
    notes: 'Tadamon July 2026 CONVENTION: holiday allowance none; July has no public holiday and the workbook has no holiday allowance (corpus 07-tadamon.py; PRD §4.3).',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a10-holiday-allowance-none' })
  if (holidayAllowanceSave.status < 200 || holidayAllowanceSave.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 did not save Tadamon holiday_allowance none (${holidayAllowanceSave.status}).`)

  const afterProfile = profileState()
  const checked = (kind: string): RuleRow => {
    const found = afterProfile.profileRules.filter(rule => rule.kind === kind)
    if (found.length !== 1) throw new HarnessError('DATABASE_GUARD', `After A-10 the Tadamon profile needs exactly one ${kind} rule; found ${found.length}.`)
    return found[0]!
  }
  const readPayModel = checked('pay_model')
  const readClassification = checked('classification_source')
  const readOvertime = checked('ot_rule')
  const readRestProration = checked('rest_proration')
  const readHolidayAllowance = checked('holiday_allowance')
  if (readPayModel.template_code !== 'all_or_prorate' || readPayModel.parameters.enabled !== true || readPayModel.parameters.threshold_source !== 'pattern'
    || readClassification.parameters.source !== 'roster_comparison' || stable(readClassification.parameters.weekday_as_holiday) !== '[]'
    || stable(readClassification.parameters.date_overrides) !== '[]' || readOvertime.parameters.multiplier !== '1.2500'
    || readRestProration.parameters.enabled !== false || readRestProration.parameters.weighting !== 'none' || Number(readRestProration.parameters.nominal_day_hours) !== 10
    || readHolidayAllowance.parameters.enabled !== false || readHolidayAllowance.parameters.source !== 'none') {
    throw new HarnessError('DATABASE_GUARD', `Tadamon A-10 site-profile readback did not match conventions: ${JSON.stringify(afterProfile.profileRules)}`)
  }
  runEvidence = {
    ...runEvidence,
    profileRulesAfterA10: afterProfile.profileRules,
    classificationPreserved: { source: readClassification.parameters.source, weekday_as_holiday: readClassification.parameters.weekday_as_holiday, date_overrides: readClassification.parameters.date_overrides, standard_day_hours: readClassification.parameters.standard_day_hours },
    ruleSaveResponses: { payModelSave, overtimeSave, restProrationSave, holidayAllowanceSave },
  }

  const beforeApplyIds = new Set(JSON.parse(query(`SELECT coalesce(json_agg(id),'[]'::json)::text FROM rule_set WHERE kind='system'`, 'rule-set-ids-before-apply')) as string[])
  const apply = await a11.applyProfileToSite(page, {
    profile: site.profile_name,
    site: siteName,
    reason: 'Apply the corrected Tadamon July 2026 payroll rules to this site only before import; all-or-prorate uses pattern hours, rest proration and holiday allowance are none.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a11-apply-profile' })
  if (apply.status < 200 || apply.status >= 300) throw new HarnessError('API_NON_2XX', `A-11 did not apply the Tadamon profile (${apply.status}).`)
  const applyBody = apply.json as { rule_set_id?: string }
  appliedRuleSetId = applyBody.rule_set_id ?? ''
  if (!appliedRuleSetId) {
    const newIds = JSON.parse(query(`SELECT coalesce(json_agg(id),'[]'::json)::text FROM rule_set WHERE kind='system' AND status='draft'`, 'new-rule-set-after-apply')) as string[]
    const created = newIds.filter(id => !beforeApplyIds.has(id))
    if (created.length !== 1) throw new HarnessError('DATABASE_GUARD', `A-11 apply created ${created.length} successor drafts; refusing to guess.`)
    appliedRuleSetId = created[0]!
  }

  const profileRulesAfterA10 = afterProfile.profileRules
  const successorBeforeDedupe = draftSiteRules(appliedRuleSetId, site.id)
  const expectedByKey = new Map(profileRulesAfterA10.map(rule => [`${rule.kind}:${rule.priority}`, rule]))
  const duplicateGroupsBefore = [...groups(successorBeforeDedupe)].filter(([, rows]) => rows.length > 1)
  const archivedDuplicates: Array<{ kind: string; priority: number; ruleId: string }> = []
  for (const [key, rows] of duplicateGroupsBefore) {
    const [kind, priorityRaw] = key.split(':')
    const expected = expectedByKey.get(key)
    if (!expected) throw new HarnessError('DATABASE_GUARD', `A-11 successor has duplicate site rule ${key} with no matching profile rule.`)
    const matches = rows.filter(row => row.template_code === expected.template_code && stable(row.parameters) === stable(expected.parameters))
    if (matches.length === 0) throw new HarnessError('DATABASE_GUARD', `A-11 successor lacks the configured profile version for ${key}.`)
    const keep = matches.sort((left, right) => left.id.localeCompare(right.id))[0]!
    for (const duplicate of rows.filter(row => row.id !== keep.id)) {
      const archived = await a10.archiveRule(page, { ruleSetId: appliedRuleSetId, ruleId: duplicate.id }, { config, evidence: 'none' })
      if (archived.status < 200 || archived.status >= 300) throw new HarnessError('API_NON_2XX', `A-10 could not remove superseded site rule ${duplicate.id} (${archived.status}).`)
      archivedDuplicates.push({ kind: kind!, priority: Number(priorityRaw), ruleId: duplicate.id })
    }
  }
  const successorRules = draftSiteRules(appliedRuleSetId, site.id)
  const remainingDuplicates = [...groups(successorRules)].filter(([, rows]) => rows.length > 1).map(([key, rows]) => ({ key, count: rows.length }))
  if (remainingDuplicates.length) throw new HarnessError('DATABASE_GUARD', `A-11 successor still has ambiguous same-priority site rules: ${JSON.stringify(remainingDuplicates)}`)
  for (const [key, expected] of expectedByKey) {
    const matches = successorRules.filter(row => `${row.kind}:${row.priority}` === key && row.template_code === expected.template_code && stable(row.parameters) === stable(expected.parameters))
    if (matches.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected exactly one configured site-targeted copy for ${key}; found ${matches.length}.`)
  }
  runEvidence = { ...runEvidence, apply, appliedRuleSetId, duplicateGroupsBefore: duplicateGroupsBefore.map(([key, rows]) => ({ key, count: rows.length })), archivedSiteScopedDuplicates: archivedDuplicates, successorSiteRulesAfterDedupe: successorRules }

  const rulesOwner = await createContext(browser, { config, userId: 'U-140' })
  try {
    const rulesPage = await loginAs(rulesOwner, 'U-140', config)
    const completeness = await a9.runCompleteness(rulesPage, { ruleSetId: appliedRuleSetId }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a12-rule-completeness' })
    if (completeness.status < 200 || completeness.status >= 300) throw new HarnessError('API_NON_2XX', `A-12 completeness returned ${completeness.status}.`)
    const completenessBody = completeness.json as { error_count?: number; warning_count?: number; cohort_count?: number }
    if (typeof completenessBody.error_count !== 'number' || completenessBody.error_count !== 0) {
      throw new HarnessError('CONFIGURATION', `Tadamon A-12 completeness has errors: ${JSON.stringify(completenessBody)}`)
    }
    const dryRun = await a9.dryRun(rulesPage, { ruleSet: appliedRuleSetId, ruleSetId: appliedRuleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-dry-run' })
    if (dryRun.status < 200 || dryRun.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 July dry run returned ${dryRun.status}.`)
    let dryRunReadback: { status?: string; error?: unknown; report_id?: string; report_status?: string; row_count?: number; summary?: Record<string, unknown> } | null = null
    for (let attempt = 0; attempt < 90; attempt++) {
      const raw = query(`
        SELECT json_build_object('status',j.status,'error',j.error,'report_id',j.report_id,
          'report_status',dr.status,'row_count',dr.row_count,'summary',dr.summary)::text
        FROM dry_run_job j LEFT JOIN dry_run_report dr ON dr.id=j.report_id
        WHERE j.rule_set_id='${exact(appliedRuleSetId)}' AND j.period='2026-07' ORDER BY j.created_at DESC LIMIT 1
      `, `dry-run-job-${attempt + 1}`)
      if (raw) {
        dryRunReadback = JSON.parse(raw) as typeof dryRunReadback
        if (dryRunReadback?.status === 'complete' || dryRunReadback?.status === 'failed') break
      }
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    if (!dryRunReadback || dryRunReadback.status !== 'complete' || dryRunReadback.report_status !== 'complete') {
      throw new HarnessError('CONFIGURATION', `A-9 July dry run did not complete cleanly: ${JSON.stringify(dryRunReadback)}`)
    }
    const preview = await a9.previewActivation(rulesPage, {
      ruleSet: appliedRuleSetId,
      ruleSetId: appliedRuleSetId,
      effectiveFrom: startDate,
      reason: 'Activate the corrected Tadamon site-only July 2026 payroll rules before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-activation-preview' })
    if (!preview.allowed || preview.confirmDisabled) throw new HarnessError('CONFIGURATION', `A-9 activation preview is blocked: ${JSON.stringify(preview)}`)
    const activation = await a9.activateRuleSet(rulesPage, {
      ruleSet: appliedRuleSetId,
      ruleSetId: appliedRuleSetId,
      effectiveFrom: startDate,
      reason: 'Tadamon July 2026 CONVENTION: activate the site-scoped all-or-prorate pattern threshold, no rest proration, no holiday allowance, and roster-based classification before import.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-r2-a9-activate-rules' })
    if (activation.status < 200 || activation.status >= 300) throw new HarnessError('API_NON_2XX', `A-9 rule activation returned ${activation.status}.`)
    runEvidence = { ...runEvidence, completeness: { response: completeness, summary: completenessBody }, dryRun: { response: dryRun, readback: dryRunReadback }, activationPreview: preview, activation, ruleOwner: 'U-140/project_manager' }
  } finally {
    await closeContext(rulesOwner)
  }
} finally {
  await closeContext(payrollContext)
  await browser.close()
}

const finalReadback = JSON.parse(query(`
  SELECT json_build_object('database',current_database(),'ruleSet',json_build_object('id',rs.id,'kind',rs.kind,'status',rs.status,
    'effective_from',rs.effective_from::text,'version',rs.version,'forked_from_id',rs.forked_from_id),
    'site',json_build_object('id',s.id,'name_ar',s.name_ar,'profile_id',sp.id,'profile_name',sp.name_ar),
    'siteRules',(SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'scope_level',r.scope_level,
      'targeting',r.targeting,'parameters',r.parameters,'template_code',rt.code,'template_version',rt.template_version) ORDER BY r.kind),'[]'::json)
      FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
        AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id))))::text
  FROM rule_set rs CROSS JOIN site s JOIN site_profile sp ON sp.id=s.profile_id
  WHERE rs.id='${exact(appliedRuleSetId)}' AND s.name_ar='${exact(siteName)}'
`, 'final-activated-site-rules')) as { database: string; ruleSet: { id: string; status: string; effective_from: string }; site: SiteRow; siteRules: RuleRow[] }
if (finalReadback.database !== config.expectedDb || finalReadback.ruleSet.status !== 'active' || finalReadback.ruleSet.effective_from !== startDate) {
  throw new HarnessError('DATABASE_GUARD', `Tadamon site rules are not active for July 1: ${JSON.stringify(finalReadback)}`)
}
for (const kind of ['pay_model', 'classification_source', 'ot_rule', 'rest_proration', 'holiday_allowance']) {
  const rows = finalReadback.siteRules.filter(rule => rule.kind === kind)
  if (rows.length !== 1) throw new HarnessError('DATABASE_GUARD', `Expected one activated site override for ${kind}; found ${rows.length}.`)
}
const finalPayModel = finalReadback.siteRules.find(rule => rule.kind === 'pay_model')!
const finalRest = finalReadback.siteRules.find(rule => rule.kind === 'rest_proration')!
const finalHoliday = finalReadback.siteRules.find(rule => rule.kind === 'holiday_allowance')!
const finalClass = finalReadback.siteRules.find(rule => rule.kind === 'classification_source')!
if (finalPayModel.template_code !== 'all_or_prorate' || finalPayModel.parameters.threshold_source !== 'pattern'
  || finalRest.parameters.enabled !== false || finalRest.parameters.weighting !== 'none' || Number(finalRest.parameters.nominal_day_hours) !== 10
  || finalHoliday.parameters.enabled !== false || finalHoliday.parameters.source !== 'none'
  || finalClass.parameters.source !== 'roster_comparison' || stable(finalClass.parameters.weekday_as_holiday) !== '[]') {
  throw new HarnessError('DATABASE_GUARD', `Activated site overrides differ from Tadamon conventions: ${JSON.stringify(finalReadback.siteRules)}`)
}
runEvidence = {
  ...runEvidence,
  finalReadback,
  finalRuleChanges: [
    { kind: 'pay_model', scope: 'Tadamon site', before: 'all_or_prorate / pattern threshold already present; re-saved with PD-432 notes', after: finalPayModel.parameters },
    { kind: 'rest_proration', scope: 'Tadamon site', before: { enabled: true, weighting: 'none', nominal_day_hours: 8 }, after: finalRest.parameters },
    { kind: 'holiday_allowance', scope: 'Tadamon site', before: { enabled: true, source: 'roster_hours_of_day' }, after: finalHoliday.parameters },
    { kind: 'classification_source', scope: 'Tadamon site', before: 'roster_comparison, no holiday weekdays, standard_day_hours=10', after: finalClass.parameters },
    { kind: 'ot_rule', scope: 'Tadamon site', before: '1.25 multiplier', after: finalReadback.siteRules.find(rule => rule.kind === 'ot_rule')?.parameters },
  ],
  convention: 'Existing Tadamon site profile was edited with A-10, applied to the Tadamon site with A-11, redundant old site-targeted rows in the A-11 successor were archived through A-10, then A-12 completeness, A-9 dry run, activation preview, and activation were completed before import. No broad legal-entity/system rule was changed.',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-r2-site-rules.json'), `${JSON.stringify(runEvidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS Tadamon r2 site rules ${JSON.stringify({ profile: site.profile_name, appliedRuleSetId, siteRuleCount: finalReadback.siteRules.length })}\n`)
