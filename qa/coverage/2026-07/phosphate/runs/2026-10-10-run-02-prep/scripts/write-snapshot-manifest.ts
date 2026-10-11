import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const worktree = process.env.TAJWAL_E2E_WORKTREE
if (!worktree) throw new Error('TAJWAL_E2E_WORKTREE is required for snapshot metadata.')
const runDir = path.join(worktree, 'qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep')
const source = process.argv[2]
const snapshot = process.argv[3]
if (!source || !snapshot) throw new Error('Pass the source database and snapshot database names.')
const allowed: Record<string, string> = {
  tajwal_qa_phos_run02: 'tajwal_qa_phos_run02_setup',
  tajwal_qa_phos_run02_proof: 'tajwal_qa_phos_run02_proof_setup',
}
if (allowed[source] !== snapshot) throw new Error('Snapshot manifest source/name pair is not allowlisted.')
const readbackPath = path.join(runDir, 'data', `readback-${source}.json`)
const readback = JSON.parse(readFileSync(readbackPath, 'utf8')) as { migrationHead: number; rowCounts: Record<string, number>; configValues: Record<string, unknown> }
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const manifest = {
  snapshot,
  sourceDatabase: source,
  createdAtUtc: new Date().toISOString(),
  buildCommit,
  migrationHead: readback.migrationHead,
  rowCounts: readback.rowCounts,
}
const out = path.join(runDir, 'snapshots', `${snapshot}.json`)
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`SNAPSHOT MANIFEST PASS database=${snapshot} migration=${manifest.migrationHead}\n`)
