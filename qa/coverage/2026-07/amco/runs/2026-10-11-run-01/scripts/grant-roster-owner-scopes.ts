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
  throw new Error('AMCO R-1/R-2/R-5 scope setup requires the guarded working DB and 3560/4733 stack.')
}

const userId = readonlyQuery(`SELECT id FROM user_account WHERE login='U-140' AND status='active'`, { name: 'amco-roster-owner-account', config }).result.trim()
const siteId = readonlyQuery(`SELECT id FROM site WHERE code='AMCO-HK-SITE' AND archived_at IS NULL`, { name: 'amco-roster-owner-site', config }).result.trim()
if (!userId || !siteId) throw new Error('The active project-manager account or AMCO site is missing.')
const departmentsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('code',code,'id',id) ORDER BY code), '[]'::json)
    FROM department
   WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')
`, { name: 'amco-roster-owner-departments', config }).result.trim()
const departments = JSON.parse(departmentsRaw) as Array<{ code: string; id: string }>
if (departments.length !== 4) throw new Error(`Expected four AMCO departments for roster scope, found ${departments.length}.`)

const scopes: Array<{ kind: 'legal_entity' | 'site' | 'department'; ref?: string; hint?: string }> = [
  { kind: 'legal_entity' },
  { kind: 'site', ref: siteId, hint: 'AMCO-HK-SITE' },
  ...departments.map((department) => ({ kind: 'department' as const, ref: department.id, hint: department.code })),
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-152' })
let granted = 0
try {
  const page = await loginAs(context, 'U-152', config)
  for (const [index, scope] of scopes.entries()) {
    const refClause = scope.kind === 'legal_entity' ? '' : `AND ds.scope_ref='${scope.ref}'`
    const existingCount = Number(readonlyQuery(`
      SELECT count(*)
        FROM data_scope ds
       WHERE ds.user_account_id='${userId}' AND ds.scope_kind='${scope.kind}' ${refClause}
         AND ds.withdrawn_at IS NULL AND ds.valid_from <= DATE '2026-07-01'
         AND (ds.valid_to IS NULL OR ds.valid_to >= DATE '2026-07-01')
    `, { name: `amco-roster-owner-scope-exists-${scope.kind}-${scope.hint ?? 'entity'}`, config }).result.trim())
    if (existingCount) continue
    const result = await a13.grantScope(page, {
      login: 'U-140',
      scopeKind: scope.kind,
      ...(scope.ref ? { scopeRef: scope.ref } : {}),
      ...(scope.hint ? { scopeHint: scope.hint } : {}),
      validFrom: '2026-07-01',
      reason: 'AMCO stage 2 roster setup role scope for cycle and assignment management.',
    }, index === scopes.length - 1
      ? { config, evidence: 'shot', evidenceKey: 'stage2-roster-owner-scopes' }
      : { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`A-13 ${scope.kind} scope grant returned HTTP ${result.status}.`)
    granted += 1
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackText = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'scope_kind', ds.scope_kind,
           'scope_ref', ds.scope_ref,
           'valid_from', ds.valid_from::text,
           'valid_to', ds.valid_to::text
         ) ORDER BY ds.scope_kind, ds.scope_ref), '[]'::json)
    FROM data_scope ds
   WHERE ds.user_account_id='${userId}' AND ds.withdrawn_at IS NULL
     AND ds.valid_from <= DATE '2026-07-01'
     AND (ds.valid_to IS NULL OR ds.valid_to >= DATE '2026-07-01')
`, { name: 'amco-roster-owner-scopes-readback', config }).result.trim()
const readback = JSON.parse(readbackText) as Array<Record<string, unknown>>
const expectedKeys = new Set(scopes.map((scope) => `${scope.kind}|${scope.ref ?? '00000000000000000000000000'}`))
const actualKeys = new Set(readback.map((scope) => `${scope.scope_kind}|${scope.scope_ref}`))
for (const key of expectedKeys) if (!actualKeys.has(key)) throw new Error(`A-13 roster-owner scope read-back is missing ${key}.`)

mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/roster-owner-scopes.json'), `${JSON.stringify({ actor: 'U-152', target: 'U-140', role: 'project_manager', created: granted, expected: [...expectedKeys], readback }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-13 roster-owner scopes ${JSON.stringify({ created: granted, scopeCount: expectedKeys.size, target: 'U-140 project_manager' })}\n`)
