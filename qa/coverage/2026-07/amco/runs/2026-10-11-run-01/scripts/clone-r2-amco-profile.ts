import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a11 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('A-11 clone requires guarded r2 DB.')
const outPath = path.join(config.runDir, 'data/amco-profile-r2.json')
if (existsSync(outPath)) throw new Error(`Profile output already exists: ${outPath}`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let response: { status: number; body?: unknown }
try {
  const page = await loginAs(context, 'U-104', config)
  response = await a11.cloneProfile(page, {
    profile: 'PHOSPHATE',
    name: 'AMCO — July 2026 billing profile',
    note: 'AMCO-scoped CONVENTION profile derived from the closest shifta profile; billing classification is set to checkout_threshold per phase-7 spec §2.4.',
  }, { config, evidence: 'shot', evidenceKey: 'r2-a11-clone-amco-profile' }) as typeof response
} finally {
  await closeContext(context)
  await browser.close()
}
if (response.status < 200 || response.status >= 300) throw new Error(`A-11 clone returned HTTP ${response.status}.`)
const raw = readonlyQuery(`
  SELECT json_build_object(
    'profile_id',sp.id,'code',sp.code,'name_ar',sp.name_ar,'description',sp.description,
    'cloned_from_id',sp.cloned_from_id,'rule_set_id',rs.id,'rule_set_kind',rs.kind,
    'rule_set_status',rs.status,'rule_set_name',rs.name,'rule_count',counts.rule_count
  )::text
  FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
  LEFT JOIN LATERAL (SELECT count(*)::int AS rule_count FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL) counts ON true
  WHERE sp.created_at >= now() - interval '3 minutes'
  ORDER BY sp.created_at DESC LIMIT 1
`, { name: 'amco-r2-profile-clone-readback', config }).result.trim()
const profile = JSON.parse(raw) as Record<string, unknown>
const out = { database: config.expectedDb, actor: 'U-104/payroll_accountant', action: '@tajwal/e2e/actions a11.cloneProfile', sourceProfile: 'PHOSPHATE', response, profile }
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
const logPath = path.join(config.runDir, 'journey-log.md')
const log = readFileSync(logPath, 'utf8') + `\n| R2-PROFILE | A-11 clone PHOSPHATE into AMCO profile | U-104 | ${response.status < 300 ? 'PASS' : 'FAIL'} | A-11 UI + SQL readback ${String(profile.rule_set_id)}; ruleset kind=${String(profile.rule_set_kind)}, scope via placeholder retargeted on apply |\n`
writeFileSync(logPath, log, { mode: 0o600 })
process.stdout.write(`PASS A-11 cloned site profile ${JSON.stringify(profile)}\n`)
