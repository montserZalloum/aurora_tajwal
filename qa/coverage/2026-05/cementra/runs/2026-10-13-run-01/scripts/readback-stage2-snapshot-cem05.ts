import { mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const stages = ['imported', 'sheets_approved', 'computed'] as const
type Stage = typeof stages[number]
const suffix = '_snap_'
const stage = config.expectedDb.includes(suffix) ? config.expectedDb.split(suffix)[1] as Stage : undefined
if (!stage || !stages.includes(stage) || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'Snapshot readback requires one exact CEM05 stage2 snapshot and ports 3600/4773.')
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'stage','${stage}',
    'migrationHead',(SELECT max(version)::text FROM schema_migration),
    'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),
    'contracts',(SELECT count(*) FROM employment_contract),
    'activeContracts',(SELECT count(*) FROM employment_contract WHERE status='active'),
    'deviceEvents',(SELECT count(*) FROM punch_event),
    'activePairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),
    'mayAttendance',(SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-05-01' AND entry_date < DATE '2026-06-01' AND NOT voided_by_reattribution),
    'maySheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date >= DATE '2026-05-01' AND sheet_date < DATE '2026-06-01'),
    'payrollRuns',(SELECT count(*) FROM payroll_run)
  )::text
`, { name: `stage2-cem05-snapshot-${stage}-readback`, config })
const readback = JSON.parse(raw.result.trim()) as Record<string, unknown>
if (readback.database !== config.expectedDb || readback.stage !== stage) {
  throw new HarnessError('DATABASE', `CEM05 snapshot identity mismatch: ${JSON.stringify(readback)}.`)
}
const runDir = config.runDir
const snapshotsDir = path.join(runDir, 'snapshots')
mkdirSync(snapshotsDir, { recursive: true, mode: 0o700 })
const snapshotName = config.expectedDb
const readbackPath = path.join(snapshotsDir, `${snapshotName}.readback.json`)
writeFileSync(readbackPath, `${JSON.stringify(readback, null, 2)}\n`, { mode: 0o600 })
const worktree = config.worktree
const rev = execFileSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
writeFileSync(path.join(snapshotsDir, `${snapshotName}.json`), `${JSON.stringify({
  snapshot: snapshotName,
  stage,
  source_database: 'tajwal_qa_cem05_202605',
  git_rev: rev,
  readback: `snapshots/${snapshotName}.readback.json`,
  verified_at_utc: new Date().toISOString(),
  note: stage === 'imported' ? 'Snapshot database was cloned successfully; its first verification query used a nonexistent payroll_run.period column. This readback verified the existing immutable clone without recreating it.' : undefined,
}, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ ...readback, evidence: raw.path })}\n`)
