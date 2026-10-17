import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (!config.expectedDb?.startsWith('tajwal_qa_gdv3_')) throw new HarnessError('CONFIGURATION', 'QA user seeding is restricted to this lane’s QA clones.')
if (!process.env.QA_SEED_PASSWORD) throw new HarnessError('CONFIGURATION', 'QA_SEED_PASSWORD is required; its value is never logged.')
const scope = JSON.parse(executePsql(config, `
  SELECT json_build_object(
    'legalEntityId',le.id,'clientId',c.id,'siteId',s.id,'departmentId',d.id,
    'prefix','QA-GD3','compositePersonas',ARRAY['attendance_manager','department_head']::text[]
  )::text
    FROM employment_contract ec
    JOIN legal_entity le ON le.id=ec.legal_entity_id
    JOIN site s ON s.id=ec.site_id
    JOIN client c ON c.id=s.client_id
    JOIN department d ON d.id=ec.department_id AND d.site_id=s.id
   WHERE ec.status='active'
   ORDER BY ec.effective_from DESC
   LIMIT 1
`, { applicationName: 'tajwal-gdqa3-seed-scope' })) as Record<string, string> | null
if (!scope) throw new HarnessError('CONFIGURATION', 'Maint May has no active organization scope for QA personas.')

const authDir = path.join(config.runDir, 'auth')
mkdirSync(authDir, { recursive: true, mode: 0o700 })
const manifest = path.join(authDir, 'qa-org.json')
writeFileSync(manifest, `${JSON.stringify(scope, null, 2)}\n`, { mode: 0o600 })
try {
  const result = spawnSync('pnpm', ['-C', path.join(config.worktree, 'api'), 'db:seed:qa', manifest], {
    cwd: config.worktree,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL, QA_EXPECTED_DB: config.expectedDb },
    timeout: config.timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) throw new HarnessError('DATABASE', 'db:seed:qa failed for the guarded lane database; detailed identity values were omitted.')
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, prefix: 'QA-GD3', roles: ['HR', 'PAYROLL', 'SUPERVISOR', 'CLIENT', 'DEPARTMENT-HEAD', 'ATTENDANCE-MANAGER'] })}\n`)
} finally {
  rmSync(manifest, { force: true })
}
