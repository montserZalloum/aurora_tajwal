import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { a11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('A-11 clone refuses a non-R04 database.')
const profileName = 'QA-R03-PHOSPHATE-SHIFTS'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  let profiles = await a11.readProfiles(page, { config })
  let profile = profiles.find((row) => row.text.includes(profileName))
  let action: 'cloned' | 'already-present' = 'already-present'
  let httpStatus: number | null = null
  if (!profile) {
    const source = profiles.find((row) => /PHOSPHATE/i.test(row.text))
    if (!source) throw new Error('A-11 source PHOSPHATE profile is not visible to payroll_accountant U-104.')
    const result = await a11.cloneProfile(page, {
      profile: source.code,
      name: profileName,
      note: 'Run 04 isolated Shifts attendance and payroll gate under PD-674.',
    }, { config, evidence: 'full', evidenceKey: 'R04-A11-profile-clone' })
    httpStatus = result.status
    if (result.status < 200 || result.status >= 300) throw new Error(`A-11 profile clone returned HTTP ${result.status}.`)
    profiles = await a11.readProfiles(page, { config })
    profile = profiles.find((row) => row.text.includes(profileName))
    action = 'cloned'
  }
  if (!profile || !/^[A-Z0-9-]+$/.test(profile.code)) throw new Error('A-11 cloned profile is not visible under a safe generated code.')
  const readbackRaw = readonlyQuery(
    `SELECT json_build_object('database',current_database(),'profileCode',sp.code,'profileId',sp.id,'profileName',sp.name_ar,'ruleSetId',sp.rule_set_id,'ruleSetStatus',rs.status)
       FROM site_profile sp LEFT JOIN rule_set rs ON rs.id=sp.rule_set_id WHERE sp.code='${profile.code}'`,
    { name: 'r04-a11-clone-readback', config },
  ).result.trim()
  if (!readbackRaw) throw new Error('A-11 SQL read-back did not find the cloned QA profile.')
  const readback = JSON.parse(readbackRaw) as { database: string; profileCode: string; profileId: string; profileName: string; ruleSetId: string; ruleSetStatus: string }
  if (readback.database !== 'tajwal_qa_e2e_r04' || !readback.profileId || !readback.ruleSetId || readback.ruleSetStatus !== 'draft') {
    throw new Error(`A-11 clone read-back is incomplete: ${JSON.stringify(readback)}`)
  }
  const result = { actor: 'U-104', role: 'payroll_accountant', action, httpStatus, requestedName: profileName, profileCode: readback.profileCode, readback }
  writeFileSync(`${config.runDir}/data/ui-rule-gate.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
