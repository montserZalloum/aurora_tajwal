import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 A-6 category setup requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const nameAr = 'خصم يدوي — SHUT0405 دورة 2026-04-13 إلى 2026-05-17'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'categories',COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign)
    ORDER BY name_ar),'[]'::json))::text
  FROM settlement_category WHERE name_ar=${q(nameAr)} AND archived_at IS NULL
`, { name: 'stage2-shut0405-p7-category-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; categories: Array<{ id: string; nameAr: string; sign: number }> }
if (before.database !== config.expectedDb || before.categories.some(row => row.nameAr !== nameAr || Number(row.sign) !== -1)) {
  throw new HarnessError('DATABASE', `SHUT0405 A-6 category pre-read differs from requested label: ${JSON.stringify(before)}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
const created: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-152', config)
  const visibleRows = await a6.readLookup(page, { domain: 'settlement-categories', label: 'فئات التسويات' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-a6-shut0405-settlement-category-list',
  }) as Array<Record<string, unknown>>
  const exists = visibleRows.some(row => JSON.stringify(row).includes(nameAr))
  if (!exists) {
    const result = await a6.createLookup(page, { domain: 'settlement-categories', label: 'فئات التسويات',
      nameLabel: 'الفئة', nameAr, sign: -1 }, { config, evidence: 'shot', evidenceKey: 'stage2-a6-shut0405-manual-deduction-category-created' })
    const body = result.json as { id?: string }
    if (result.status < 200 || result.status >= 300 || !body.id) {
      throw new ProductError('API_NON_2XX', `A-6 category create failed for SHUT0405 manual deduction: HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    created.push({ id: body.id, nameAr, sign: -1, status: result.status, actor: 'U-152 / A-6 lookup administrator' })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'categories',COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign)
    ORDER BY name_ar),'[]'::json))::text
  FROM settlement_category WHERE name_ar=${q(nameAr)} AND archived_at IS NULL
`, { name: 'stage2-shut0405-p7-category-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; categories: Array<{ id: string; nameAr: string; sign: number }> }
const report = { database: config.expectedDb, actor: 'U-152 / A-6 lookup administrator', route: 'A-6 → فئات التسويات; shared a6.readLookup/createLookup actions',
  before: before.categories, created, category: after.categories[0] ?? null, readback: after.categories,
  screenOffer: { name: 'فئات التسويات', fields: ['الفئة', 'اتجاه السطر'], sign: -1, scope: 'global lookup' },
  sqlEvidence: [beforeRaw.path, afterRaw.path], valid: after.database === config.expectedDb && after.categories.length === 1
    && after.categories[0]?.nameAr === nameAr && Number(after.categories[0]?.sign) === -1 }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-p7-category.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, created: created.length, category: report.category, valid: report.valid })}\n`)
if (!report.valid) throw new HarnessError('DATABASE', `SHUT0405 A-6 category readback mismatch: ${JSON.stringify({ after, valid: report.valid })}.`)
