import { readFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { s1 } from './index.js'

export async function runS1LeaveBalancesSmoke() {
  const config = loadConfig()
  assertGuardedDatabase(config)
  const login = process.env.TAJWAL_E2E_S1_LOGIN?.trim()
  if (!login || !/^[A-Za-z0-9_-]+$/.test(login)) {
    throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_S1_LOGIN to an active person-linked ESS QA account.')
  }
  const passwordFile = process.env.TAJWAL_E2E_S1_PASSWORD_FILE?.trim()
  if (passwordFile) {
    const resolved = path.resolve(passwordFile)
    const authDir = path.resolve(config.runDir, 'auth')
    if (!resolved.startsWith(`${authDir}${path.sep}`)) throw new HarnessError('CONFIGURATION', 'The S-1 smoke password file must stay inside the run-local auth folder.')
    const password = readFileSync(resolved, 'utf8').trim()
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'The S-1 smoke password must contain at least 12 characters.')
    process.env.SEED_DEFAULT_PASSWORD = password
  }
  const expectedAnnual = process.env.TAJWAL_E2E_S1_EXPECTED_AVAILABLE?.trim()
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: login })
  try {
    const page = await loginAs(context, login, config)
    const result = await s1.readLeaveBalances(page, { config })
    if (!result.rows.length) throw new Error('S-1 returned no leave-balance cards for the ESS person.')
    const annual = expectedAnnual
      ? result.rows.find((row) => row.available === expectedAnnual)
      : result.rows.find((row) => row.leaveType === 'إجازة سنوية')
    if (!annual) throw new Error('S-1 omitted the annual leave balance.')
    if (expectedAnnual && annual.available !== expectedAnnual) {
      throw new Error(`S-1 annual balance was ${annual.available ?? 'unreadable'}; expected ${expectedAnnual}.`)
    }
    process.stdout.write(`PASS s1.readLeaveBalances rows=${result.rows.length} annual=${annual.available ?? 'unreadable'} label=${annual.leaveType || 'unreadable'}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
