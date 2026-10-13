import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import type { E2EConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import * as a11 from './a11.js'

export async function runA11SiteIdSmoke(config: E2EConfig): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
    throw new HarnessError('CONFIGURATION', 'A-11 site-ID smoke requires the guarded Cementra Other stack on ports 3590/4763.')
  }
  const profileName = 'Cementra Other — July 2026'
  const siteRaw = readonlyQuery(`
    SELECT json_build_object('siteId',s.id,'siteName',s.name_ar,'profileName',sp.name_ar,'profileId',sp.id)::text
    FROM site s JOIN client c ON c.id=s.client_id JOIN department d ON d.site_id=s.id
    LEFT JOIN site_profile sp ON sp.id=s.profile_id
    WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الأقسام الأخرى' AND d.name_ar='الراجحي-اقسام'
  `, { name: 'a11-site-id-smoke-site', config }).result.trim()
  if (!siteRaw) throw new HarnessError('CONFIGURATION', 'A-11 site-ID smoke cannot find the CEMO site and department.')
  const site = JSON.parse(siteRaw) as { siteId: string; siteName: string; profileName: string | null; profileId: string | null }
  if (site.profileName === profileName) throw new HarnessError('CONFIGURATION', 'A-11 site-ID smoke must run before the target profile is attached so it exercises the UI mutation.')
  const profileRaw = readonlyQuery(`
    SELECT json_build_object('id',sp.id,'ruleSetId',sp.rule_set_id)::text FROM site_profile sp WHERE sp.name_ar='${profileName.replaceAll("'", "''")}'
  `, { name: 'a11-site-id-smoke-profile', config }).result.trim()
  if (!profileRaw) throw new HarnessError('CONFIGURATION', 'A-11 site-ID smoke requires the configured CEMO profile.')
  const profile = JSON.parse(profileRaw) as { id: string; ruleSetId: string }

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-104' })
  try {
    const page = await loginAs(context, 'U-104', config)
    const applied = await a11.applyProfileToSite(page, {
      profile: profileName,
      site: site.siteName,
      siteId: site.siteId,
      reason: 'A-11 exact site-ID selection smoke for the CEMO site-scoped July profile.',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a11-site-id-smoke' })
    if (applied.status < 200 || applied.status >= 300) throw new Error(`A-11 exact site-ID application returned HTTP ${applied.status}.`)
    const afterRaw = readonlyQuery(`
      SELECT json_build_object('siteId',s.id,'profileId',sp.id,'profileName',sp.name_ar)::text
      FROM site s JOIN client c ON c.id=s.client_id JOIN site_profile sp ON sp.id=s.profile_id
      WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.id='${site.siteId.replaceAll("'", "''")}'
    `, { name: 'a11-site-id-smoke-readback', config }).result.trim()
    if (!afterRaw) throw new HarnessError('DATABASE_GUARD', 'A-11 site-ID application did not persist a site profile link.')
    const after = JSON.parse(afterRaw) as { siteId: string; profileId: string; profileName: string }
    if (after.siteId !== site.siteId || after.profileId !== profile.id || after.profileName !== profileName) {
      throw new HarnessError('DATABASE_GUARD', `A-11 exact site-ID readback differs: ${JSON.stringify(after)}.`)
    }
    const evidence = {
      database: config.expectedDb,
      actor: 'U-104 / payroll accountant',
      action: 'a11.applyProfileToSite using the visible site ID to disambiguate client-qualified options',
      siteName: site.siteName,
      siteId: site.siteId,
      profileName: after.profileName,
      profileId: after.profileId,
      status: applied.status,
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a11-site-id.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS a11-site-id site=${site.siteName} profile=${profileName}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
