import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('A-11 apply requires guarded r2 DB.')
const runDir = config.runDir
const clone = JSON.parse(readFileSync(path.join(runDir, 'data/a11-clone-smoke.json'), 'utf8')) as { profileReadback: { id: string; code: string; rule_set_id: string; name_ar: string } }
const profileRules = JSON.parse(readFileSync(path.join(runDir, 'data/amco-profile-rules-r2.json'), 'utf8')) as { readback: Array<Record<string, unknown>> }
const siteCode = 'AMCO-HK-SITE'
const before = readonlyQuery(`
  SELECT json_build_object('id',s.id,'code',s.code,'name_ar',s.name_ar,'profile_id',s.profile_id)::text
  FROM site s WHERE s.code='${siteCode}'
`, { name: 'amco-r2-profile-apply-site-before', config }).result.trim()
const beforeSite = JSON.parse(before) as Record<string, unknown>
if (beforeSite.profile_id) throw new Error(`AMCO site already has a profile (${String(beforeSite.profile_id)}); inspect before applying another.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let response: { status: number; json: unknown; url: string; method: string }
try {
  const page = await loginAs(context, 'U-104', config)
  response = await a11.applyProfileToSite(page, {
    profile: clone.profileReadback.code,
    site: siteCode,
    reason: 'Apply the AMCO July 2026 checkout-threshold profile before any July sheet reaches client-final.',
  }, { config, evidence: 'shot', evidenceKey: 'r2-a11-apply-amco-profile' })
} finally {
  await closeContext(context)
  await browser.close()
}
if (response.status < 200 || response.status >= 300) throw new Error(`A-11 apply returned HTTP ${response.status}.`)
const ruleSetRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',rs.id,'kind',rs.kind,'status',rs.status,'name',rs.name,
    'version',rs.version,'effective_from',rs.effective_from::text,'forked_from_id',rs.forked_from_id,
    'rule_count',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL))
    ORDER BY rs.created_at DESC),'[]'::json)::text
  FROM rule_set rs WHERE rs.kind='system'
`, { name: 'amco-r2-system-rule-sets-after-profile-apply', config }).result.trim()
const ruleSets = JSON.parse(ruleSetRaw) as Array<Record<string, unknown>>
const latestDraft = ruleSets.find(row => row.status === 'draft' || row.status === 'dry_run_ready')
const afterRaw = readonlyQuery(`
  SELECT json_build_object('site_id',s.id,'code',s.code,'name_ar',s.name_ar,'profile_id',s.profile_id,
    'profile_code',sp.code,'profile_rule_set_id',sp.rule_set_id)::text
  FROM site s LEFT JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='${siteCode}'
`, { name: 'amco-r2-profile-apply-site-after', config }).result.trim()
const afterSite = JSON.parse(afterRaw) as Record<string, unknown>
if (afterSite.profile_id !== clone.profileReadback.id || !latestDraft) throw new Error(`A-11 apply SQL readback mismatch: site=${JSON.stringify(afterSite)}, ruleSet=${JSON.stringify(latestDraft)}`)
const output = { database: config.expectedDb, actor: 'U-104/payroll_accountant', action: '@tajwal/e2e/actions a11.applyProfileToSite', scope: 'site_profile → AMCO-HK-SITE; A-11 copies the template rules into a dated system draft, which remains the activatable A-9 set', response, beforeSite, afterSite, latestDraft, profileRuleKinds: profileRules.readback.map(rule => rule.kind) }
const outPath = path.join(runDir, 'data/amco-profile-apply-r2.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-11 apply AMCO profile ${JSON.stringify({ site: afterSite, latestDraft })}\n`)
