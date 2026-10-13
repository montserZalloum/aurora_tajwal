import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO r2 payroll scope setup requires the guarded redo DB and 3560/4733 stack.')
}

const read = (name: string) => JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'legal_entity', (SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id
      WHERE u.login='U-104' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL AND ds.valid_from<=DATE '2026-07-01' AND (ds.valid_to IS NULL OR ds.valid_to>=DATE '2026-07-01'))::int,
    'site', (SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id JOIN site s ON s.id=ds.scope_ref
      WHERE u.login='U-104' AND ds.scope_kind='site' AND s.code='AMCO-HK-SITE' AND ds.withdrawn_at IS NULL AND ds.valid_from<=DATE '2026-07-01' AND (ds.valid_to IS NULL OR ds.valid_to>=DATE '2026-07-01'))::int
  )::text
`, { name, config }).result.trim()) as { legal_entity: number; site: number }

const existing = read('amco-r2-u104-scopes-before')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  const grants = []
  if (existing.legal_entity === 0) {
    grants.push(await a13.grantScope(page, {
      login: 'U-104', scopeKind: 'legal_entity', validFrom: '2026-07-01',
      reason: 'AMCO July 2026 P-2 payroll computation access for the assigned Payroll Accountant.',
    }, { config, evidence: 'none' }))
  }
  if (existing.site === 0) {
    grants.push(await a13.grantScope(page, {
      login: 'U-104', scopeKind: 'site', scopeRef: 'AMCO H.K. Housekeeping', scopeHint: 'AMCO-HK-SITE', validFrom: '2026-07-01',
      reason: 'AMCO July 2026 P-2 payroll computation access for the assigned Payroll Accountant.',
    }, { config, evidence: 'shot', evidenceKey: 'amco-r2-a13-u104-site-scope' }))
  }
  const readback = read('amco-r2-u104-scopes-after')
  if (readback.legal_entity !== 1 || readback.site !== 1) throw new Error(`U-104 r2 scope readback mismatch: ${JSON.stringify(readback)}`)
  const output = { database: config.expectedDb, actor: 'U-152', owner: 'U-104 Payroll Accountant', valid_from: '2026-07-01', existing, grants, readback }
  const outputPath = path.join(config.runDir, 'data', 'p2-payroll-user-scopes-r2.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
