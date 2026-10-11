import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Absence entity check refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const visibleRuleSetRows = await a9.readRuleSets(page, {}, { config })
  const entityContracts = JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('legalEntityCode',le.code,'phosphateContractCount',x.n) ORDER BY le.code),'[]'::json)::text FROM (SELECT ec.legal_entity_id,count(*)::int AS n FROM employment_contract ec JOIN site st ON st.id=ec.site_id WHERE st.code='PH-001' AND ec.effective_from <= DATE '2026-07-31' AND COALESCE(ec.effective_to, DATE '9999-12-31') >= DATE '2026-07-01' GROUP BY ec.legal_entity_id) x JOIN legal_entity le ON le.id=x.legal_entity_id`, { name: 'phos-absence-contract-entity-counts', config }).result.trim()) as unknown[]
  const ruleSets = JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('legalEntityCode',s.legal_entity_code,'name',s.name,'ruleSetKind',s.kind,'status',s.status,'effectiveFrom',s.effective_from,'effectiveTo',s.effective_to,'ruleCount',s.rule_count,'absencePolicies',s.absence_policies) ORDER BY s.legal_entity_code,s.status,s.effective_from DESC),'[]'::json)::text FROM (SELECT le.code AS legal_entity_code,rs.name,rs.kind,rs.status,rs.effective_from,rs.effective_to,count(r.id)::int AS rule_count,COALESCE(json_agg(json_build_object('enabled',r.parameters->>'enabled','incompleteDay',r.parameters->>'incomplete_day','scopeLevel',r.scope_level,'priority',r.priority,'templateCode',t.code,'archived',r.archived_at IS NOT NULL,'targetingShape',regexp_replace(r.targeting::text,'[0-9A-HJKMNP-TV-Z]{26}','<id>','g'),'targetedSiteCodes',(SELECT COALESCE(json_agg(st.code ORDER BY st.code),'[]'::json) FROM site st WHERE r.targeting::text LIKE '%'||st.id||'%'),'targetedLegalEntityCodes',(SELECT COALESCE(json_agg(le2.code ORDER BY le2.code),'[]'::json) FROM legal_entity le2 WHERE r.targeting::text LIKE '%'||le2.id||'%')) ) FILTER (WHERE r.kind='absence_policy'),'[]'::json) AS absence_policies FROM rule_set rs JOIN legal_entity le ON le.id=rs.legal_entity_id LEFT JOIN rule r ON r.rule_set_id=rs.id LEFT JOIN rule_template t ON t.id=r.template_id WHERE rs.status IN ('draft','dry_run_ready','active','superseded','retired') GROUP BY le.code,rs.id,rs.name,rs.kind,rs.status,rs.effective_from,rs.effective_to) s`, { name: 'phos-absence-all-rule-sets', config }).result.trim()) as unknown[]
  const result = { database: config.expectedDb, screen: 'A-9 visible rule-set list via UI; read-only SQL counts effective PH-001 contracts by legal entity and reads rule-set policy metadata without IDs', visibleRuleSetRows: visibleRuleSetRows.length, entityContracts, ruleSets }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/absence-policy-entity-check.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally { await closeContext(context); await browser.close() }
