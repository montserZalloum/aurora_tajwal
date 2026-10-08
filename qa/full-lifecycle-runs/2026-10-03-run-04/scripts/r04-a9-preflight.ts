import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { a9, a12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('A-9 preflight requires the guarded R04 database.')
const ruleSetId = '01M41FZTCDP09596N7RK671BJZ'
const ruleSet = 'Tajwal — system rule set v1'
const siteId = '01M41FVHEA60H1WKWB174C2E6Z'

const dbPreflight = readonlyQuery(
  `SELECT json_build_object('database',current_database(),'id',rs.id,'name',rs.name,'status',rs.status,
    'siteRules',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.targeting::text LIKE '%${siteId}%'),
    'absencePolicy',(SELECT r.parameters FROM rule r WHERE r.rule_set_id=rs.id AND r.kind='absence_policy' AND r.targeting::text LIKE '%${siteId}%' LIMIT 1))
   FROM rule_set rs WHERE rs.id='${ruleSetId}'`,
  { name: 'r04-a9-target-rule-set-preflight', config },
).result.trim()
if (!dbPreflight) throw new Error('The R04 site-scoped rule set is absent.')
const db = JSON.parse(dbPreflight) as { database: string; id: string; status: string; siteRules: number; absencePolicy: { enabled?: boolean; incomplete_day?: string } }
if (db.database !== config.expectedDb || db.status !== 'draft' || db.siteRules < 20
  || db.absencePolicy?.enabled !== true || db.absencePolicy.incomplete_day !== 'pending') {
  throw new Error(`A-9 R04 preflight did not identify the expected draft and pending absence policy: ${dbPreflight}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const rows = await a9.readRuleSets(page, {}, { config, evidence: 'shot', evidenceKey: 'R04-A9-rule-set-list' })
  if (!rows.some((row) => Object.values(row).some((value) => String(value).includes(ruleSet)))) {
    throw new Error('U-140 A-9 did not display the target rule-set family.')
  }
  const dry = await a9.dryRun(page, { ruleSet, ruleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-A9-July-dry-run' })
  if (dry.status < 200 || dry.status >= 300) throw new Error(`A-9 July dry-run returned HTTP ${dry.status}.`)
  const completeness = await a9.runCompleteness(page, { ruleSetId }, { config, evidence: 'shot', evidenceKey: 'R04-A12-completeness' })
  if (completeness.status < 200 || completeness.status >= 300) throw new Error(`A-12 completeness returned HTTP ${completeness.status}.`)
  const report = await a12.readCompleteness(page, { ruleSetId }, { config, evidence: 'shot', evidenceKey: 'R04-A12-completeness-readback' })
  const preview = await a9.previewActivation(page, { ruleSet, ruleSetId, effectiveFrom: '2026-07-01' }, { config })
  const evidence = {
    database: config.expectedDb,
    actor: 'U-140/project_manager',
    ruleSet,
    ruleSetId,
    effectiveFrom: '2026-07-01',
    dbPreflight: db,
    dryRun: { status: dry.status, json: dry.json },
    completeness: { status: completeness.status, json: completeness.json, uiRows: report.rows.length, rows: report.rows },
    preview,
    activationSubmitted: false,
  }
  await writeFile(path.join(runDir, 'data/a9-rule-activation-preflight.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
  if (!preview.allowed || !preview.message.includes('يوليو') && !preview.message.includes('تموز')) {
    throw new Error(`A-9 activation preflight refused or omitted the July period: ${JSON.stringify(preview)}`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
