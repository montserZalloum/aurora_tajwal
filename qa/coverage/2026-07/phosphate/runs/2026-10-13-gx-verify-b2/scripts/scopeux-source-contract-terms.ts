import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Source contract read requires tajwal_qa_gx_b2.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-B2-HR' })
try {
  const page = await loginAs(context, 'QA-B2-HR', config)
  const read = await e3.readContracts(page, { person: 'E18', asOf: '2026-07-07' }, { config })
  const sourceTerms = read.contracts.map((row) => Object.fromEntries(Object.entries(row)
    .filter(([key]) => /attendance|type|rate|pay|salary|grade|package|title|work|مسمى|درجة|نوع|راتب|أجر|حزمة|دوام/i.test(key))
    .filter(([key]) => !/id|person|employee|serial|identifier|رقم|هوية|اسم/i.test(key))))
  if (!sourceTerms.length || !sourceTerms.some((row) => Object.keys(row).length > 0)) {
    throw new HarnessError('SELECTOR_NOT_FOUND', 'E-3 did not expose reusable source contract terms.')
  }
  const output = path.join(config.runDir, 'data/scopeux-source-contract-terms.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ sourceAlias: 'E18', asOf: '2026-07-07', terms: sourceTerms, identityFieldsRetained: false }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`Source contract terms read through E-3; safe field keys: ${Object.keys(sourceTerms[0] ?? {}).join(', ')}.\n`)
} finally {
  await closeContext(context).catch(() => undefined)
  try { unlinkSync(authStatePath('QA-B2-HR', config)) } catch { /* no saved session */ }
  await browser.close()
}
