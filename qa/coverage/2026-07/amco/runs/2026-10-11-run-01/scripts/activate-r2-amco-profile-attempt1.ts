import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) throw new Error('A-9 activation requires the guarded r2 database on 3560/4733.')
const runDir = config.runDir
const apply = JSON.parse(readFileSync(path.join(runDir, 'data/amco-profile-apply-r2.json'), 'utf8')) as { response: { json: { rule_set_id: string } }; afterSite: { site_id: string; code: string } }
const ruleSetId = apply.response.json.rule_set_id
const siteId = apply.afterSite.site_id
const people = JSON.parse(readFileSync(path.join(runDir, 'data/contracts.json'), 'utf8')) as { rows: Array<{ person_id: string }> }
const personIds = [...new Set(people.rows.map(row => row.person_id))]
const personList = personIds.map(id => `'${id.replaceAll("'", "''")}'`).join(',')

const scopedRulesRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,
    'targeting',r.targeting,'scope_level',r.scope_level,'parameters',r.parameters,'notes',r.notes)
    ORDER BY r.kind,r.priority),'[]'::json)::text
  FROM rule r WHERE r.rule_set_id='${ruleSetId}' AND r.archived_at IS NULL
    AND r.kind IN ('classification_source','billing_ot')
`, { name: 'amco-r2-applied-rules-scope-before-activation', config }).result.trim()
const scopedRules = JSON.parse(scopedRulesRaw) as Array<{ kind: string; targeting: { all?: Array<{ attr?: string; op?: string; value?: string }> }; parameters: Record<string, unknown> }>
const amcoRules = scopedRules.filter(rule => rule.targeting.all?.some(condition => condition.attr === 'site' && condition.op === 'eq' && condition.value === siteId))
if (!amcoRules.some(rule => rule.kind === 'classification_source' && rule.parameters.source === 'checkout_threshold'
    && JSON.stringify(rule.parameters.weekday_as_holiday) === '[5]')
  || !amcoRules.some(rule => rule.kind === 'billing_ot' && rule.parameters.source === 'by_checkout_time')) {
  throw new Error(`A-11 successor does not contain both requested AMCO-site billing rules: ${JSON.stringify({ amcoRules, allRules: scopedRules })}`)
}
const julyHolidaysRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',h.date::text,'name_ar',h.name_ar,
    'calendar_id',h.calendar_id,'confirmed_at',h.confirmed_at::text)
    ORDER BY h.date),'[]'::json)::text
  FROM holiday h WHERE h.date >= DATE '2026-07-01' AND h.date < DATE '2026-08-01' AND h.archived_at IS NULL
`, { name: 'amco-r2-july-holiday-calendar', config }).result.trim()
const julyHolidays = JSON.parse(julyHolidaysRaw) as Array<Record<string, unknown>>

const coverageSql = `
  WITH contract_ids AS (
    SELECT array_agg(ec.id ORDER BY ec.id) AS ids
      FROM employment_contract ec WHERE ec.person_id IN (${personList})
        AND ec.effective_from < DATE '2026-08-01'
        AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
  ), coverage AS (
    SELECT * FROM classification_coverage((SELECT ids FROM contract_ids), DATE '2026-07-01', DATE '2026-07-31')
  )
  SELECT json_build_object('records',COALESCE(sum(records),0)::int,'classified',COALESCE(sum(classified),0)::int,
    'missing',COALESCE(sum(missing),0)::int,'stale',COALESCE(sum(stale),0)::int,'halted',COALESCE(sum(halted),0)::int)::text
  FROM coverage
`
const beforeCoverage = JSON.parse(readonlyQuery(coverageSql, { name: 'amco-r2-classification-coverage-before-a9-activation', config }).result.trim()) as Record<string, number>

const browser = await launchBrowser(config)
const authorContext = await createContext(browser, { config, userId: 'U-104' })
let completeness: { status: number; json: unknown }
let dryRun: { status: number; json: unknown }
try {
  const page = await loginAs(authorContext, 'U-104', config)
  completeness = await a9.runCompleteness(page, { ruleSetId }, { config, evidence: 'shot', evidenceKey: 'r2-a9-profile-completeness' })
  dryRun = await a9.dryRun(page, { ruleSet: ruleSetId, ruleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'r2-a9-profile-dry-run' })
} finally {
  await closeContext(authorContext)
}

const ownerContext = await createContext(browser, { config, userId: 'U-140' })
let preview: { ruleSet: string; effectiveFrom: string; allowed: boolean; confirmDisabled: boolean; message: string }
let activation: { status: number; json: unknown } | undefined
let readback: Record<string, unknown> | undefined
try {
  const page = await loginAs(ownerContext, 'U-140', config)
  const reason = 'Activate the AMCO site-targeted checkout-threshold profile before any July sheet reaches client-final.'
  preview = await a9.previewActivation(page, { ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'shot', evidenceKey: 'r2-a9-activation-preview' })
  if (!preview.allowed || preview.confirmDisabled) {
    const refusal = { database: config.expectedDb, actor: 'U-140/project_manager', ruleSetId, siteId, scopedRules, amcoRules, julyHolidays, beforeCoverage, completeness, dryRun, preview, activated: false }
    const out = path.join(runDir, 'data/amco-rule-activation-r2.json')
    mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
    writeFileSync(out, `${JSON.stringify(refusal, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`A-9 activation preview refused ${JSON.stringify(preview)}\n`)
    process.exitCode = 2
  } else {
    activation = await a9.activateRuleSet(page, { ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'shot', evidenceKey: 'r2-a9-amco-profile-activated' })
    readback = JSON.parse(readonlyQuery(`
      SELECT json_build_object('id',rs.id,'legal_entity_id',rs.legal_entity_id,'name',rs.name,
        'kind',rs.kind,'status',rs.status,'version',rs.version,'effective_from',rs.effective_from::text,
        'effective_to',rs.effective_to::text,'forked_from_id',rs.forked_from_id,
        'activated_by',rs.activated_by,'activated_at',rs.activated_at::text,'dry_run_report_id',rs.dry_run_report_id,
        'completeness_report_id',rs.completeness_report_id)::text
      FROM rule_set rs WHERE rs.id='${ruleSetId}'
    `, { name: 'amco-r2-activated-system-rule-set-readback', config }).result.trim()) as Record<string, unknown>
  }
} finally {
  await closeContext(ownerContext)
  await browser.close()
}
if (activation && readback) {
  if (readback.status !== 'active' || readback.effective_from !== '2026-07-01') throw new Error(`A-9 SQL activation readback mismatch: ${JSON.stringify(readback)}`)
}
const afterCoverage = JSON.parse(readonlyQuery(coverageSql, { name: 'amco-r2-classification-coverage-after-a9-activation', config }).result.trim()) as Record<string, number>
const output = { database: config.expectedDb, activationPath: 'A-11 AMCO site profile applied → successor system draft v2 → A-9 activation; site-scoped rules remain scoped to AMCO-HK-SITE', actor: 'U-104 author / U-140 activation', ruleSetId, siteId, scopedRules, amcoRules, julyHolidays, holidayExpected: 'none in July 2026; K-201 absent', beforeCoverage, completeness, dryRun, preview, activation, readback, afterCoverage }
const out = path.join(runDir, 'data/amco-rule-activation-r2.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
if (activation) process.stdout.write(`PASS A-9 activated AMCO-site-profile successor ${JSON.stringify({ ruleSetId, beforeCoverage, afterCoverage, holidayCount: julyHolidays.length })}\n`)
