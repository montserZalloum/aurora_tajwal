import { spawnSync } from 'node:child_process'

// pnpm forwards `--` to the script; Vitest consumes it before the spec filter.
const args = process.argv.slice(2).filter((argument) => argument !== '--')
const result = spawnSync('vitest', args, { stdio: 'inherit' })

if (result.error) throw result.error
process.exitCode = result.status ?? 1
