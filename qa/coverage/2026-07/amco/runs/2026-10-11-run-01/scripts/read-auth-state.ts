import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const rows = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'id', oa.id, 'scope_kind', oa.scope_kind, 'scope_ref', oa.scope_ref,
    'department_id', oa.department_id, 'department_code', d.code,
    'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
    'hours_ceiling', oa.hours_ceiling::text, 'status', oa.status,
    'reason_code', rc.code, 'reason_text', rc.name_ar,
    'requested_by', requester.login, 'authorised_by', authoriser.login,
    'note', oa.note, 'has_document', oa.document_key IS NOT NULL
  ) ORDER BY oa.created_at, oa.id), '[]'::json)
  FROM overtime_authorization oa
  LEFT JOIN department d ON d.id=oa.department_id
  LEFT JOIN reason_code rc ON rc.id=oa.reason_code_id
  LEFT JOIN user_account requester ON requester.id=oa.requested_by
  LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
`, { name: 'amco-overtime-authorizations-all-readback', config }).result.trim()) as Array<Record<string, unknown>>
const output = { database: config.expectedDb, authorizationCount: rows.length, rows }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/overtime-authorizations-current.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
