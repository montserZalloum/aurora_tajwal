import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a6, a14, a15 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 pre-import check requires the guarded main DB on 3600/4773.')
}
const runDir = config.runDir
const world = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
}
const { client, site } = world.scope
const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const screenshots: string[] = []
const screenInventory: Record<string, unknown> = {}
let categoryRows: unknown[] = []
const createdCategories: Array<{ nameAr: string; sign: 1 | -1; status: number; id: string | null }> = []
const priorAttemptCreatedCategories: Array<{ nameAr: string; sign: 1 | -1 }> = []
try {
  const adminContext = await createContext(browser, { config, userId: 'U-152' })
  contexts.push(adminContext)
  const adminPage = await loginAs(adminContext, 'U-152', config)

  const liveChain = await a14.openClientChain(adminPage, client.name, {
    config, evidence: 'shot', evidenceKey: 'stage2-a14-cem05-chain-label-read',
  })
  screenshots.push('stage2-a14-cem05-chain-label-read')
  const chainDialog = adminPage.getByTestId('dialog-a14-chain')
  const editLive = adminPage.getByTestId('a14-edit-live')
  const editControlVisible = await editLive.isVisible().catch(() => false)
  if (editControlVisible) {
    await editLive.click()
    await chainDialog.waitFor({ state: 'visible' })
  }
  screenInventory.chain = {
    readback: liveChain,
    editControlVisible,
    dialogVisible: await chainDialog.isVisible().catch(() => false),
    dialogInputs: await chainDialog.locator('input,textarea,select').evaluateAll(nodes => nodes.map(node => ({
      testId: node.getAttribute('data-testid'), label: node.getAttribute('aria-label'), value: (node as HTMLInputElement).value,
    }))).catch(() => []),
  }
  await adminPage.keyboard.press('Escape').catch(() => undefined)

  const deviceContext = await createContext(browser, { config, userId: 'U-140' })
  contexts.push(deviceContext)
  const devicePage = await loginAs(deviceContext, 'U-140', config)
  const devices = await a15.readDevices(devicePage, { config, evidence: 'shot', evidenceKey: 'stage2-a15-cem05-device-label-read' })
  screenshots.push('stage2-a15-cem05-device-label-read')
  const deviceRow = devicePage.locator('main table tbody tr').filter({ hasText: 'CEM05-MAY-SYNTH-01' }).first()
  screenInventory.device = {
    actor: 'U-140 / project manager / A-15 owning role',
    readback: devices,
    matchingRowText: await deviceRow.innerText().catch(() => null),
    matchingRowButtons: await deviceRow.locator('button').evaluateAll(nodes => nodes.map(node => ({
      testId: node.getAttribute('data-testid'), title: node.getAttribute('title'), aria: node.getAttribute('aria-label'), text: (node.textContent ?? '').trim(),
    }))).catch(() => []),
  }

  await gotoScreen(adminPage, 'A-18', {}, { config })
  const externalMain = adminPage.locator('main')
  screenInventory.representative = {
    text: (await externalMain.innerText()).replace(/\s+/g, ' ').trim(),
    buttons: await externalMain.locator('button').evaluateAll(nodes => nodes.map(node => ({
      testId: node.getAttribute('data-testid'), title: node.getAttribute('title'), aria: node.getAttribute('aria-label'), text: (node.textContent ?? '').trim(),
    }))),
    editFields: await externalMain.locator('input,textarea,select').evaluateAll(nodes => nodes.map(node => ({
      testId: node.getAttribute('data-testid'), label: node.getAttribute('aria-label'), value: (node as HTMLInputElement).value,
    }))),
  }
  await adminPage.screenshot({ path: path.join(runDir, 'screenshots/stage2-a18-cem05-representative-label-read.png'), fullPage: true })
  screenshots.push('stage2-a18-cem05-representative-label-read')

  categoryRows = await a6.readLookup(adminPage, { domain: 'settlement-categories', label: 'فئات التسويات' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-a6-cem05-settlement-categories-before',
  }) as unknown[]
  screenshots.push('stage2-a6-cem05-settlement-categories-before')
  const categories = [
    { nameAr: 'فروقات — Cementra May 2026 (+)', sign: 1 as const },
    { nameAr: 'فروقات — Cementra May 2026 (−)', sign: -1 as const },
  ]
  for (const category of categories) {
    const exists = categoryRows.some(row => JSON.stringify(row).includes(category.nameAr))
    if (exists) {
      priorAttemptCreatedCategories.push(category)
      continue
    }
    const result = await a6.createLookup(adminPage, {
      domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
      nameAr: category.nameAr, sign: category.sign,
    }, { config, evidence: createdCategories.length === 0 ? 'shot' : 'none', evidenceKey: 'stage2-a6-cem05-settlement-category-create' })
    const body = result.json as { id?: string }
    if (result.status < 200 || result.status >= 300) throw new Error(`A-6 settlement category create returned HTTP ${result.status}.`)
    createdCategories.push({ ...category, status: result.status, id: body.id ?? null })
  }
  const escapedNames = categories.map(category => `'${category.nameAr.replaceAll("'", "''")}'`).join(',')
  const categoryReadback = JSON.parse(readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign) ORDER BY name_ar),'[]'::json)::text
    FROM settlement_category WHERE name_ar IN (${escapedNames}) AND archived_at IS NULL
  `, { name: 'stage2-cem05-a6-category-readback', config }).result.trim() || '[]') as Array<{ id: string; nameAr: string; sign: number }>
  if (categoryReadback.length !== 2 || categoryReadback.some(row => !categories.some(category => row.nameAr === category.nameAr && row.sign === category.sign))) {
    throw new HarnessError('DATABASE', `CEM05 settlement category readback mismatch: ${JSON.stringify(categoryReadback)}.`)
  }
  const payrollContext = await createContext(browser, { config, userId: 'U-104' })
  contexts.push(payrollContext)
  const payrollPage = await loginAs(payrollContext, 'U-104', config)
  await gotoScreen(payrollPage, 'P-7', {}, { config })
  await payrollPage.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-cem05-category-and-period-offer.png'), fullPage: true })
  const p7Text = (await payrollPage.locator('main').innerText()).replace(/\s+/g, ' ').trim()
  screenInventory.p7BeforeImport = { actor: 'U-104 / payroll accountant', text: p7Text }
  screenshots.push('stage2-p7-cem05-category-and-period-offer')
} finally {
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const report = {
  database: config.expectedDb, actors: 'U-152 / A-14 and A-18 admin read paths; U-140 / A-15 project manager; U-104 / payroll accountant P-7 read',
  labels: screenInventory, categoryRowsBefore: categoryRows, categoriesCreated: createdCategories,
  categoriesRecoveredAfterFirstAttempt: priorAttemptCreatedCategories,
  categoryReadback: JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign) ORDER BY name_ar),'[]'::json)::text FROM settlement_category WHERE name_ar IN (${['فروقات — Cementra May 2026 (+)', 'فروقات — Cementra May 2026 (−)'].map(name => `'${name}'`).join(',')}) AND archived_at IS NULL`, { name: 'stage2-cem05-a6-category-final-readback', config }).result.trim() || '[]'),
  p7TargetPeriodAndCategoryOffer: screenInventory.p7BeforeImport,
  screenshots,
  adjustmentStatus: 'No P-7 amount was entered before the import. A-6 settlement category lookup was populated for both signs. First attempt created the rows but failed its readback using a non-existent retired_at column; retry read back and reused them. P-7 period availability was read from the owning UI.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-preimport-checks.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, categoriesCreated: createdCategories, categoriesRecoveredAfterFirstAttempt: priorAttemptCreatedCategories, p7: screenInventory.p7BeforeImport, labels: { chain: screenInventory.chain, representative: screenInventory.representative, device: screenInventory.device }, categoryReadback: report.categoryReadback })}\n`)
