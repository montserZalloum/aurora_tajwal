import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { a9, a12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('A-9 activation requires the guarded R04 database.')
const ruleSetId = '01M41FZTCDP09596N7RK671BJZ'
const ruleSet = 'Tajwal — system rule set v1'
const siteId = '01M41FVHEA60H1WKWB174C2E6Z'

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const acknowledgement = await a12.acknowledgeWarning(page, { ruleSetId, code: 'missing_price_list_item' }, {
    config, evidence: 'full', evidenceKey: 'R04-A12-missing-price-warning-acknowledgement',
  })
  if (acknowledgement.status < 200 || acknowledgement.status >= 300) throw new Error(`A-12 warning acknowledgement returned HTTP ${acknowledgement.status}.`)

  const latest = readonlyQuery(
    `SELECT json_build_object('id',cr.id,'warningCount',cr.warning_count,'errorCount',cr.error_count,
      'acknowledgedWarnings',cr.acknowledged_warnings,'acknowledgedBy',cr.acknowledged_by,'rows',cr.rows)
     FROM completeness_report cr WHERE cr.rule_set_id='${ruleSetId}' ORDER BY cr.ran_at DESC LIMIT 1`,
    { name: 'r04-a9-completeness-acknowledged-readback', config },
  ).result.trim()
  if (!latest) throw new Error('A-12 warning acknowledgement has no completeness report read-back.')
  const completeness = JSON.parse(latest) as { id: string; warningCount: number; errorCount: number; acknowledgedWarnings: string[]; acknowledgedBy: string | null; rows: unknown[] }
  if (completeness.errorCount !== 0 || !completeness.acknowledgedWarnings.includes('missing_price_list_item')) {
    throw new Error(`A-12 did not acknowledge the only warning code with no errors: ${latest}`)
  }

  const preview = await a9.previewActivation(page, { ruleSet, ruleSetId, effectiveFrom: '2026-07-01' }, { config, evidence: 'shot', evidenceKey: 'R04-A9-July-activation-preview' })
  if (!preview.allowed) throw new Error(`A-9 July activation remains refused after the visible warning acknowledgement: ${JSON.stringify(preview)}`)
  const activated = await a9.activateRuleSet(page, {
    ruleSet, ruleSetId, effectiveFrom: '2026-07-01',
    reason: 'تفعيل قواعد QA Phosphate لشهر تموز لإثبات سياسة غياب أيام العمل ومسار الرواتب والفوترة في Run 04.',
  }, { config, evidence: 'full', evidenceKey: 'R04-A9-July-activation' })
  if (activated.status < 200 || activated.status >= 300) throw new Error(`A-9 activation returned HTTP ${activated.status}.`)

  const dbRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'id',rs.id,'status',rs.status,
      'effectiveFrom',rs.effective_from,'effectiveTo',rs.effective_to,
      'siteRuleCount',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.targeting::text LIKE '%${siteId}%'),
      'absencePolicy',(SELECT r.parameters FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='absence_policy' AND r.targeting::text LIKE '%${siteId}%' LIMIT 1))
     FROM rule_set rs WHERE rs.id='${ruleSetId}'`,
    { name: 'r04-a9-active-july-readback', config },
  ).result.trim()
  if (!dbRaw) throw new Error('A-9 active read-back was empty.')
  const db = JSON.parse(dbRaw) as { database: string; status: string; effectiveFrom: string; siteRuleCount: number; absencePolicy: { enabled: boolean; incomplete_day: string } }
  if (db.database !== config.expectedDb || db.status !== 'active' || db.effectiveFrom !== '2026-07-01'
    || db.siteRuleCount < 20 || db.absencePolicy.enabled !== true || db.absencePolicy.incomplete_day !== 'pending') {
    throw new Error(`A-9 active July read-back mismatch: ${dbRaw}`)
  }
  const evidence = {
    database: config.expectedDb, actor: 'U-140/project_manager', ruleSet, ruleSetId,
    completeness: { id: completeness.id, warningCount: completeness.warningCount, errorCount: completeness.errorCount, acknowledgedWarnings: completeness.acknowledgedWarnings, acknowledgedBy: completeness.acknowledgedBy },
    preview, activationStatus: activated.status, activation: activated.json, db,
  }
  await writeFile(path.join(runDir, 'data/a9-rule-activation.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
