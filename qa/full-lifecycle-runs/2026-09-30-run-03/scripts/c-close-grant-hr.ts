import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a13 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('A-13 role correction refuses a non-R03 database.')
const seedLine = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/.env', 'utf8').split(/\r?\n/).find(line => line.startsWith('SEED_DEFAULT_PASSWORD='))
if (!seedLine) throw new Error('Seed-account credential is absent from the private worktree environment.')
process.env.SEED_DEFAULT_PASSWORD = seedLine.slice('SEED_DEFAULT_PASSWORD='.length).trim().replace(/^(['"])(.*)\1$/, '$2')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const grants: Array<{ actor: string; role: string; status: number | 'already_active' }> = []
  for (const actor of ['QA-R03-CLOSE-APP', 'QA-R03-SOD']) {
    const active = readonlyQuery(`SELECT count(*) FROM user_account u JOIN user_role ur ON ur.user_account_id=u.id JOIN role r ON r.id=ur.role_id WHERE u.login='${actor}' AND r.code='hr' AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to > CURRENT_DATE)`, { name: 'c-a13-close-hr-role-check', config }).result.trim()
    if (Number(active) > 0) { grants.push({ actor, role: 'hr', status: 'already_active' }); continue }
    const grant = await a13.grantRole(page, {
      login: actor, role: 'hr', validFrom: '2026-01-01', validTo: '2027-01-01',
      reason: 'Run 03 close role aligned to shipped HR close_policy; dual-capability SoD test',
    }, { config, evidence: 'shot', evidenceKey: `C-A13-close-HR-${actor}` })
    grants.push({ actor, role: 'hr', status: grant.status })
    if (grant.status < 200 || grant.status >= 300) throw new Error(`A-13 HR role grant failed for ${actor}`)
  }
  const output = { database: config.expectedDb, grants }
  writeFileSync(`${runDir}/data/c-a13-close-hr-grants.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
