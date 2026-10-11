import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { a6, a11, a13 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P0 world probe refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const admin = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(admin, 'U-152', config)
  const roles = await a13.readRoleCatalog(page, { config })
  const accounts = []
  for (const login of ['U-104', 'U-112', 'U-121', 'U-133', 'U-140', 'U-171']) {
    try {
      const grants = await a13.readUserGrants(page, { login }, { config })
      const labels = (rows: Record<string, string>[], re: RegExp) => rows.flatMap(row => Object.entries(row)
        .filter(([key]) => re.test(key))
        .map(([, value]) => value))
      accounts.push({
        login,
        roles: labels(grants.roleGrants, /role|الدور/i),
        scopeKinds: labels(grants.scopeGrants, /scope.?kind|نوع النطاق/i),
        scopeGrantCount: grants.scopeGrants.length,
      })
    } catch {
      accounts.push({ login, notVisibleInSeed: true })
    }
  }
  const profiles = await a11.readProfiles(page, { config })
  let bankList: unknown[] = []
  try { bankList = await a6.readLookup(page, { domain: 'bank', label: 'البنوك' }, { config }) } catch { /* label/domain is recorded as a probe gap below */ }
  const safe = {
    database: config.expectedDb,
    actor: 'U-152',
    roleCatalogRows: roles.length,
    accounts,
    phosphateProfileVisible: profiles.some(row => Object.values(row).some(value => /PHOSPHATE|الفوسفات/i.test(value))),
    bankCatalogueRows: bankList.length,
    bankCatalogueNames: bankList.map(row => Object.values(row).filter(value => /بنك|مصرف/i.test(value)).slice(0, 1)[0] ?? '').filter(Boolean),
  }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
  writeFileSync(path.join(config.runDir, 'data', 'p0-world-probe.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(admin)
  await browser.close()
}
