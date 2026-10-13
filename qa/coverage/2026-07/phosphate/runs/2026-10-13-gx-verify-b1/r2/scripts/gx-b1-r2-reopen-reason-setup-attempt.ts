import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a21 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const org = JSON.parse(readFileSync(path.join(path.resolve(config.runDir, '..'), 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const label = 'DERIVED QA إعادة فتح شهر مقفل GX-B1 R2'
const before = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'matchingRows', count(*)::int
  )::text FROM reason_code
  WHERE legal_entity_id=(SELECT legal_entity_id FROM department WHERE id='${org.departmentId}')
    AND domain='payroll' AND retired_at IS NULL AND name_ar='${label}'
`, { name: 'gx-b1-r2-reopen-reason-setup-preflight', config })
assert.ok(before.result, 'Reason setup requires a read-only duplicate-name preflight.')
const preflight = JSON.parse(before.result) as { database: string; matchingRows: number }
assert.equal(preflight.database, config.expectedDb)
assert.equal(preflight.matchingRows, 0, 'A pre-existing identical QA reason label needs a reviewed no-duplicate path.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
let outcome: Record<string, unknown>
try {
  const page = await loginAs(hrContext, 'U-133', config)
  try {
    const response = await a21.addReasonCode(page, {
      domain: 'payroll',
      nameAr: label,
      nameEn: 'DERIVED QA reason for GX-B1 R2 authorized reopen verification',
      requiresNote: true,
      requiresApproval: true,
    }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-a21-reopen-reason-create-attempt' })
    outcome = { actor: 'U-133/hr', result: 'accepted', httpStatus: response.status }
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      outcome = {
        actor: 'U-133/hr', result: 'refused', kind: error.kind, httpStatus: error.status ?? null,
        code: payload.code ?? nested.code ?? null,
      }
    } else if (error instanceof HarnessError) {
      outcome = { actor: 'U-133/hr', result: 'control-unavailable', kind: error.kind }
    } else throw error
  }
} finally {
  await closeContext(hrContext)
  await browser.close()
}

const after = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'matchingRows', count(*)::int,
    'rows', COALESCE(json_agg(json_build_object('domain',domain,'label',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)), '[]'::json)
  )::text FROM reason_code
  WHERE legal_entity_id=(SELECT legal_entity_id FROM department WHERE id='${org.departmentId}')
    AND domain='payroll' AND retired_at IS NULL AND name_ar='${label}'
`, { name: 'gx-b1-r2-reopen-reason-setup-readback', config })
if (!after.result) throw new Error('Reason setup read-back returned no row.')
const readback = JSON.parse(after.result) as Record<string, unknown>
const artifact = {
  database: config.expectedDb,
  setupClassification: 'environment-setup: seeded RC-P02 reopen reason is absent for this legal entity',
  actorRole: 'U-133/hr',
  actionUsed: 'a21.addReasonCode',
  attemptedLabel: label,
  result: outcome,
  readback,
  sqlReadbacks: [path.relative(config.runDir, before.path), path.relative(config.runDir, after.path)],
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
const output = path.join(config.runDir, 'data/gx-b1-r2-reopen-reason-setup-attempt.json')
writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(artifact)}\n`)
