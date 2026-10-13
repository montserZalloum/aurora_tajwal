import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('R2 reopen reason readback requires the guarded clone.')
const parentRunDir = path.resolve(config.runDir, '..')
const org = JSON.parse(readFileSync(path.join(parentRunDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
const query = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'departmentHasLegalEntity', EXISTS(SELECT 1 FROM department WHERE id='${org.departmentId}' AND legal_entity_id IS NOT NULL),
    'payrollReasons', COALESCE((
      SELECT json_agg(json_build_object('code',system_key,'label',name_ar,'requiresNote',requires_note) ORDER BY name_ar,id)
        FROM reason_code
       WHERE domain='payroll' AND retired_at IS NULL
         AND legal_entity_id=(SELECT legal_entity_id FROM department WHERE id='${org.departmentId}')
    ), '[]'::json),
    'closeReasons', COALESCE((
      SELECT json_agg(json_build_object('code',system_key,'label',name_ar,'requiresNote',requires_note) ORDER BY name_ar,id)
        FROM reason_code
       WHERE domain='close' AND retired_at IS NULL
         AND legal_entity_id=(SELECT legal_entity_id FROM department WHERE id='${org.departmentId}')
    ), '[]'::json)
  )::text
`, { name: 'gx-b1-r2-reopen-reason-options', config })
if (!query.result) throw new Error('The guarded reopen reason query returned no result.')
const value = JSON.parse(query.result) as Record<string, unknown>
const artifact = { ...value, sqlReadbackArtifact: path.relative(config.runDir, query.path), capturedAt: new Date().toISOString() }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gx-b1-r2-reopen-reasons-readonly.json'), `${JSON.stringify(artifact, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(artifact)}\n`)
