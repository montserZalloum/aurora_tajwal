import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a13 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO A-17 scope action requires the guarded working DB and 3560/4733 stack.')
}

const scopeBefore = Number(readonlyQuery(`
  SELECT count(*)
    FROM data_scope ds
    JOIN user_account ua ON ua.id = ds.user_account_id
   WHERE ua.login = 'U-112'
     AND ds.scope_kind = 'legal_entity'
     AND ds.withdrawn_at IS NULL
     AND ds.valid_from <= DATE '2026-07-01'
     AND (ds.valid_to IS NULL OR ds.valid_to >= DATE '2026-07-01')
`, { name: 'amco-a17-admin-scope-before', config }).result.trim())

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
try {
  const page = await loginAs(context, 'U-152', config)
  if (!scopeBefore) {
    const result = await a13.grantScope(page, {
      login: 'U-112',
      scopeKind: 'legal_entity',
      validFrom: '2026-07-01',
      reason: 'AMCO stage 2 A-17 department-head authorization scope; July 2026 QA run.',
    }, { config, evidence: 'shot', evidenceKey: 'stage2-a17-admin-legal-entity-scope' })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-13 scope grant returned HTTP ${result.status}.`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackText = readonlyQuery(`
  SELECT json_build_object(
           'login', ua.login,
           'scope_kind', ds.scope_kind,
           'scope_ref', ds.scope_ref,
           'valid_from', ds.valid_from::text,
           'valid_to', ds.valid_to::text,
           'withdrawn_at', ds.withdrawn_at
         )
    FROM data_scope ds
    JOIN user_account ua ON ua.id = ds.user_account_id
   WHERE ua.login = 'U-112'
     AND ds.scope_kind = 'legal_entity'
     AND ds.withdrawn_at IS NULL
     AND ds.valid_from <= DATE '2026-07-01'
     AND (ds.valid_to IS NULL OR ds.valid_to >= DATE '2026-07-01')
   ORDER BY ds.valid_from DESC
   LIMIT 1
`, { name: 'amco-a17-admin-scope-readback', config }).result.trim()
if (!readbackText) throw new Error('A-13 scope grant did not persist a July-valid legal-entity scope for U-152.')
const readback = JSON.parse(readbackText) as Record<string, unknown>
if (readback.login !== 'U-112' || readback.scope_kind !== 'legal_entity') {
  throw new Error(`A-13 scope read-back mismatch: ${JSON.stringify(readback)}`)
}

const outDir = path.join(config.runDir, 'data')
mkdirSync(outDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(outDir, 'a17-owner-scope.json'), `${JSON.stringify({ action: 'a13.grantScope', actor: 'U-152', target: 'U-112', purpose: 'A-17 legal-entity scope for department-head authorization', created: scopeBefore === 0, ...readback }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS a13.grantScope for A-17 ${JSON.stringify(readback)}\n`)
