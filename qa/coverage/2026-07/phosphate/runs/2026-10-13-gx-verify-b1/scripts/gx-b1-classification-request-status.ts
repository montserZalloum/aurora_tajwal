import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const result = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'period', '2026-07',
    'requestCount', count(*)::int,
    'requests', COALESCE(json_agg(json_build_object(
      'sourceKind', source_kind,
      'sourceKinds', source_kinds,
      'status', status,
      'attempts', attempts,
      'lastErrorCode', last_error_code,
      'hasLastError', last_error IS NOT NULL
    ) ORDER BY requested_at, id), '[]'::json)
  )::text
  FROM classification_request
  WHERE period = '2026-07'
    AND (source_kind = 'rule_activation' OR 'rule_activation' = ANY(source_kinds))
`, { name: 'gx-b1-classification-request-status', config })

const parsed = JSON.parse(result.result.trim()) as {
  database: string
  period: string
  requestCount: number
  requests: Array<{
    sourceKind: string
    sourceKinds: string[]
    status: string
    attempts: number
    lastErrorCode: string | null
    hasLastError: boolean
  }>
}
if (parsed.database !== config.expectedDb) throw new Error('Classification status query database guard mismatch.')
process.stdout.write(`${JSON.stringify({ ...parsed, evidencePath: result.path })}\n`)
