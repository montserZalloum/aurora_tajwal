import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'A-17 picker inspection requires CEM05 DB and ports.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  await gotoScreen(page, 'A-17', {}, { config })
  await page.getByTestId('a17-create-authorization').click()
  const modal = page.getByTestId('dialog-create-authorization')
  await modal.getByTestId('a17-target-mode').getByRole('button', { name: 'شخص-يوم' }).click()
  const readOptions = async (testId: string) => page.getByTestId(testId).locator('option').evaluateAll(nodes => nodes.map(option => ({
    value: option.getAttribute('value') ?? '', text: (option.textContent ?? '').replace(/\s+/g, ' ').trim(),
  })))
  const before = { site: await readOptions('a17-target-site'), department: await readOptions('a17-target-department'), person: await readOptions('a17-target-person') }
  const site = page.getByTestId('a17-target-site')
  const siteOptions = await readOptions('a17-target-site')
  const siteMatches = siteOptions.filter(option => option.text === 'سمنترا — الراجحي')
  if (siteMatches.length !== 1 || !siteMatches[0]?.value) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not uniquely identify the CEM05 site option: ${JSON.stringify(siteOptions)}`)
  await site.selectOption(siteMatches[0].value)
  await page.waitForTimeout(1000)
  const departmentOptions = await readOptions('a17-target-department')
  const departmentMatches = departmentOptions.filter(option => option.text === 'الراجحي')
  if (departmentMatches.length !== 1 || !departmentMatches[0]?.value) throw new HarnessError('SELECTOR_NOT_FOUND', `Could not uniquely identify the department option: ${JSON.stringify(departmentOptions)}`)
  await page.getByTestId('a17-target-department').selectOption(departmentMatches[0].value)
  await page.waitForTimeout(1500)
  const after = { site: await readOptions('a17-target-site'), department: await readOptions('a17-target-department'), person: await readOptions('a17-target-person') }
  const visibleText = (await modal.innerText()).replace(/\s+/g, ' ').trim()
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage2-a17-cem05-picker-readonly.png'), fullPage: true })
  const report = { database: config.expectedDb, actor: 'U-112', url: page.url(), before, after, visibleText }
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/stage2-cem05-a17-picker-options.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: report.database, url: report.url, before, after, visibleText })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
