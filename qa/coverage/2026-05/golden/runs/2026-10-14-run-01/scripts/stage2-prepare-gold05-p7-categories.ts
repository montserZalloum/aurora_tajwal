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
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 A-6 settlement-category setup requires the guarded DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const categories = [
  { key: 'salary_difference', nameAr: 'فروقات راتب — GOLD05 May 2026', sign: 1 as const, use: 'D05 +64.17, D08 +5.19, D09 +4.92' },
  { key: 'manual_deduction', nameAr: 'خصم يدوي — GOLD05 May 2026', sign: -1 as const, use: 'D04 −96.98' },
  { key: 'gross_override', nameAr: 'تسوية إجمالي يدوية — GOLD05 May 2026', sign: 1 as const, use: 'D14 +274.78 positive earning override' },
]
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const names = categories.map(row => q(row.nameAr)).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'categories',COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign)
    ORDER BY name_ar),'[]'::json))::text
  FROM settlement_category WHERE name_ar IN (${names}) AND archived_at IS NULL
`, { name: 'stage2-gold05-p7-category-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; categories: Array<{ id: string; nameAr: string; sign: number }> }
if (before.database !== config.expectedDb || before.categories.some(row => !categories.some(category => category.nameAr === row.nameAr && category.sign === row.sign))) {
  throw new HarnessError('DATABASE', `GOLD05 A-6 category pre-read differs from requested labels: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
const created: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-152', config)
  const visibleRows = await a6.readLookup(page, { domain: 'settlement-categories', label: 'فئات التسويات' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-a6-gold05-settlement-categories-before',
  }) as Array<Record<string, unknown>>
  for (const category of categories) {
    const exists = visibleRows.some(row => JSON.stringify(row).includes(category.nameAr))
    if (exists) continue
    const result = await a6.createLookup(page, { domain: 'settlement-categories', label: 'فئات التسويات',
      nameLabel: 'الفئة', nameAr: category.nameAr, sign: category.sign }, created.length === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage2-a6-gold05-first-category-created' }
      : { config })
    const body = result.json as { id?: string }
    if (result.status < 200 || result.status >= 300 || !body.id) {
      throw new ProductError('API_NON_2XX', `A-6 category create failed for ${category.key}: HTTP ${result.status}.`, { status: result.status, payload: result.json })
    }
    created.push({ ...category, id: body.id, status: result.status, actor: 'U-152 / A-6 administrator' })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'categories',COALESCE(json_agg(json_build_object('id',id,'nameAr',name_ar,'sign',sign) ORDER BY name_ar),'[]'::json))::text
  FROM settlement_category WHERE name_ar IN (${names}) AND archived_at IS NULL
`, { name: 'stage2-gold05-p7-category-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; categories: Array<{ id: string; nameAr: string; sign: number }> }
const mismatches = categories.filter(expected => !after.categories.some(row => row.nameAr === expected.nameAr && Number(row.sign) === expected.sign))
if (after.database !== config.expectedDb || after.categories.length !== 3 || mismatches.length) {
  throw new HarnessError('DATABASE', `GOLD05 A-6 category readback mismatch: ${JSON.stringify({ after, mismatches })}.`)
}
const report = { database: config.expectedDb, actor: 'U-152 / A-6 lookup administrator',
  route: 'A-6 → فئات التسويات; existing shared a6.readLookup/createLookup actions',
  screenOffer: { fields: ['الفئة', 'اتجاه السطر'], signs: { positive: '+1', negative: '-1' }, perClientScope: false },
  before: before.categories, created, categories, readback: after.categories, sqlEvidence: [beforeRaw.path, afterRaw.path], valid: true,
  note: 'A-6 offers only a category name and sign. Three labels keep differences, D04 deduction and D14 positive gross override distinct.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-p7-categories.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, created: created.length, categories: after.categories, valid: report.valid })}\n`)
