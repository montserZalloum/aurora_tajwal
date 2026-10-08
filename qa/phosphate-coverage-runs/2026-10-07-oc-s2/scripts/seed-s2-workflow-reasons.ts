import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { closePool, appPool } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/api/src/platform/db/pool.js'
import { loadWorkflowReasonCodes } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/api/db/seed/p6/reason-codes.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new Error('Workflow reason seed is restricted to tajwal_qa_oc_s2.')
const output: Record<string, unknown> = {
  database: config.expectedDb,
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
}
try {
  const before = await appPool().query<{ count: string; codes: string[] }>(
    `SELECT count(*)::text AS count, coalesce(array_agg(code ORDER BY code), '{}') AS codes
       FROM reason_code WHERE domain = 'workflow' AND retired_at IS NULL`,
  )
  output.before = before.rows[0]
  await loadWorkflowReasonCodes()
  const after = await appPool().query<{ count: string; codes: string[] }>(
    `SELECT count(*)::text AS count, coalesce(array_agg(code ORDER BY code), '{}') AS codes
       FROM reason_code WHERE domain = 'workflow' AND retired_at IS NULL`,
  )
  output.after = after.rows[0]
  if (Number(after.rows[0]?.count ?? 0) < 4) throw new Error('The P6 workflow reason loader did not seed the active return reasons.')
  output.verdict = 'PASS'
} catch (error) {
  output.verdict = 'FAIL'
  output.error = error instanceof Error ? error.message : 'Unknown error'
  throw error
} finally {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-workflow-reason-seed.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  await closePool()
  process.stdout.write(`${JSON.stringify(output)}\n`)
}
