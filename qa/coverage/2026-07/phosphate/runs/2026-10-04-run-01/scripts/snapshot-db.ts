import { writeFileSync } from 'node:fs'
import { snapshotDb } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/snapshot.ts'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.ts'

const name = process.argv[2]
if (!name) throw new Error('Usage: snapshot-db.ts tajwal_qa_phosphate_snap_<stage>')
const result = await snapshotDb(name, loadConfig())
const record = { ...result, created_at: new Date().toISOString(), worktree_revision: '314f2517' }
const path = `${process.env.TAJWAL_E2E_RUN_DIR}/snapshots/${name}.json`
writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(record)}\n`)
