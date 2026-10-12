import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a11 } from './index.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const profile = process.env.TAJWAL_A11_SMOKE_PROFILE ?? 'PHOSPHATE'
const name = process.env.TAJWAL_A11_SMOKE_NAME ?? `A-11 clone smoke ${new Date().toISOString()}`
const note = 'Shared A-11 keyboard activation smoke; clone remains an inactive site-profile draft.'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let response: { status: number; json: unknown; url: string; method: string }
try {
  const page = await loginAs(context, 'U-104', config)
  response = await a11.cloneProfile(page, { profile, name, note }, { config, evidence: 'shot', evidenceKey: 'a11-clone-profile-smoke' })
} finally {
  await closeContext(context)
  await browser.close()
}
if (response.status < 200 || response.status >= 300) throw new Error(`A-11 clone smoke returned HTTP ${response.status}.`)
const rowRaw = readonlyQuery(`
  SELECT json_build_object('id',sp.id,'code',sp.code,'name_ar',sp.name_ar,
    'cloned_from_id',sp.cloned_from_id,'rule_set_id',sp.rule_set_id,
    'rule_set_kind',rs.kind,'rule_set_status',rs.status,
    'rule_count',(SELECT count(*) FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL))::text
  FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
  WHERE sp.name_ar='${name.replaceAll("'", "''")}' ORDER BY sp.created_at DESC LIMIT 1
`, { name: 'smoke-a11-clone-profile-readback', config }).result.trim()
const profileReadback = JSON.parse(rowRaw) as Record<string, unknown>
if (!profileReadback.id || !profileReadback.rule_set_id || profileReadback.rule_set_kind !== 'site_profile'
  || profileReadback.rule_set_status !== 'draft' || Number(profileReadback.rule_count) < 1) {
  throw new Error(`A-11 clone smoke read-back failed: ${JSON.stringify(profileReadback)}`)
}
const output = { result: 'PASS', action: 'a11.cloneProfile', database: config.expectedDb, actor: 'U-104/payroll_accountant', source: profile, response, profileReadback }
const outPath = path.join(config.runDir, 'data', 'a11-clone-smoke.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS a11.cloneProfile smoke ${JSON.stringify(output)}\n`)
