import path from 'node:path'
import { e3 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const source = config.expectedDb === 'tajwal_qa_gfva_d1_g60_phosphate_imported_control'
  ? 'control'
  : config.expectedDb === 'tajwal_qa_gfva_d1_g60_phosphate_imported_amended' ? 'amended' : null
if (!source) throw new HarnessError('CONFIGURATION', 'G-60 contract screenshots need the imported Phosphate control or amended clone.')

const target = readonlyQuery(`
  SELECT p.master_job_number::text FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  WHERE ec.pay_rate_kind='monthly' AND ec.pay_rate=990.2000::numeric AND ec.attendance_type='شهري'
    AND ec.effective_from<=DATE '2026-07-02' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-07-01')
    AND ec.is_primary IS TRUE ORDER BY ec.effective_from DESC LIMIT 1
`, { name: `delta1-g60-${source}-screenshot-target`, config })
const jobNumber = target.result.trim().split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!jobNumber) throw new HarnessError('CONFIGURATION', 'G-60 screenshot target was not uniquely found.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const result = await e3.readContracts(page, { person: jobNumber, asOf: '2026-07-31' }, { config, evidence: 'none' })
  await page.addStyleTag({ content: '[data-testid="screen-e3"] > div:nth-child(2) > div:nth-child(3){filter:blur(10px)!important}[data-testid="screen-e3"] main > div:first-child > div:nth-child(2){filter:blur(10px)!important}[data-testid="screen-e3"] main > :last-child{visibility:hidden!important}[data-testid="e3-row"] td[data-col-key="id"]{filter:blur(10px)!important}[data-testid="e3-person-search"] input{filter:blur(10px)!important}aside>div:last-child{visibility:hidden!important}' })
  const contracts = result.contracts.filter(row => String(row.att ?? '').includes('شهري') && String(row.rate ?? '').includes('990.2000'))
  const screenshot = path.join(config.runDir, 'screenshots', `delta1-g60-phosphate-${source}-contracts.png`)
  await page.screenshot({ path: screenshot, animations: 'disabled', fullPage: true })
  process.stdout.write(`${JSON.stringify({ gap: 'G-60', database: config.expectedDb, source, matchingMonthlySegments: contracts.length,
    screenshot: path.relative(config.runDir, screenshot).split(path.sep).join('/') })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
