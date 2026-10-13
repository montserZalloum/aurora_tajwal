import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('A-12/A-9 follow-up requires guarded r2 DB.')
const runDir = config.runDir
const apply = JSON.parse(readFileSync(path.join(runDir, 'data/amco-profile-apply-r2.json'), 'utf8')) as { response: { json: { rule_set_id: string } }; afterSite: { site_id: string; code: string } }
const ruleSetId = apply.response.json.rule_set_id
const siteId = apply.afterSite.site_id
const people = JSON.parse(readFileSync(path.join(runDir, 'data/contracts.json'), 'utf8')) as { rows: Array<{ person_id: string }> }
const personList = [...new Set(people.rows.map(row => row.person_id))].map(id => `'${id.replaceAll("'", "''")}'`).join(',')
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
const readCoverage = (name: string) => JSON.parse(readonlyQuery(coverageSql, { name, config }).result.trim()) as Record<string, number>
const preAckCoverage = readCoverage('amco-r2-coverage-before-warning-ack')
const initialActivationRefusal = {
  actor: 'U-140/project_manager', action: '@tajwal/e2e/actions a9.activateRuleSet', http_status: 409,
  code: 'WarningsUnacknowledged', warningCount: 9, unacknowledgedCodes: ['missing_price_list_item'],
  evidence: 'screenshots/r2-a9-amco-profile-activated.png',
  disposition: 'A-12 owning-role acknowledgement of the visible missing-price-list warning; price list remains after successful activation per orchestrator order.',
}

const browser = await launchBrowser(config)
const authorContext = await createContext(browser, { config, userId: 'U-152' })
let acknowledgement: { status: number; json: unknown }
try {
  const page = await loginAs(authorContext, 'U-152', config)
  acknowledgement = await a12.acknowledgeWarning(page, { ruleSetId, code: 'missing_price_list_item' }, { config, evidence: 'shot', evidenceKey: 'r2-a12-price-list-warning-acknowledged' })
} finally {
  await closeContext(authorContext)
}
const reportRaw = readonlyQuery(`
  SELECT json_build_object('id',cr.id,'rule_set_id',cr.rule_set_id,'version_hash',cr.version_hash,
    'error_count',cr.error_count,'warning_count',cr.warning_count,'rows',cr.rows,
    'acknowledged_warnings',cr.acknowledged_warnings,'acknowledged_by',cr.acknowledged_by,
    'acknowledged_at',cr.acknowledged_at::text)::text
  FROM completeness_report cr WHERE cr.rule_set_id='${ruleSetId}' ORDER BY cr.ran_at DESC LIMIT 1
`, { name: 'amco-r2-completeness-warning-ack-readback', config }).result.trim()
const completeness = JSON.parse(reportRaw) as { id: string; warning_count: number; acknowledged_warnings: string[]; acknowledged_by: string; rows: Array<{ code: string; severity: string }> }
if (!completeness.acknowledged_warnings.includes('missing_price_list_item') || !completeness.acknowledged_by) {
  throw new Error(`A-12 warning acknowledgement readback mismatch: ${JSON.stringify(completeness)}`)
}
const dryRunRaw = readonlyQuery(`
  SELECT json_build_object('id',dr.id,'rule_set_id',dr.rule_set_id,'period',dr.period,
    'status',dr.status,'row_count',dr.row_count,'summary',dr.summary,'skipped',dr.skipped,'ran_at',dr.ran_at::text)::text
  FROM dry_run_report dr WHERE dr.rule_set_id='${ruleSetId}' ORDER BY dr.ran_at DESC LIMIT 1
`, { name: 'amco-r2-dry-run-readback', config }).result.trim()
const dryRunReadback = JSON.parse(dryRunRaw) as Record<string, unknown>

const ownerContext = await createContext(browser, { config, userId: 'U-140' })
let preview: { ruleSet: string; effectiveFrom: string; allowed: boolean; confirmDisabled: boolean; message: string }
let activation: { status: number; json: unknown }
try {
  const page = await loginAs(ownerContext, 'U-140', config)
  const reason = 'Activate the AMCO site-targeted checkout-threshold profile before any July sheet reaches client-final.'
  preview = await a9.previewActivation(page, { ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'shot', evidenceKey: 'r2-a9-activation-preview-after-ack' })
  if (!preview.allowed || preview.confirmDisabled) throw new Error(`A-9 preview remains blocked after warning acknowledgement: ${JSON.stringify(preview)}`)
  activation = await a9.activateRuleSet(page, { ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'shot', evidenceKey: 'r2-a9-amco-profile-activated' })
} finally {
  await closeContext(ownerContext)
  await browser.close()
}
const setRaw = readonlyQuery(`
  SELECT json_build_object('id',rs.id,'legal_entity_id',rs.legal_entity_id,'name',rs.name,
    'kind',rs.kind,'status',rs.status,'version',rs.version,'effective_from',rs.effective_from::text,
    'effective_to',rs.effective_to::text,'forked_from_id',rs.forked_from_id,'activated_by',rs.activated_by,
    'activated_at',rs.activated_at::text,'dry_run_report_id',rs.dry_run_report_id,
    'completeness_report_id',rs.completeness_report_id)::text
  FROM rule_set rs WHERE rs.id='${ruleSetId}'
`, { name: 'amco-r2-activated-rule-set-readback', config }).result.trim()
const ruleSet = JSON.parse(setRaw) as Record<string, unknown>
if (ruleSet.status !== 'active' || ruleSet.effective_from !== '2026-07-01') throw new Error(`A-9 activation readback mismatch: ${JSON.stringify(ruleSet)}`)
const postActivationCoverage = readCoverage('amco-r2-coverage-after-a9-activation')
const julyHolidays = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('date',h.date::text,'name_ar',h.name_ar) ORDER BY h.date),'[]'::json)::text
    FROM holiday h WHERE h.date >= DATE '2026-07-01' AND h.date < DATE '2026-08-01' AND h.archived_at IS NULL
`, { name: 'amco-r2-july-holiday-readback', config }).result.trim()) as Array<Record<string, unknown>>
const result = {
  database: config.expectedDb,
  ruleSetId,
  scope: { profile: 'AMCO — July 2026 billing profile', siteCode: apply.afterSite.code, siteId, ruleSetKind: 'system successor created by A-11 apply', legalEntityId: ruleSet.legal_entity_id },
  initialActivationRefusal,
  dryRun: dryRunReadback,
  warningAcknowledgement: { actor: 'U-152/system_administrator', response: acknowledgement, readback: completeness },
  preview, activation: { actor: 'U-140/project_manager', response: activation },
  activeRuleSetReadback: ruleSet,
  julyHolidays,
  julyHolidayExpected: 'none; therefore K-201 is not present',
  coverage: { beforeActivation: preAckCoverage, afterActivation: postActivationCoverage },
}
const out = path.join(runDir, 'data/amco-rule-activation-r2.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-12/A-9 warning ack and activation ${JSON.stringify({ ruleSetId, preAckCoverage, postActivationCoverage, julyHolidayCount: julyHolidays.length })}\n`)
