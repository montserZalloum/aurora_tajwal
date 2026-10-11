import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Absence-policy preflight refuses a non-Phosphate QA database.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const visible = await a9.readRuleSets(page, {}, { config })
  const siteSql = `SELECT id FROM site WHERE code='PH-001'`
  const siteId = readonlyQuery(siteSql, { name: 'phos-a9-site-key', config }).result.trim().replace(/^"|"$/g, '')
  if (!siteId) throw new Error('A-9 Phosphate site was absent from the guarded QA database.')
  const activeRuleSql = `SELECT COALESCE(json_agg(json_build_object(
      'legalEntityCode',s.legal_entity_code,'name',s.name,'status',s.status,'effectiveFrom',s.effective_from,'effectiveTo',s.effective_to,
      'ruleCount',s.rule_count,'phosphateTargetCount',s.phosphate_target_count,'absencePolicies',s.absence_policies
    ) ORDER BY s.effective_from DESC), '[]'::json)::text
    FROM (
      SELECT le.code AS legal_entity_code,rs.name,rs.status,rs.effective_from,rs.effective_to,
        count(r.id)::int AS rule_count,
        count(r.id) FILTER (WHERE r.targeting::text LIKE '%${siteId}%')::int AS phosphate_target_count,
        COALESCE(json_agg(json_build_object(
          'enabled',r.parameters->>'enabled','incompleteDay',r.parameters->>'incomplete_day',
          'phosphateTarget',r.targeting::text LIKE '%${siteId}%',
          'targetedSiteCodes',(SELECT COALESCE(json_agg(st.code ORDER BY st.code), '[]'::json) FROM site st WHERE r.targeting::text LIKE '%'||st.id||'%'),
          'targetedLegalEntityCodes',(SELECT COALESCE(json_agg(le2.code ORDER BY le2.code), '[]'::json) FROM legal_entity le2 WHERE r.targeting::text LIKE '%'||le2.id||'%'),
          'targetingShape',regexp_replace(r.targeting::text, '[0-9A-HJKMNP-TV-Z]{26}', '<id>', 'g'),
          'attributes',(SELECT COALESCE(array_agg(DISTINCT m[1] ORDER BY m[1]), ARRAY[]::text[]) FROM regexp_matches(r.targeting::text, '"attr"\\s*:\\s*"([^"]+)"', 'g') AS m),
          'operators',(SELECT COALESCE(array_agg(DISTINCT m[1] ORDER BY m[1]), ARRAY[]::text[]) FROM regexp_matches(r.targeting::text, '"op"\\s*:\\s*"([^"]+)"', 'g') AS m)
        )) FILTER (WHERE r.kind='absence_policy'), '[]'::json) AS absence_policies
      FROM rule_set rs JOIN legal_entity le ON le.id=rs.legal_entity_id LEFT JOIN rule r ON r.rule_set_id=rs.id
      WHERE rs.status='active'
      GROUP BY le.code,rs.id,rs.name,rs.status,rs.effective_from,rs.effective_to
    ) s`
  const activeRuleSets = JSON.parse(readonlyQuery(activeRuleSql, { name: 'phos-active-absence-policy-readback', config }).result.trim()) as Array<Record<string, unknown>>
  const result = {
    database: config.expectedDb,
    screen: 'A-9 visible rule-set list; read-only rule and policy readback follows',
    visibleRuleSetRows: visible.length,
    activeRuleSets,
    conclusion: activeRuleSets.some((row) => Array.isArray(row.absencePolicies) && row.absencePolicies.some((rule) => rule && typeof rule === 'object' && (rule as Record<string, unknown>).phosphateTarget === true && (rule as Record<string, unknown>).enabled === 'true'))
      ? 'active Phosphate-targeted absence policy exists; check its effective dates and incomplete_day'
      : 'no active Phosphate-targeted enabled absence_policy found',
    source: 'A-9 list read through the UI; read-only SQL used only for rule-set and policy readback; rule-set IDs excluded',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/absence-policy-preflight.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
