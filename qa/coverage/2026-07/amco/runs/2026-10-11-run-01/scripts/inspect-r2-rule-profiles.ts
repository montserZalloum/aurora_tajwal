import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('A-11 profile inspection requires the guarded r2 DB.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let uiProfiles: Array<Record<string, unknown>>
try {
  const page = await loginAs(context, 'U-104', config)
  uiProfiles = await a11.readProfiles(page, { config, evidence: 'shot', evidenceKey: 'r2-a11-site-profile-catalogue' })
} finally {
  await closeContext(context)
  await browser.close()
}
const profilesRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id',sp.id,'code',sp.code,'name_ar',sp.name_ar,'description',sp.description,
    'rule_set_id',sp.rule_set_id,'rule_set_kind',rs.kind,'rule_set_status',rs.status,'rule_set_name',rs.name,
    'rule_count',counts.rule_count,'billing_rule_kinds',counts.billing_rule_kinds
  ) ORDER BY sp.code),'[]'::json)::text
  FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS rule_count,
      COALESCE(array_agg(DISTINCT r.kind) FILTER (WHERE r.kind IN ('classification_source','billing_ot')),'{}') AS billing_rule_kinds
      FROM rule r WHERE r.rule_set_id=sp.rule_set_id AND r.archived_at IS NULL
  ) counts ON true
`, { name: 'amco-r2-site-profile-sql-readback', config }).result.trim()
const dbProfiles = JSON.parse(profilesRaw) as Array<Record<string, unknown>>
const output = { database: config.expectedDb, actor: 'U-104/payroll_accountant', uiProfiles, dbProfiles }
const file = path.join(config.runDir, 'data', 'rule-profiles-r2.json')
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
