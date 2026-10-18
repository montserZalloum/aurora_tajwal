import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { a13 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new Error('A-13 catalog read requires the imported-stage guarded GDP QA clone.')
const adminLogin = process.env.GDP_ADMIN_LOGIN
if (!adminLogin || !process.env.SEED_DEFAULT_PASSWORD) throw new Error('A-13 setup actor or seed password is missing.')
const browser = await launchBrowser(config)
try {
  const context = await createContext(browser, { config, userId: adminLogin })
  try {
    const page = await loginAs(context, adminLogin, config)
    rmSync(authStatePath(adminLogin, config), { force: true })
    const rows = await a13.readRoleCatalog(page, { config, evidence: 'none' })
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data', 'a13-role-catalog.json'), `${JSON.stringify(rows.map(({ name, nameAr, nameEn }) => ({ name, nameAr, nameEn })), null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(rows.map(({ name, nameAr, nameEn }) => ({ name, nameAr, nameEn })))}\n`)
  } finally {
    rmSync(authStatePath(adminLogin, config), { force: true })
    await closeContext(context)
  }
} finally {
  await browser.close()
}
