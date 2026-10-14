import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import * as a11 from './a11.js'

const config = loadConfig()
assertGuardedDatabase(config)
const required = (key: string) => {
  const value = process.env[key]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `${key} is required for the A-11 profile-ID smoke.`)
  return value
}
const clientName = required('TAJWAL_A11_SMOKE_CLIENT')
const siteName = required('TAJWAL_A11_SMOKE_SITE')
const departmentName = required('TAJWAL_A11_SMOKE_DEPARTMENT')
const profileName = required('TAJWAL_A11_SMOKE_PROFILE')
const actorLogin = required('TAJWAL_A11_SMOKE_ACTOR')
const exact = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `a11-profile-id-smoke-${name}`, config }).result.trim()

const siteRaw = query(`
  SELECT json_build_object('siteId',s.id,'siteName',s.name_ar,'profileId',sp.id)::text
  FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id
  LEFT JOIN site_profile sp ON sp.id=s.profile_id
  WHERE c.name_ar='${exact(clientName)}' AND s.name_ar='${exact(siteName)}' AND d.name_ar='${exact(departmentName)}'
`, 'site')
if (!siteRaw) throw new HarnessError('CONFIGURATION', 'A-11 profile-ID smoke cannot find its client/site/department.')
const site = JSON.parse(siteRaw) as { siteId: string; siteName: string; profileId: string | null }
const profileRaw = query(`
  SELECT coalesce(json_agg(json_build_object('id',sp.id,'name',sp.name_ar)),'[]'::json)::text
  FROM site_profile sp WHERE sp.name_ar='${exact(profileName)}'
`, 'profile')
const profiles = JSON.parse(profileRaw) as Array<{ id: string; name: string }>
if (profiles.length !== 1) throw new HarnessError('CONFIGURATION', `A-11 profile-ID smoke expected one profile, found ${profiles.length}.`)
const profile = profiles[0]!
if (site.profileId === profile.id) throw new HarnessError('CONFIGURATION', 'A-11 profile-ID smoke must exercise an unattached profile application.')
const existingSiteRules = Number(query(`
  SELECT count(*) FROM rule r JOIN rule_set rs ON rs.id=r.rule_set_id
  WHERE rs.kind='system' AND rs.status='active' AND r.archived_at IS NULL
    AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value','${exact(site.siteId)}')))
`, 'active-site-rules'))
if (existingSiteRules !== 0) throw new HarnessError('CONFIGURATION', `A-11 profile-ID smoke refuses a site with ${existingSiteRules} existing active site-targeted rules.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actorLogin })
try {
  const page = await loginAs(context, actorLogin, config)
  const rows = await a11.readProfiles(page, { config })
  const visible = rows.filter((row) => row.id === profile.id)
  if (visible.length !== 1 || !visible[0]!.text.includes(profileName)) {
    throw new HarnessError('SELECTOR_NOT_FOUND', `A-11 profile-ID smoke cannot verify the visible profile card: ${JSON.stringify(visible)}.`)
  }
  const applied = await a11.applyProfileToSite(page, {
    profile: profileName,
    profileId: profile.id,
    site: site.siteName,
    siteId: site.siteId,
    reason: 'Focused A-11 profile-ID selector smoke; apply the intended site profile card by its visible row ID.',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-profile-id-smoke' })
  if (applied.status < 200 || applied.status >= 300) throw new Error(`A-11 profile-ID application returned HTTP ${applied.status}.`)

  const afterRaw = query(`
    SELECT json_build_object('siteId',s.id,'profileId',sp.id,'profileName',sp.name_ar)::text
    FROM site s JOIN client c ON c.id=s.client_id JOIN site_profile sp ON sp.id=s.profile_id
    WHERE c.name_ar='${exact(clientName)}' AND s.id='${exact(site.siteId)}'
  `, 'site-after')
  if (!afterRaw) throw new HarnessError('DATABASE', 'A-11 profile-ID application did not persist the site profile link.')
  const after = JSON.parse(afterRaw) as { siteId: string; profileId: string; profileName: string }
  if (after.siteId !== site.siteId || after.profileId !== profile.id || after.profileName !== profileName) {
    throw new HarnessError('DATABASE', `A-11 profile-ID readback differs: ${JSON.stringify(after)}.`)
  }
  const evidence = {
    database: config.expectedDb,
    actor: `${actorLogin} / scoped owner role`,
    action: 'a11.applyProfileToSite with profileId and siteId selectors',
    clientName,
    siteName: site.siteName,
    siteId: site.siteId,
    profileName: after.profileName,
    profileId: after.profileId,
    status: applied.status,
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a11-profile-id.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS a11-profile-id client=${clientName} site=${site.siteName} profile=${profileName}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
