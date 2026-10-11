import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { snapshotDb } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/snapshot.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new Error('S2 snapshot requires tajwal_qa_oc_s2.')
const name = process.argv[2]
const steps: Record<string, string> = {
  tajwal_qa_oc_s2_after_step1: 'step1-ready-and-sent',
  tajwal_qa_oc_s2_after_step4: 'step4-client-final-and-immutable',
  tajwal_qa_oc_s2_after_step4b: 'step4b-client-final-and-edited-cell-immutable',
  tajwal_qa_oc_s2_after_step4c: 'step4c-client-final-and-edited-cell-immutable',
}
const step = steps[name ?? '']
if (!step) throw new Error('Choose tajwal_qa_oc_s2_after_step1, tajwal_qa_oc_s2_after_step4, tajwal_qa_oc_s2_after_step4b, or tajwal_qa_oc_s2_after_step4c.')
const result = await snapshotDb(name!, config)
const evidence = {
  buildCommit: requireBuildCommit(), database: result.database, template: result.template, step,
  createdAt: new Date().toISOString(),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data', `${step}-snapshot.json`), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(evidence)}\n`)

function requireBuildCommit(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim()
}
